import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SOLICITUD_TABS,
  TAB_TO_LEAD_STATUS,
  type SolicitudTab,
  type SolicitudesListQuery,
} from "@/src/domain/admin/curso-solicitudes-list";
import type { CourseLeadInput } from "@/src/domain/course/lead";
import type {
  CourseConflict,
  CourseGenerationRepository,
  CourseGenerationView,
  CourseSchedulingRepository,
  CourseEnrollmentRepository,
  CourseEnrollmentRow,
  CourseCreditRepository,
  CourseFinalizer,
  CourseLeadRepository,
  CourseLeadRow,
  CourseLeadsListResult,
  CourseProgramView,
  CustomerCourseRow,
  CourseSessionRow,
  StudentCourseView,
  NewEnrollment,
  NewProgram,
  PracticeSeatRow,
  TrialCreditRow,
} from "@/src/application/ports/course";
import {
  type CourseLeadStatus,
  type CoursePlan,
  type EnrollmentStatus,
  type GenerationKind,
  type GenerationStatus,
  courseOrderAmounts,
  seatsLeft,
  seatsTaken,
} from "@/src/domain/course/course";
import { type CourseCredit, creditDiscount, creditExpiryFrom, isCreditApplicable } from "@/src/domain/course/credit";
import type { GiftMeta } from "@/src/domain/course/gift";
import type { CourseSessionPlan } from "@/src/domain/course/sessions";
import type { Database } from "./database.types";
import { embedList } from "./session-people";
import { retryOnDeadlock } from "./rpc-retry";

/**
 * Único lugar donde el plan de sesiones (camelCase, dominio) se traduce al payload
 * de los RPC (snake_case, DB). Antes de que existiera, el mapeo vivía implícito en
 * el caller y una `startsAt` sin traducir llegaba como NULL a la inserción.
 */
function toPayload(plan: readonly CourseSessionPlan[]) {
  return plan.map((s) => ({ n: s.n, title: s.title, starts_at: s.startsAt, ends_at: s.endsAt }));
}

/** Los RPC codifican el número de sesión en el mensaje: `curso_slot_taken:3`. */
export function courseSessionErrorNumber(message: string): number | null {
  const m = /curso_(?:slot_taken|in_past|bad_range):(\d+)/.exec(message);
  return m ? Number(m[1]) : null;
}

type GenRow = Database["public"]["Tables"]["course_generations"]["Row"];

function toCredit(r: {
  id: string;
  email: string;
  amount_clp: number;
  expires_at: string;
  consumed_order_id: string | null;
}): CourseCredit {
  return {
    id: r.id,
    email: r.email,
    amountClp: r.amount_clp,
    expiresAt: r.expires_at,
    consumedOrderId: r.consumed_order_id,
  };
}

const ENROLLMENT_SELECT =
  "id, generation_id, order_id, seat_no, plan, student_name, student_email, student_phone, " +
  "status, price_clp, paid_method, paid_at, notes, created_at, practice_hours_total, " +
  "practice_hours_redeemed, orders(amount_clp, status)";

type EnrollmentJoin = {
  id: string;
  generation_id: string;
  order_id: string | null;
  seat_no: number;
  plan: string;
  student_name: string;
  student_email: string;
  student_phone: string | null;
  status: string;
  price_clp: number;
  paid_method: string | null;
  paid_at: string | null;
  notes: string | null;
  created_at: string;
  practice_hours_total: number;
  practice_hours_redeemed: number;
  orders: { amount_clp: number; status: string } | null;
  course_generations: { code: string } | null;
};

function toEnrollment(r: EnrollmentJoin): CourseEnrollmentRow {
  return {
    id: r.id,
    generationId: r.generation_id,
    generationCode: r.course_generations?.code ?? "",
    orderId: r.order_id,
    seatNo: r.seat_no,
    plan: r.plan as CoursePlan,
    studentName: r.student_name,
    studentEmail: r.student_email,
    studentPhone: r.student_phone,
    status: r.status as EnrollmentStatus,
    priceClp: r.price_clp,
    paidMethod: r.paid_method,
    paidAt: r.paid_at,
    notes: r.notes,
    createdAt: r.created_at,
    practiceHoursTotal: r.practice_hours_total,
    practiceHoursRedeemed: r.practice_hours_redeemed,
    orderAmountClp: r.orders?.amount_clp ?? null,
    orderStatus: r.orders?.status ?? null,
  };
}

type LeadRow = Database["public"]["Tables"]["course_leads"]["Row"];

type LeadTrialEmbed = {
  id: string;
  starts_at: string;
  status: string;
  course_credits: { expires_at: string; consumed_order_id: string | null; voided_at: string | null }[] | null;
} | null;

/** Lead + su prueba agendada (embed por course_leads.trial_reservation_id). */
const LEAD_SELECT =
  "*, trial:reservations!course_leads_trial_reservation_id_fkey(id, starts_at, status, course_credits!course_credits_source_reservation_id_fkey(expires_at, consumed_order_id, voided_at))";

