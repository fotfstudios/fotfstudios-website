import type { SessionPerson } from "@/src/application/ports/notifications";

/** Embed de las personas de una práctica libre (una redención por alumno). */
export const PRACTICE_PEOPLE =
  "course_practice_redemptions(released_at, course_enrollments(id, seat_no, student_name, student_email, student_phone, customers(phone, whatsapp_opt_in)))" as const;

interface EnrollmentPerson {
  id: string;
  seat_no: number;
  student_name: string;
  student_email: string;
  student_phone: string | null;
  customers: { phone: string | null; whatsapp_opt_in: boolean } | null;
}

export function toPerson(e: EnrollmentPerson): SessionPerson {
  return {
    enrollmentId: e.id,
    name: e.student_name,
    email: e.student_email,
    // Mismo criterio que el resto: el celular de la ficha, o el de la inscripción.
    phone: e.customers?.phone ?? e.student_phone,
    whatsappOptIn: e.customers?.whatsapp_opt_in ?? false,
  };
}

/**
 * Embed a lista. Antes de 20261228120000 `reservation_id` era único y PostgREST devolvía UN
 * objeto; Vercel despliega antes de que la migración se apruebe en producción, así que el
 * código tiene que leer las dos formas.
 */
export const embedList = <T>(e: T | T[] | null | undefined): T[] => (e == null ? [] : Array.isArray(e) ? e : [e]);

type Redemption = { released_at: string | null; course_enrollments: EnrollmentPerson | null };

/**
 * Quiénes van a una práctica, por cupo; [] si la reserva no es una práctica vigente. La
 * reserva guarda un solo contacto (y "Ana y Benja" como nombre): para escribirle a cada
 * uno hay que leerlos de acá.
 */
export function practicePeople(
  redemptions: Redemption | Redemption[] | null,
): SessionPerson[] {
  return embedList(redemptions)
    .filter((r) => !r.released_at)
    .flatMap((r) => (r.course_enrollments ? [r.course_enrollments] : []))
    .sort((a, b) => a.seat_no - b.seat_no)
    .map(toPerson);
}
