import type { SupabaseClient } from "@supabase/supabase-js";
import { REMINDER_KINDS } from "@/src/domain/scheduling/reservation-kind";
import type { ReminderRepository } from "@/src/application/reminders/reminder-service";
import type { Database } from "./database.types";
import { PRACTICE_PEOPLE, practicePeople, toPerson } from "./session-people";

/** Ventana del recordatorio: empieza en (ahora+2 h, ahora+24 h]; reservada hace ≥ 12 h. */
export const REMINDER_WINDOW = { minHoursAhead: 2, maxHoursAhead: 24, minAgeHours: 12 } as const;

export class SupabaseReminderRepository implements ReminderRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async remindersDue(now: Date = new Date()) {
    const h = 3600_000;
    const { data, error } = await this.db
      .from("reservations")
      .select(
        `id, kind, order_id, starts_at, ends_at, customer_name, customer_email, customer_phone, customers(phone, whatsapp_opt_in), course_sessions(n, title, instructor, course_generations(course_enrollments(id, seat_no, status, student_name, student_email, student_phone, customers(phone, whatsapp_opt_in)))), ${PRACTICE_PEOPLE}`,
      )
      .in("kind", [...REMINDER_KINDS])
      .eq("status", "confirmed")
      .is("reminder_sent_at", null)
      .gt("starts_at", new Date(now.getTime() + REMINDER_WINDOW.minHoursAhead * h).toISOString())
      .lte("starts_at", new Date(now.getTime() + REMINDER_WINDOW.maxHoursAhead * h).toISOString())
      .lte("created_at", new Date(now.getTime() - REMINDER_WINDOW.minAgeHours * h).toISOString())
      .order("starts_at");
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      orderId: r.order_id,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      customerName: r.customer_name,
      customerEmail: r.customer_email,
      course: sessionOf(r.course_sessions),
      trial: r.kind === "prueba",
      phone: r.customers?.phone ?? r.customer_phone,
      whatsappOptIn: r.customers?.whatsapp_opt_in ?? false,
      // Clase guiada: siempre todos los del programa. Práctica: quienes la agendaron.
      people: r.kind === "curso" ? sessionPeople(r.course_sessions) : practicePeople(r.course_practice_redemptions),
    }));
  }

  /** Reclama solo si aún no estaba marcado: dos corridas del cron no mandan dos veces. */
  async markReminderSent(reservationId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from("reservations")
      .update({ reminder_sent_at: new Date().toISOString() })
      .eq("id", reservationId)
      .is("reminder_sent_at", null)
      .select("id");
    if (error) throw new Error(error.message);
    return (data?.length ?? 0) > 0;
  }

  async releaseReminderSent(reservationId: string): Promise<void> {
    const { error } = await this.db.from("reservations").update({ reminder_sent_at: null }).eq("id", reservationId);
    if (error) throw new Error(error.message);
  }
}

type EnrollmentRow = Parameters<typeof toPerson>[0] & { status: string };
type SessionPeopleRow = { course_generations: { course_enrollments: EnrollmentRow[] } | null };

/** Los alumnos pagados del programa de la sesión, por cupo (mismo criterio que el contacto de la reserva). */
function sessionPeople(s: SessionPeopleRow | SessionPeopleRow[] | null) {
  const one = Array.isArray(s) ? s[0] : s;
  return (one?.course_generations?.course_enrollments ?? [])
    .filter((e) => e.status === "pagada")
    .sort((a, b) => a.seat_no - b.seat_no)
    .map(toPerson);
}

/** Uno-a-uno (course_sessions.reservation_id es único); PostgREST puede devolver arreglo. */
function sessionOf(
  s: { n: number; title: string; instructor: string | null } | { n: number; title: string; instructor: string | null }[] | null,
): { n: number; title: string; instructor: string | null } | null {
  const one = Array.isArray(s) ? s[0] : s;
  return one ? { n: one.n, title: one.title, instructor: one.instructor } : null;
}