function toLead(r: LeadRow & { trial?: LeadTrialEmbed }): CourseLeadRow {
  const t = r.trial ?? null;
  const c = t?.course_credits?.[0] ?? null;
  return {
    trial: t
      ? {
          reservationId: t.id,
          startsAt: t.starts_at,
          status: t.status,
          credit: c ? { expiresAt: c.expires_at, consumedOrderId: c.consumed_order_id, voidedAt: c.voided_at } : null,
        }
      : null,
    id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    plan: r.plan as CourseLeadRow["plan"],
    experience: r.experience as CourseLeadRow["experience"],
    availability: r.availability,
    message: r.message,
    attribution: {
      utmSource: r.utm_source,
      utmMedium: r.utm_medium,
      utmCampaign: r.utm_campaign,
      utmContent: r.utm_content,
      utmTerm: r.utm_term,
      referrerHost: r.referrer_host,
      gclid: r.gclid,
      gbraid: r.gbraid,
      wbraid: r.wbraid,
      fbclid: r.fbclid,
    },
    status: r.status as CourseLeadStatus,
    generationId: r.generation_id,
    createdAt: r.created_at,
  };
}

export class SupabaseCourseRepository
  implements
    CourseSchedulingRepository,
    CourseGenerationRepository,
    CourseLeadRepository,
    CourseEnrollmentRepository,
    CourseCreditRepository,
    CourseFinalizer
{
  constructor(private readonly db: SupabaseClient<Database>) {}

  async previewConflicts(resourceId: string, plan: readonly CourseSessionPlan[]): Promise<CourseConflict[]> {
    const { data, error } = await this.db.rpc("preview_course_conflicts", {
      p_resource: resourceId,
      p_sessions: toPayload(plan),
    });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      n: r.n,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      kind: r.conflict_kind,
      status: r.conflict_status,
      customerName: r.conflict_customer,
      amountClp: r.conflict_amount,
    }));
  }

  async scheduleSessions(
    generationId: string,
    plan: readonly CourseSessionPlan[],
    createdBy?: string,
  ): Promise<number> {
    const { data, error } = await this.db.rpc("schedule_course_generation", {
      p_generation: generationId,
      p_sessions: toPayload(plan),
      p_created_by: createdBy ?? undefined,
    });
    if (error) throw new Error(error.message);
    return data ?? 0;
  }

  async scheduleSession(
    generationId: string,
    s: { n: number; title: string; startsAt: string; endsAt: string; instructor?: string | null },
    createdBy?: string,
  ): Promise<string> {
    const { data, error } = await this.db.rpc("schedule_course_session", {
      p_generation: generationId,
      p_n: s.n,
      p_title: s.title,
      p_starts: s.startsAt,
      p_ends: s.endsAt,
      p_instructor: s.instructor ?? undefined,
      p_created_by: createdBy ?? undefined,
    });
    if (error) throw new Error(error.message);
    return data as unknown as string;
  }

  async moveSession(sessionId: string, startsAt: string, endsAt: string, createdBy?: string): Promise<void> {
    const { error } = await this.db.rpc("move_course_session", {
      p_session: sessionId,
      p_starts: startsAt,
      p_ends: endsAt,
      p_created_by: createdBy ?? undefined,
    });
    if (error) throw new Error(error.message);
  }

  async cancelSession(sessionId: string, createdBy?: string): Promise<void> {
    const { error } = await this.db.rpc("cancel_course_session", {
      p_session: sessionId,
      p_created_by: createdBy ?? undefined,
    });
    if (error) throw new Error(error.message);
  }

  async listSessions(generationId: string): Promise<CourseSessionRow[]> {
    const { data, error } = await this.db
      .from("course_sessions")
      .select("id, n, title, status, instructor, reservation_id, reservations(starts_at, ends_at)")
      .eq("generation_id", generationId)
      .order("n", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      n: r.n,
      title: r.title,
      status: r.status,
      reservationId: r.reservation_id,
      startsAt: r.reservations?.starts_at ?? null,
      endsAt: r.reservations?.ends_at ?? null,
      instructor: r.instructor,
    }));
  }

  // ── Generaciones ─────────────────────────────────────────────────────────

  async getGeneration(id: string): Promise<CourseGenerationView | null> {
    const { data, error } = await this.db.from("course_generations").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    return (await this.withSeats([data]))[0];
  }

  async setProgramInstructor(generationId: string, instructor: string | null): Promise<void> {
    const { error } = await this.db
      .from("course_generations")
      .update({ instructor: instructor?.trim() || null })
      .eq("id", generationId);
    if (error) throw new Error(error.message);
  }

  async setSessionInstructor(sessionId: string, instructor: string | null): Promise<void> {
    const { error } = await this.db
      .from("course_sessions")
      .update({ instructor: instructor?.trim() || null })
      .eq("id", sessionId);
    if (error) throw new Error(error.message);
  }

  async markSessionDictada(sessionId: string): Promise<void> {
    // Solo desde 'agendada': una cancelada no se dictó, y repetir no es un no-op silencioso.
    const { data, error } = await this.db
      .from("course_sessions")
      .update({ status: "dictada" })
      .eq("id", sessionId)
      .eq("status", "agendada")
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("curso_session_unscheduled");
  }

  async enrollmentsForCustomer(customerId: string): Promise<CustomerCourseRow[]> {
    const { data, error } = await this.db
      .from("course_enrollments")
      .select("id, plan, status, created_at, practice_hours_total, practice_hours_redeemed, course_generations(code)")
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((e) => ({
      enrollmentId: e.id,
      generationCode: e.course_generations?.code ?? "",
      plan: e.plan as CoursePlan,
      status: e.status as EnrollmentStatus,
      createdAt: e.created_at,
      practiceHoursTotal: e.practice_hours_total,
      practiceHoursRedeemed: e.practice_hours_redeemed,
    }));
  }

  async practiceValidUntil(generationId: string): Promise<string | null> {
    const { data, error } = await this.db.rpc("course_practice_valid_until", { p_generation: generationId });
    if (error) throw new Error(error.message);
    return data ?? null;
  }

  async listLivePrograms(): Promise<CourseProgramView[]> {
    const { data, error } = await this.db
      .from("course_enrollments")
      .select(
        "id, generation_id, plan, student_name, student_email, status, practice_hours_total, practice_hours_redeemed, order_id, created_at, orders(status), course_generations(kind, code, name, status, instructor, created_at)",
      )
      .in("status", ["reservada", "pagada"])
      .order("seat_no", { ascending: true });
    if (error) throw new Error(error.message);

    const byGen = new Map<string, NonNullable<typeof data>>();
    for (const e of data ?? []) byGen.set(e.generation_id, [...(byGen.get(e.generation_id) ?? []), e]);

    const now = new Date().toISOString();
    const programs = await Promise.all(
      [...byGen.entries()].map(async ([generationId, rows]) => {
        const g = rows[0].course_generations;
        const [sessions, validUntil] = await Promise.all([
          this.listSessions(generationId),
          this.practiceValidUntil(generationId),
        ]);
        return {
          generationId,
          kind: (g?.kind ?? "cohorte") as GenerationKind,
          code: g?.code ?? "",
          name: g?.name ?? "",
          status: (g?.status ?? "abierta") as GenerationStatus,
          instructor: g?.instructor ?? null,
          plan: rows[0].plan as CoursePlan,
          orderId: rows[0].order_id,
          orderStatus: rows[0].orders?.status ?? null,
          students: rows.map((e) => ({
            enrollmentId: e.id,
            name: e.student_name,
            email: e.student_email,
            status: e.status as EnrollmentStatus,
            practiceHoursTotal: e.practice_hours_total,
            practiceHoursRedeemed: e.practice_hours_redeemed,
          })),
          sessions,
          nextSession:
            sessions.find((s) => s.status === "agendada" && s.endsAt !== null && s.endsAt > now) ?? null,
          practiceValidUntil: validUntil,
          createdAt: g?.created_at ?? rows[0].created_at,
        };
      }),
    );
    return programs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * Resuelve los cupos de un lote de generaciones en UNA consulta. El conteo se
   * hace con `seatsTaken` del dominio, no con un `.eq("status", …)` acá: así la
   * definición de "qué estado ocupa cupo" vive en un solo lugar y no puede
   * separarse del índice parcial de la DB.
   */
  private async withSeats(rows: GenRow[]): Promise<CourseGenerationView[]> {
    if (rows.length === 0) return [];
    const { data, error } = await this.db
      .from("course_enrollments")
      .select("generation_id, status")
      .in("generation_id", rows.map((r) => r.id));
    if (error) throw new Error(error.message);

    const byGen = new Map<string, { status: string }[]>();
    for (const e of data ?? []) {
      const list = byGen.get(e.generation_id) ?? [];
      list.push({ status: e.status });
      byGen.set(e.generation_id, list);
    }

    return rows.map((r) => {
      const taken = seatsTaken(byGen.get(r.id) ?? []);
      return {
        id: r.id,
        kind: r.kind as GenerationKind,
        code: r.code,
        name: r.name,
        status: r.status as GenerationStatus,
        instructor: r.instructor,
        practiceHoursPerSeat: r.practice_hours_per_seat,
        seats: r.seats,
        seatsTaken: taken,
        seatsLeft: seatsLeft(r.seats, taken),
        prices: {
          duo: r.price_duo_clp,
          individual: r.price_individual_clp,
          prueba: r.price_prueba_clp,
        },
        pricingLabel: r.pricing_label,
        enrollDeadline: r.enroll_deadline,
        startsOn: r.starts_on,
        createdAt: r.created_at,
      };
    });
  }

  private async defaultResourceId(): Promise<string> {
    const { data, error } = await this.db.from("resources").select("id").eq("active", true).limit(1).single();
    if (error) throw new Error(error.message);
    return data.id;
  }

  // ── Solicitudes (bandeja pública) ────────────────────────────────────────

  async createLead(input: CourseLeadInput): Promise<string> {
    const { data, error } = await this.db
      .from("course_leads")
      .insert({
        name: input.name,
        email: input.email,
        phone: input.phone,
        plan: input.plan,
        experience: input.experience,
        availability: input.availability,
        message: input.message,
        utm_source: input.attribution.utmSource,
        utm_medium: input.attribution.utmMedium,
        utm_campaign: input.attribution.utmCampaign,
        utm_content: input.attribution.utmContent,
        utm_term: input.attribution.utmTerm,
        referrer_host: input.attribution.referrerHost,
        gclid: input.attribution.gclid,
        gbraid: input.attribution.gbraid,
        wbraid: input.attribution.wbraid,
        fbclid: input.attribution.fbclid,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id;
  }

  async listLeads(q: SolicitudesListQuery): Promise<CourseLeadsListResult> {
    const from = (q.page - 1) * q.perPage;
    const status = TAB_TO_LEAD_STATUS[q.estado];

    let query = this.db
      .from("course_leads")
      .select(LEAD_SELECT)
      .order("created_at", { ascending: false })
      .range(from, from + q.perPage - 1);
    if (status) query = query.eq("status", status);

    // grandTotal distingue "todavía no llega ninguna" de "este tab está vacío":
    // son dos estados vacíos con copy distinto.
    const [{ data, error }, tabCounts, grand] = await Promise.all([
      query,
      this.leadTabCounts(),
      this.db.from("course_leads").select("id", { count: "exact", head: true }),
    ]);
    if (error) throw new Error(error.message);

    return {
      rows: ((data as unknown as (LeadRow & { trial?: LeadTrialEmbed })[]) ?? []).map(toLead),
      total: tabCounts[q.estado],
      tabCounts,
      grandTotal: grand.count ?? 0,
    };
  }

  async getLead(id: string): Promise<CourseLeadRow | null> {
    const { data, error } = await this.db.from("course_leads").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toLead(data) : null;
  }

  async linkTrialToLead(leadId: string, reservationId: string): Promise<void> {
    const { error } = await this.db.from("course_leads").update({ trial_reservation_id: reservationId }).eq("id", leadId);
    if (error) throw new Error(error.message);
    // Agendarle la prueba ES haberla contactado; nunca reabre una inscrita/descartada.
    const { error: e2 } = await this.db
      .from("course_leads")
      .update({ status: "contactada" })
      .eq("id", leadId)
      .eq("status", "nueva");
    if (e2) throw new Error(e2.message);
  }

  async updateLeadStatus(id: string, status: CourseLeadStatus): Promise<void> {
    const { error } = await this.db.from("course_leads").update({ status }).eq("id", id);
    if (error) throw new Error(error.message);
  }

  async nuevasCount(): Promise<number> {
    const { count } = await this.db
      .from("course_leads")
      .select("id", { count: "exact", head: true })
      .eq("status", "nueva");
    return count ?? 0;
  }

  /** Conteo por tab (head:true → sin traer filas). "todas" suma el total. */
  private async leadTabCounts(): Promise<Record<SolicitudTab, number>> {
    const entries = await Promise.all(
      SOLICITUD_TABS.map(async (tab) => {
        const status = TAB_TO_LEAD_STATUS[tab];
        let qb = this.db.from("course_leads").select("id", { count: "exact", head: true });
        if (status) qb = qb.eq("status", status);
        const { count } = await qb;
        return [tab, count ?? 0] as const;
      }),
    );
    return Object.fromEntries(entries) as Record<SolicitudTab, number>;
  }

  // ── Inscripciones ────────────────────────────────────────────────────────

  /**
   * Montos del pedido. El crédito baja el EFECTIVO: el pedido cobra menos, y la
   * boleta cubre exactamente lo cobrado (el precio de lista queda en la línea del
   * curso). El curso es AFECTO a IVA (19%): el bruto cobrado se parte como IVA
   * incluido (neto = bruto / 1,19, IVA = resto) en `courseOrderAmounts`.
   */
  private async orderAmounts(unit: number, seats: number, creditId?: string | null) {
    const bruto = unit * seats;
    let cobrado = bruto;
    if (creditId) {
      const credit = await this.creditById(creditId);
      if (!credit) throw new Error("curso_credito_no_disponible");
      cobrado = bruto - creditDiscount(credit, bruto);
    }
    return courseOrderAmounts(cobrado);
  }

  async createProgram(input: NewProgram): Promise<{ orderId: string; generationId: string; enrollmentIds: string[] }> {
    // El precio sale de PRECIOS (lib/curso-content), nunca del formulario: el admin
    // elige a quién inscribir, no cuánto cobrarle.
    const unit = input.plan === "duo" ? input.prices.duo : input.prices.individual;
    const { amount, net, tax } = await this.orderAmounts(unit, input.students.length, input.creditId);

    const { data, error } = await this.db.rpc("create_course_program", {
      p_resource: await this.defaultResourceId(),
      p_plan: input.plan,
      p_students: input.students.map((s) => ({ name: s.name, email: s.email, phone: s.phone ?? null })),
      p_amount: amount,
      p_net: net,
      p_tax: tax,
      p_price_duo: input.prices.duo,
      p_price_individual: input.prices.individual,
      p_price_prueba: input.prices.prueba,
      p_instructor: input.instructor ?? undefined,
      p_lead: input.leadId ?? undefined,
      p_terms_version: input.termsVersion ?? undefined,
      p_terms_source: input.termsSource ?? undefined,
      p_notes: input.notes ?? undefined,
      p_credit: input.creditId ?? undefined,
    });
    if (error) throw new Error(error.message);
    const orderId = data as unknown as string;
    const rows = await this.enrollmentsByOrder(orderId);
    return { orderId, generationId: rows[0].generationId, enrollmentIds: rows.map((r) => r.id) };
  }

  async createEnrollment(input: NewEnrollment): Promise<string> {
    const gen = await this.getGeneration(input.generationId);
    if (!gen) throw new Error("curso_generation_missing");

    // El precio sale de la GENERACIÓN, nunca del formulario.
    const unit = input.plan === "duo" ? gen.prices.duo : gen.prices.individual;
    const { amount, net, tax } = await this.orderAmounts(unit, input.students.length, input.creditId);

    const { data, error } = await this.db.rpc("create_course_enrollment", {
      p_generation: input.generationId,
      p_plan: input.plan,
      p_students: input.students.map((s) => ({
        name: s.name,
        email: s.email,
        phone: s.phone ?? null,
      })),
      p_amount: amount,
      p_net: net,
      p_tax: tax,
      p_lead: input.leadId ?? undefined,
      p_terms_version: input.termsVersion ?? undefined,
      p_terms_source: input.termsSource ?? undefined,
      p_notes: input.notes ?? undefined,
      p_credit: input.creditId ?? undefined,
    });
    if (error) throw new Error(error.message);
    return data as unknown as string;
  }

  async listEnrollments(generationId: string): Promise<CourseEnrollmentRow[]> {
    const { data, error } = await this.db
      .from("course_enrollments")
      .select(`${ENROLLMENT_SELECT}, course_generations(code)`)
      .eq("generation_id", generationId)
      .order("seat_no", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map(toEnrollment);
  }

  async enrollmentById(id: string): Promise<CourseEnrollmentRow | null> {
    const { data, error } = await this.db
      .from("course_enrollments")
      .select(`${ENROLLMENT_SELECT}, course_generations(code)`)
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toEnrollment(data) : null;
  }

  async enrollmentsByOrder(orderId: string): Promise<CourseEnrollmentRow[]> {
    const { data, error } = await this.db
      .from("course_enrollments")
      .select(`${ENROLLMENT_SELECT}, course_generations(code)`)
      .eq("order_id", orderId)
      .order("seat_no", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map(toEnrollment);
  }

  async confirmCoursePayment(
    orderId: string,
    paymentId: string | null,
    method: string,
  ): Promise<"confirmed" | "noop" | "already_paid"> {
    const { data, error } = await this.db.rpc("confirm_course_payment", {
      p_order: orderId,
      // El tipo generado no admite null, pero la función sí (pago offline: sin id de MP).
      p_payment_id: paymentId as string,
      p_method: method,
    });
    if (error) throw new Error(error.message);
    // Cualquier valor inesperado se trata como 'noop': falla cerrado, nunca
    // reporta un cobro que no ocurrió.
    if (data === "already_paid") return "already_paid";
    return data === "confirmed" ? "confirmed" : "noop";
  }

  async cancelCourseOrder(orderId: string): Promise<void> {
    const { error } = await this.db.rpc("cancel_course_order", { p_order: orderId });
    if (error) throw new Error(error.message);
  }

  async cancelPaidEnrollment(orderId: string): Promise<void> {
    const { error } = await this.db
      .from("course_enrollments")
      .update({ status: "anulada", cancelled_at: new Date().toISOString() })
      .eq("order_id", orderId)
      .in("status", ["reservada", "pagada"]);
    if (error) throw new Error(error.message);
  }

  async substituteStudent(
    enrollmentId: string,
    student: { name: string; email: string; phone?: string | null },
  ): Promise<void> {
    const { error } = await this.db.rpc("substitute_student", {
      p_enrollment: enrollmentId,
      p_name: student.name,
      p_email: student.email,
      p_phone: student.phone ?? undefined,
    });
    if (error) throw new Error(error.message);
  }

  async redeemPracticeHours(
    enrollmentId: string,
    p: { startsAt: string; endsAt: string; hours: number },
  ): Promise<string> {
    // Inserta una reserva → misma carrera por el slot que create_checkout (rpc-retry.ts).
    const { data, error } = await retryOnDeadlock(() =>
      this.db.rpc("redeem_practice_hours", {
        p_enrollment: enrollmentId,
        p_starts: p.startsAt,
        p_ends: p.endsAt,
        p_hours: p.hours,
      }),
    );
    if (error) throw new Error(error.message);
    return data as unknown as string;
  }

  async redeemPracticeTogether(
    enrollmentIds: string[],
    p: { startsAt: string; endsAt: string; hours: number },
  ): Promise<string> {
    const { data, error } = await retryOnDeadlock(() =>
      this.db.rpc("redeem_practice_hours_together", {
        p_enrollments: enrollmentIds,
        p_starts: p.startsAt,
        p_ends: p.endsAt,
        p_hours: p.hours,
      }),
    );
    if (error) throw new Error(error.message);
    return data;
  }

  async practiceSeats(reservationId: string): Promise<PracticeSeatRow[]> {
    const { data, error } = await this.db
      .from("course_practice_redemptions")
      .select(
        "hours, course_enrollments(id, seat_no, student_name, student_email, practice_hours_total, practice_hours_redeemed)",
      )
      .eq("reservation_id", reservationId)
      .is("released_at", null);
    if (error) throw new Error(error.message);
    return (data ?? [])
      .sort((a, b) => a.course_enrollments.seat_no - b.course_enrollments.seat_no)
      .map(({ hours, course_enrollments: e }) => ({
        enrollmentId: e.id,
        name: e.student_name,
        email: e.student_email,
        hours,
        left: Math.max(0, e.practice_hours_total - e.practice_hours_redeemed),
      }));
  }

  async releasePracticeHours(reservationId: string): Promise<void> {
    const { error } = await this.db.rpc("release_practice_hours", { p_reservation: reservationId });
    if (error) throw new Error(error.message);
  }

  async adjustPracticeHours(
    enrollmentId: string,
    input: { delta: number; reason: string; createdBy: string | null },
  ): Promise<{ total: number }> {
    const { data, error } = await this.db.rpc("adjust_practice_hours", {
      p_enrollment: enrollmentId,
      p_delta: input.delta,
      p_reason: input.reason,
      ...(input.createdBy ? { p_created_by: input.createdBy } : {}),
    });
    if (error) throw new Error(error.message);
    return { total: Number((data as { total: number }).total) };
  }

  async listPracticeReasons(): Promise<{ id: string; label: string }[]> {
    const { data, error } = await this.db
      .from("course_practice_reasons")
      .select("id, label")
      .is("archived_at", null)
      .order("builtin", { ascending: false })
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({ id: r.id, label: r.label }));
  }

  async movePractice(reservationId: string, startsAt: string, createdBy: string | null, hours?: number) {
    const { data, error } = await this.db.rpc("move_practice_reservation", {
      p_reservation: reservationId,
      p_starts: startsAt,
      ...(createdBy ? { p_created_by: createdBy } : {}),
      ...(hours !== undefined ? { p_hours: hours } : {}),
    });
    if (error) throw new Error(error.message);
    const m = data as {
      old_starts_at: string;
      old_ends_at: string;
      ends_at: string;
      enrollment_id: string;
      access_loaded: boolean;
      old_hours: number;
      new_hours: number;
      hours_left: number;
      seats?: { enrollment_id: string; hours_left: number }[];
    };
    return {
      oldStartsAt: m.old_starts_at,
      oldEndsAt: m.old_ends_at,
      endsAt: m.ends_at,
      enrollmentId: m.enrollment_id,
      accessLoaded: m.access_loaded,
      oldHours: Number(m.old_hours),
      newHours: Number(m.new_hours),
      // Sin `seats` (DB anterior a 20261228120000) la práctica es de una sola inscripción.
      seats: (m.seats ?? [{ enrollment_id: m.enrollment_id, hours_left: m.hours_left }]).map((s) => ({
        enrollmentId: s.enrollment_id,
        hoursLeft: Number(s.hours_left),
      })),
    };
  }

  async practiceRedemptions(enrollmentId: string) {
    const { data, error } = await this.db
      .from("course_practice_redemptions")
      .select(
        "id, reservation_id, hours, released_at, reservations(starts_at, ends_at, access_code, access_loaded_at, access_removed_at, course_practice_redemptions(enrollment_id, course_enrollments(student_name)))",
      )
      .eq("enrollment_id", enrollmentId)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      reservationId: r.reservation_id,
      hours: r.hours,
      startsAt: r.reservations?.starts_at ?? null,
      endsAt: r.reservations?.ends_at ?? null,
      releasedAt: r.released_at,
      sharedWith: embedList(r.reservations?.course_practice_redemptions)
        .filter((o) => o.enrollment_id !== enrollmentId)
        .map((o) => o.course_enrollments.student_name),
      accessLoaded: !!r.reservations?.access_code && !!r.reservations.access_loaded_at && !r.reservations.access_removed_at,
    }));
  }

  async setEnrollmentNotes(id: string, notes: string | null): Promise<void> {
    const { error } = await this.db.from("course_enrollments").update({ notes }).eq("id", id);
    if (error) throw new Error(error.message);
  }

  // ── Finalizador del webhook ──────────────────────────────────────────────

  /**
   * ¿El pedido es una inscripción de curso todavía sin pagar? Devuelve null para
   * cualquier otra cosa, así el webhook sigue de largo hacia el camino normal.
   */
  async pendingCourseOrder(orderId: string): Promise<{ orderId: string } | null> {
    const { data, error } = await this.db
      .from("orders")
      .select("id, kind, status")
      .eq("id", orderId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data || data.kind !== "course") return null;
    // Un pedido de curso ya pagado igual se desvía: reprocesar por el camino de
    // reservas lo mandaría a 'paid_no_hold' y dispararía una alerta falsa.
    return { orderId: data.id };
  }

  async applyCoursePayment(orderId: string, paymentId: string): Promise<"applied" | "noop" | "already_paid"> {
    const status = await this.confirmCoursePayment(orderId, paymentId, "mercadopago");
    if (status === "already_paid") return "already_paid";
    return status === "confirmed" ? "applied" : "noop";
  }

  // ── Crédito de la sesión de prueba ───────────────────────────────────────

  async issueTrialCredit(input: {
    email: string;
    amountClp: number;
    sessionStartsAt: string;
    sourceReservationId?: string | null;
    note?: string | null;
  }): Promise<string> {
    const { data, error } = await this.db
      .from("course_credits")
      .insert({
        email: input.email.toLowerCase(),
        amount_clp: input.amountClp,
        expires_at: creditExpiryFrom(input.sessionStartsAt),
        source_reservation_id: input.sourceReservationId ?? null,
        note: input.note ?? null,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    // Quien vino a una prueba es cliente: su ficha nace acá si no existía. ensure_customer
    // solo rellena: nunca pisa los datos de una ficha existente.
    const ficha = await this.db.rpc("ensure_customer", {
      p_name: "",
      p_email: input.email.toLowerCase(),
      p_phone: "",
    });
    if (ficha.error) throw new Error(ficha.error.message);
    return data.id;
  }

  /**
   * Emite un crédito-regalo (RPC issue_course_gift): identificado por `code`, sin
   * reserva de origen, a nombre (email) del comprador. El código lo genera el
   * dominio (generateGiftCode); la unicidad la impone la DB.
   */
  async issueGift(input: {
    code: string;
    amountClp: number;
    expiresAt: Date;
    buyerEmail: string;
    buyerName: string;
    recipientName: string;
    message?: string;
  }): Promise<CourseCredit & { code: string }> {
    const gift: GiftMeta = {
      buyerEmail: input.buyerEmail,
      buyerName: input.buyerName,
      recipientName: input.recipientName,
      ...(input.message ? { message: input.message } : {}),
    };
    const { data, error } = await this.db.rpc("issue_course_gift", {
      p_code: input.code,
      p_amount: input.amountClp,
      p_expires_at: input.expiresAt.toISOString(),
      p_gift: { ...gift },
    });
    if (error) throw new Error(error.message);
    return { ...toCredit(data), code: data.code ?? input.code };
  }

  /**
   * El regalo por su código, sin filtrar por estado: devuelve también el consumido,
   * anulado o vencido para que la capa de canje decida y explique el rechazo.
   */
  async creditByCode(
    code: string,
  ): Promise<(CourseCredit & { code: string; gift: GiftMeta; consumedAt: string | null; voidedAt: string | null }) | null> {
    const { data, error } = await this.db
      .from("course_credits")
      .select("id, email, amount_clp, expires_at, consumed_order_id, consumed_at, voided_at, code, gift")
      .eq("code", code)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data?.code || !data.gift) return null;
    return {
      ...toCredit(data),
      code: data.code,
      gift: data.gift as unknown as GiftMeta,
      consumedAt: data.consumed_at,
      voidedAt: data.voided_at,
    };
  }

  /**
   * El crédito vigente de este email. Se filtra en la DB por lo barato (sin
   * consumir, no vencido) y se confirma con la regla del dominio, que es la
   * única fuente de "aplicable".
   */
  async applicableCredit(email: string): Promise<CourseCredit | null> {
    const { data, error } = await this.db
      .from("course_credits")
      .select("id, email, amount_clp, expires_at, consumed_order_id")
      .eq("email", email.toLowerCase())
      .is("consumed_order_id", null)
      // Un regalo (code) solo se alcanza por código, nunca por email del comprador.
      .is("code", null)
      // Una prueba devuelta entera anula su crédito (mark_refunded).
      .is("voided_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("expires_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const credit = toCredit(data);
    return isCreditApplicable(credit, email) ? credit : null;
  }

  async listTrialCredits(limit = 30): Promise<TrialCreditRow[]> {
    const { data, error } = await this.db
      .from("course_credits")
      .select(
        "id, email, amount_clp, expires_at, consumed_order_id, voided_at, extended_count, source_reservation_id, reservations!course_credits_source_reservation_id_fkey(starts_at, customer_name)",
      )
      // Los regalos (code) no son créditos de prueba.
      .is("code", null)
      .order("issued_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    type Row = {
      id: string;
      email: string;
      amount_clp: number;
      expires_at: string;
      consumed_order_id: string | null;
      voided_at: string | null;
      extended_count: number;
      source_reservation_id: string | null;
      reservations: { starts_at: string; customer_name: string | null } | null;
    };
    return ((data as unknown as Row[]) ?? []).map((r) => ({
      creditId: r.id,
      email: r.email,
      name: r.reservations?.customer_name ?? null,
      amountClp: r.amount_clp,
      expiresAt: r.expires_at,
      consumedOrderId: r.consumed_order_id,
      voidedAt: r.voided_at,
      extendedCount: r.extended_count,
      reservationId: r.source_reservation_id,
      sessionStartsAt: r.reservations?.starts_at ?? null,
    }));
  }

  async setCreditExpiry(creditId: string, expiresAtISO: string): Promise<string> {
    const { data, error } = await this.db.rpc("set_course_credit_expiry", { p_credit: creditId, p_expires: expiresAtISO });
    if (error) {
      const known = /curso_credito_no_extensible|curso_credito_fecha_invalida/.exec(error.message);
      throw new Error(known ? known[0] : error.message);
    }
    return data as string;
  }

  async listCredits(): Promise<(CourseCredit & { issuedAt: string; note: string | null })[]> {
    const { data, error } = await this.db
      .from("course_credits")
      .select("id, email, amount_clp, expires_at, consumed_order_id, issued_at, note")
      .order("issued_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({ ...toCredit(r), issuedAt: r.issued_at, note: r.note }));
  }

  private async creditById(id: string): Promise<CourseCredit | null> {
    const { data, error } = await this.db
      .from("course_credits")
      .select("id, email, amount_clp, expires_at, consumed_order_id")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toCredit(data) : null;
  }

  /**
   * Los cursos de un alumno, por email.
   *
   * El portal del cliente lista reservas con `kind='booking'`, así que el curso
   * no aparece solo: no es una reserva, es un programa. Se consulta por email con
   * el mismo cuidado que bookingsForEmail — ilike para no distinguir mayúsculas
   * y re-filtro exacto en minúsculas, porque ilike trata `_` como comodín y por
   * ahí se podría colar la inscripción de otra persona.
   */
  async coursesForEmail(email: string): Promise<StudentCourseView[]> {
    const lower = email.toLowerCase();
    const { data, error } = await this.db
      .from("course_enrollments")
      // Literal, no concatenado: el inferidor de tipos de PostgREST necesita el
      // string literal para resolver las relaciones embebidas.
      .select(
        "id, generation_id, seat_no, plan, status, price_clp, paid_at, student_email, practice_hours_total, practice_hours_redeemed, orders(amount_clp), course_generations(code, name, instructor)",
      )
      .ilike("student_email", email)
      .in("status", ["reservada", "pagada"])
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) throw new Error(error.message);

    const rows = (data ?? []).filter((r) => r.student_email?.toLowerCase() === lower);
    return Promise.all(
      rows.map(async (r) => {
        const [sessions, validUntil, practicas] = await Promise.all([
          this.listSessions(r.generation_id),
          this.practiceValidUntil(r.generation_id),
          this.practiceRedemptions(r.id),
        ]);
        return {
          enrollmentId: r.id,
          generationCode: r.course_generations?.code ?? "",
          generationName: r.course_generations?.name ?? "",
          status: r.status as StudentCourseView["status"],
          plan: r.plan as StudentCourseView["plan"],
          priceClp: r.price_clp,
          orderAmountClp: r.orders?.amount_clp ?? null,
          paidAt: r.paid_at,
          seatNo: r.seat_no,
          instructor: r.course_generations?.instructor ?? null,
          practiceHoursTotal: r.practice_hours_total,
          practiceHoursRedeemed: r.practice_hours_redeemed,
          practiceValidUntil: validUntil,
          // Las dictadas se quedan: la lista del alumno no se achica a medida que avanza.
          sessions: sessions
            .filter((s) => s.status === "agendada" || s.status === "dictada")
            .map((s) => ({ n: s.n, title: s.title, startsAt: s.startsAt, endsAt: s.endsAt, status: s.status })),
          practice: practicas
            .filter((p) => !p.releasedAt && p.startsAt && p.endsAt)
            .map((p) => ({ startsAt: p.startsAt!, endsAt: p.endsAt!, hours: p.hours, sharedWith: p.sharedWith }))
            .sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
        };
      }),
    );
  }
}
