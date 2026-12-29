import { DateTime } from "luxon";
import type { OfflineMethod } from "@/src/domain/money/payment-method";
import { SELLABLE_KINDS, SELLABLE_ORDER_KINDS, DOOR_ACCESS_KINDS, isSellableSession, type ReservationKind } from "@/src/domain/scheduling/reservation-kind";
import { effectiveReservationStatus, type ReservationStatus } from "@/src/domain/scheduling/hold-expiry";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BackingBoleta } from "@/src/domain/scheduling/refund-split";
import {
  RESERVA_TABS,
  escapeIlike,
  ordenSpec,
  type ReservaTab,
  type ReservasListQuery,
} from "@/src/domain/admin/reservas-list";
import {
  revenueTotal,
  type AnalyticsLineRow,
  type AnalyticsReservationRow,
  type ExceptionRow,
  type OpeningHourRow,
} from "@/src/domain/analytics/metrics";
import { concessionFromLines, type CarriedConcession } from "@/src/domain/pricing/order-lines";
import { CUSTOMER_GENERIC_DB_ERROR, customerDbErrorCode } from "@/src/domain/customers/customer-input";
import type { TaxDocRaw } from "@/src/domain/tax/tax-doc-steps";
import { snapshotQuote } from "./pricing-snapshot";
import type { SessionPerson } from "@/src/application/ports/notifications";
import type { Database, Json } from "./database.types";
import { PRACTICE_PEOPLE, practicePeople } from "./session-people";

const TZ = "America/Santiago";

export interface AdminBooking {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  kind: string;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  orderId: string | null;
  amount: number | null;
  orderStatus: string | null;
  accessCode: string | null;
  accessSentAt: string | null;
  createdAt: string;
  paidAt: string | null;
  notes: string | null;
  cancelledAt: string | null;
  refundedAt: string | null;
  refundedAmount: number | null;
  /** Ficha vinculada (directorio). null = walk-in solo-nombre o historial sin vincular. */
  customerId: string | null;
  /** Hold del cupo de un reagendamiento pendiente (sin orden): apunta a la fila `reschedules`. */
  rescheduleId: string | null;
  /**
   * Hora de práctica libre del curso: la inscripción dueña del saldo. Se agenda, mueve
   * y cancela SOLO desde la ficha del alumno (si no, el saldo de horas no se entera).
   */
  practiceEnrollmentId: string | null;
  /** `orders.payment_method` (null sin pagar o sin pedido). */
  paymentMethod: string | null;
  /** Vencimiento del hold: con valor = checkout web en curso; null = hold firme (manual). */
  expiresAt: string | null;
  /** Reloj de 72 h de una pendiente manual: creación de la orden o último link de pago. */
  paymentClockStart: string | null;
  /** Sesión guiada del curso (kind=curso): número, título y la inscripción a la que pertenece. */
  courseSession: { n: number; title: string } | null;
}

/** Snapshot del pago de MP (subconjunto guardado en orders.payment_snapshot). */
export interface PaymentSnapshot {
  payment_type_id: string | null;
  payment_method_id: string | null;
  card_last4: string | null;
  installments: number | null;
  gross_amount: number | null;
  fee_amount: number | null;
  net_received_amount: number | null;
  date_approved: string | null;
  payer_email: string | null;
  payer_name: string | null;
}

export interface AdminBookingDetail extends AdminBooking {
  lines: { description: string; subtotal: number }[];
  /** addon_keys del pedido — para re-cotizar el mismo servicio al reagendar. */
  addonKeys: string[];
  /**
   * Descuento manual vigente (pesos positivos, 0 = ninguno) y su glosa. El motor
   * no lo conoce, así que el diálogo de reagendamiento tiene que restarlo para
   * proyectar el mismo delta que después calcula el servidor.
   */
  concessionClp: number;
  concessionLabel: string;
  /** Puntos canjeados (CLP). >0 bloquea el reagendamiento en v1. */
  pointsRedeemedClp: number;
  /** Todos los documentos tributarios de la reserva (su pedido + órdenes delta). */
  taxDocs: TaxDocRaw[];
  /** Eventos de reagendamiento (auditoría) para la línea de tiempo. */
  reschedules: {
    id: string;
    kind: string; // equal | refund | charge
    status: string; // applied | pending_charge | pending_refund | failed_slot_taken | expired | cancelled
    /** Orden del delta (cobro pendiente) — la ficha lo necesita para el link/anular. */
    deltaOrderId: string | null;
    oldStartsAt: string;
    newStartsAt: string;
    newEndsAt: string;
    deltaClp: number;
    /** `pending_refund`: cuánto del delta ya se asentó, y cuánto de eso fue devuelto en mano (offline). */
    settledClp: number;
    offlineSettledClp: number;
    createdAt: string;
    appliedAt: string | null;
    /** `pending_charge`: link de pago persistido (payment_intents.init_point) y vencimiento del hold del cupo. */
    initPoint: string | null;
    holdExpiresAt: string | null;
  }[];
  /** Esta reserva ES el hold del cupo de un reagendamiento pendiente de otra reserva. */
  holdOf: { reservationId: string; deltaClp: number; status: string } | null;
  mpPaymentId: string | null;
  mpPreferenceId: string | null;
  mpRefundId: string | null;
  paymentSnapshot: PaymentSnapshot | null;
  /** `orders.payment_method`: cómo se pagó (null sin pagar o sin pedido). */
  paymentMethod: string | null;
  /** El dueño confirmó que el PIN está en la cerradura. Condición para enviarlo. */
  accessLoadedAt: string | null;
  /** El dueño confirmó que lo borró de la cerradura. */
  accessRemovedAt: string | null;
}

/** Categorías del timeline (leyenda de colores) — espejo de booking_events.category. */
export type BookingTimelineCategory = "Reservas" | "Pagos" | "Puntos" | "Documentos tributarios" | "Notificaciones";

/** Un evento del log booking_events, listo para renderizar (fuente única y ordenada). */
export interface BookingTimelineEvent {
  type: string;
  category: BookingTimelineCategory;
  amountClp: number | null;
  paymentRef: string | null;
  detail: {
    old_starts_at?: string;
    new_starts_at?: string;
    folio?: string | null;
    previous_folio?: string | null;
    /** `reschedule_failed_slot_taken`: por qué no se movió (H3/H5). */
    reason?: string;
    /** `customer_changed`: quién era y quién es, y los puntos que se movieron. */
    from_customer_id?: string | null;
    from_name?: string | null;
    from_email?: string | null;
    to_customer_id?: string;
    to_name?: string | null;
    to_email?: string | null;
    points_moved?: number;
    /** `transfer_requested`: plazo para transferir (vencimiento del hold). */
    pay_by?: string;
    /** `transfer_declared`: hasta cuándo se sostiene el cupo mientras se verifica. */
    hold_until?: string;
  } | null;
  occurredAt: string;
}

export interface ReservasListResult {
  rows: AdminBooking[];
  /** Conteo exacto del tab activo (== tabCounts[estado]). */
  total: number;
  /** Conteos por tab; respetan la búsqueda y el tiempo, NO el tab activo. */
  tabCounts: Record<ReservaTab, number>;
  /** Reservas totales sin filtro alguno (distingue "sin datos" de "sin resultados"). */
  grandTotal: number;
}

export interface ReservasKpis {
  sesionesHoy: number;
  proximos7d: number;
  pagosPendientes: number;
  ingresos30d: number;
}

/** Una fila de /admin/cerradura: lo justo para cargar o quitar un PIN sin abrir la ficha. */
export interface AccessWorkRow {
  id: string;
  startsAt: string;
  endsAt: string;
  customerName: string | null;
  customerEmail: string | null;
  /** Nunca null acá: las dos listas filtran por código presente. */
  accessCode: string;
}

export interface DashboardData {
  todaySessions: number;
  weekRevenue: number;
  weekOccupancyPct: number;
  pendingBoletas: number;
  /** Documento tributario pendiente más antiguo (`null` si no hay ninguno). */
  oldestPendingDocAt: string | null;
  pendingPayments: number;
  /** PIN generado que el dueño aún no cargó en la cerradura (sesión futura). */
  accessToLoad: number;
  /** PIN que sigue en la cerradura después de la sesión. */
  accessToRemove: number;
  today: AdminBooking[];
  upcoming: AdminBooking[];
}

export type PendingTaxDocContext =
  | { kind: "reserva"; reservationId: string; customerName: string | null; startsAt: string }
  | { kind: "curso"; enrollmentId: string; studentName: string; generationCode: string }
  | { kind: "pedido"; customerName: string | null };

/** Un pedido con ≥1 documento pendiente, con TODOS sus documentos (la NC bloqueada nombra a su padre). */
export interface PendingTaxDocGroup {
  orderId: string;
  oldestPendingAt: string;
  docs: TaxDocRaw[];
  context: PendingTaxDocContext;
}

export interface PendingTaxDocsSummary {
  count: number;
  oldestCreatedAt: string | null;
}

const TAX_DOC_SELECT =
  "id, order_id, kind, status, folio, neto, iva, total, created_at, emitted_at, reverses_document_id, is_live, reversed_clp, settlement_order_id";

type TaxDocRow = {
  id: string; order_id: string; kind: "boleta" | "nota_credito"; status: "pendiente" | "emitida";
  folio: string | null; neto: number; iva: number; total: number; created_at: string; emitted_at: string | null;
  reverses_document_id: string | null; is_live: boolean | null; reversed_clp: number; settlement_order_id: string | null;
};

const toTaxDocRaw = (d: TaxDocRow): TaxDocRaw => ({
  id: d.id,
  orderId: d.order_id,
  kind: d.kind,
  status: d.status,
  folio: d.folio,
  neto: d.neto,
  iva: d.iva,
  total: d.total,
  createdAt: d.created_at,
  emittedAt: d.emitted_at,
  reversesDocumentId: d.reverses_document_id,
  // Columna generada (tipada nullable por PostgREST): misma expresión que el esquema.
  isLive: d.is_live ?? (d.kind === "boleta" && d.reversed_clp < d.total),
  settlementOrderId: d.settlement_order_id,
});

type ResRow = {
  id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  kind: string;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  access_code: string | null;
  access_sent_at: string | null;
  created_at: string;
  cancelled_at: string | null;
  notes: string | null;
  order_id: string | null;
  customer_id: string | null;
  reschedule_id?: string | null;
  /** Uno-a-uno (reservation_id es único), pero PostgREST puede devolver arreglo: se aceptan ambos. */
  course_practice_redemptions?: { enrollment_id: string } | { enrollment_id: string }[] | null;
  course_sessions?: { n: number; title: string } | { n: number; title: string }[] | null;
  expires_at?: string | null;
  orders: {
    amount_clp: number;
    status: string;
    paid_at: string | null;
    refunded_at: string | null;
    refunded_amount_clp: number | null;
    payment_method?: string | null;
    created_at?: string;
    payment_intents?: { created_at: string }[] | null;
  } | null;
};

/**
 * Columnas de la lista. Con un filtro de PAGO (pendiente/pagada) el pedido se embebe
 * con !inner: así el filtro sobre orders.status descarta la reserva entera, no solo
 * su pedido embebido (sin !inner, PostgREST devolvería la reserva con orders = null).
 */
const listSelect = (inner = false) =>
  `id, starts_at, ends_at, status, kind, customer_name, customer_email, customer_phone, access_code, access_sent_at, created_at, cancelled_at, notes, order_id, customer_id, reschedule_id, expires_at, orders${inner ? "!inner" : ""}(amount_clp, status, paid_at, refunded_at, refunded_amount_clp, payment_method, created_at, payment_intents(created_at)), course_practice_redemptions(enrollment_id), course_sessions(n, title)`;
const SELECT = listSelect();

/** Subconjunto estructural del query builder de PostgREST que usan los filtros de la lista. */
interface ReservasFilterable {
  or(filters: string): this;
  gte(column: string, value: string): this;
  lt(column: string, value: string): this;
  eq(column: string, value: string): this;
  neq(column: string, value: string): this;
  in(column: string, values: string[]): this;
  is(column: string, value: null): this;
}

const ACCESS_WORK_SELECT = "id, starts_at, ends_at, customer_name, customer_email, access_code";
const accessWorkRow = (r: {
  id: string;
  starts_at: string;
  ends_at: string;
  customer_name: string | null;
  customer_email: string | null;
  access_code: string | null;
}): AccessWorkRow => ({
  id: r.id,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  customerName: r.customer_name,
  customerEmail: r.customer_email,
  accessCode: r.access_code ?? "",
});

const map = (r: ResRow): AdminBooking => ({
  id: r.id,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  status: r.status,
  kind: r.kind,
  customerName: r.customer_name,
  customerEmail: r.customer_email,
  customerPhone: r.customer_phone,
  accessCode: r.access_code,
  accessSentAt: r.access_sent_at,
  orderId: r.order_id,
  amount: r.orders?.amount_clp ?? null,
  orderStatus: r.orders?.status ?? null,
  createdAt: r.created_at,
  paidAt: r.orders?.paid_at ?? null,
  notes: r.notes,
  cancelledAt: r.cancelled_at,
  refundedAt: r.orders?.refunded_at ?? null,
  refundedAmount: r.orders?.refunded_amount_clp ?? null,
  rescheduleId: r.reschedule_id ?? null,
  customerId: r.customer_id ?? null,
  practiceEnrollmentId: practiceOf(r.course_practice_redemptions),
  paymentMethod: r.orders?.payment_method ?? null,
  expiresAt: r.expires_at ?? null,
  paymentClockStart: clockStartOf(r.orders),
  courseSession: sessionOf(r.course_sessions),
});

/** greatest(orders.created_at, último link de pago): el mismo reloj que el barrido de 72 h. */
function clockStartOf(o: ResRow["orders"]): string | null {
  if (!o?.created_at) return null;
  const stamps = [o.created_at, ...(o.payment_intents ?? []).map((p) => p.created_at)];
  return stamps.reduce((a, b) => (new Date(b) > new Date(a) ? b : a));
}

function sessionOf(s: ResRow["course_sessions"]): { n: number; title: string } | null {
  const one = Array.isArray(s) ? s[0] : s;
  return one ? { n: one.n, title: one.title } : null;
}

function practiceOf(p: ResRow["course_practice_redemptions"]): string | null {
  const one = Array.isArray(p) ? p[0] : p;
  return one?.enrollment_id ?? null;
}

export class SupabaseAdminRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  // ── lecturas
  async upcomingBookings(limit = 30): Promise<AdminBooking[]> {
    const { data } = await this.db
      .from("reservations")
      .select(SELECT)
      .in("status", ["held", "confirmed"])
      .gte("starts_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(limit);
    return ((data as unknown as ResRow[]) ?? []).map(map);
  }

  /**
   * Lista paginada de /admin/reservas: filtros (tab/tiempo/búsqueda), orden y
   * conteos en una sola pasada (7 queries en paralelo). La página de datos NO
   * pide count (un offset fuera de rango devuelve [] en vez de 416); el total
   * del tab activo sale del mismo head-count que alimenta su badge, así lista
   * y conteos comparten filtros y no pueden divergir.
   */
  async listBookings(qy: ReservasListQuery, nowUtc = new Date().toISOString()): Promise<ReservasListResult> {
    const orden = ordenSpec(qy);
    const from = (qy.page - 1) * qy.perPage;

    // Pendiente/pagada filtran por orders.status: necesitan el pedido como !inner.
    const inner = qy.pago === "pendiente" || qy.pago === "pagada";
    const dataQ = this.reservasFiltered(this.db.from("reservations").select(listSelect(inner)), qy, qy.estado, nowUtc)
      .order(orden.column, { ascending: orden.ascending, nullsFirst: false })
      .order("id", { ascending: true })
      .range(from, from + qy.perPage - 1);
    const countFor = (tab: ReservaTab) =>
      this.reservasFiltered(
        this.db.from("reservations").select(inner ? "id, orders!inner(status)" : "id", { count: "exact", head: true }),
        qy,
        tab,
        nowUtc,
      );
    const grandQ = this.db.from("reservations").select("id", { count: "exact", head: true });

    const [data, grand, ...counts] = await Promise.all([dataQ, grandQ, ...RESERVA_TABS.map(countFor)]);
    const failed = [data, grand, ...counts].find((r) => r.error);
    if (failed?.error) throw new Error(failed.error.message);

    const tabCounts = Object.fromEntries(
      RESERVA_TABS.map((tab, i) => [tab, counts[i].count ?? 0]),
    ) as Record<ReservaTab, number>;
    return {
      rows: ((data.data as unknown as ResRow[]) ?? []).map(map),
      total: tabCounts[qy.estado],
      tabCounts,
      grandTotal: grand.count ?? 0,
    };
  }

  /** KPIs del encabezado de /admin/reservas (globales, no dependen de los filtros). */
  async reservasKpis(): Promise<ReservasKpis> {
    const todayStart = DateTime.now().setZone(TZ).startOf("day");
    const todayEnd = todayStart.plus({ days: 1 });
    const horizon = todayEnd.plus({ days: 7 });
    const last30Start = todayStart.minus({ days: 29 });

    const [agenda, pendingPay, last30] = await Promise.all([
      this.bookingsBetween(todayStart.toUTC().toISO()!, horizon.toUTC().toISO()!),
      // Solo reservas de sala: un pedido de curso o un delta de reagendamiento tienen su propio cobro.
      this.db.from("orders").select("id", { count: "exact", head: true }).eq("status", "pending_payment").in("kind", [...SELLABLE_ORDER_KINDS]),
      this.analyticsReservations(last30Start.toUTC().toISO()!, todayEnd.toUTC().toISO()!),
    ]);

    // "Sesiones" cuenta horas VENDIDAS: ni bloqueos ni sesiones de curso son
    // una reserva de cliente (el curso se cobra por programa, no por hora).
    const sessions = agenda.filter((b) => isSellableSession(b.kind));
    const sesionesHoy = sessions.filter((b) => DateTime.fromISO(b.startsAt) < todayEnd).length;
    return {
      sesionesHoy,
      proximos7d: sessions.length - sesionesHoy,
      pagosPendientes: pendingPay.count ?? 0,
      ingresos30d: revenueTotal(last30),
    };
  }

  /** Aplica búsqueda + tiempo + tab sobre un builder de `reservations` (lista y conteos comparten esto). */
  private reservasFiltered<B extends ReservasFilterable>(
    qb: B,
    qy: ReservasListQuery,
    tab: ReservaTab,
    nowUtc: string,
  ): B {
    const needle = escapeIlike(qy.q);
    if (needle) {
      qb = qb.or(
        `customer_name.ilike.%${needle}%,customer_email.ilike.%${needle}%,customer_phone.ilike.%${needle}%`,
      );
    }
    // El corte temporal es por ends_at: una sesión EN CURSO sigue en "próximas"
    // (lo que está pasando en la cabina es lo más relevante del default).
    if (qy.tiempo === "proximas") qb = qb.gte("ends_at", nowUtc);
    else if (qy.tiempo === "pasadas") qb = qb.lt("ends_at", nowUtc);
    // Cobro (el pedido viene como !inner en pendiente/pagada; ver listSelect).
    if (qy.pago === "pendiente") qb = qb.eq("orders.status", "pending_payment");
    else if (qy.pago === "pagada") qb = qb.eq("orders.status", "paid");
    else if (qy.pago === "sin_cobro") qb = qb.eq("kind", "booking").is("order_id", null).is("reschedule_id", null);
    switch (tab) {
      case "confirmadas":
        // Positivo, no `neq("block")`: la lista de reservas es sobre CLIENTES,
        // así que un kind nuevo no debe colarse acá por omisión.
        return qb.in("kind", [...SELLABLE_KINDS]).eq("status", "confirmed");
      case "espera":
        return qb.eq("status", "held");
      case "canceladas":
        return qb.in("status", ["cancelled", "expired"]);
      case "bloqueos":
        return qb.eq("kind", "block");
      case "curso":
        return qb.eq("kind", "curso");
      default:
        return qb;
    }
  }

  /** Reservas activas (todas las clases) que caen en [startUtc, endUtc). Para agenda + KPIs. */
  async bookingsBetween(startUtc: string, endUtc: string): Promise<AdminBooking[]> {
    const { data } = await this.db
      .from("reservations")
      .select(SELECT)
      .in("status", ["held", "confirmed"])
      .gte("starts_at", startUtc)
      .lt("starts_at", endUtc)
      .order("starts_at", { ascending: true });
    return ((data as unknown as ResRow[]) ?? []).map(map);
  }

  /**
   * Reservas activas que SOLAPAN [startUtc, endUtc) — la grilla del calendario:
   * un bloqueo que cruza medianoche debe aparecer también en el día siguiente.
   * `bookingsBetween` (por starts_at) queda para KPIs, que cuentan inicios.
   */
  async bookingsOverlapping(startUtc: string, endUtc: string): Promise<AdminBooking[]> {
    const { data } = await this.db
      .from("reservations")
      .select(SELECT)
      .in("status", ["held", "confirmed"])
      .lt("starts_at", endUtc)
      .gt("ends_at", startUtc)
      .order("starts_at", { ascending: true });
    return ((data as unknown as ResRow[]) ?? []).map(map);
  }

  // ── analíticas (filas crudas para src/domain/analytics/metrics; acotadas)

  /** Reservas de TODOS los estados en [startUtc, endUtc) con la orden ampliada. */
  async analyticsReservations(startUtc: string, endUtc: string): Promise<AnalyticsReservationRow[]> {
    const { data } = await this.db
      .from("reservations")
      .select(
        "kind, status, starts_at, ends_at, orders(id, status, amount_clp, refunded_amount_clp, created_at, mp_payment_id, payment_method, customer_email, payment_snapshot), course_practice_redemptions(enrollment_id)",
      )
      .gte("starts_at", startUtc)
      .lt("starts_at", endUtc)
      .order("starts_at", { ascending: true });
    type Row = {
      kind: ReservationKind;
      status: "held" | "confirmed" | "cancelled" | "expired";
      starts_at: string;
      ends_at: string;
      orders: {
        id: string;
        status: string;
        amount_clp: number;
        refunded_amount_clp: number | null;
        created_at: string;
        mp_payment_id: string | null;
        payment_method: string | null;
        customer_email: string | null;
        payment_snapshot: { fee_amount?: number | null } | null;
      } | null;
      course_practice_redemptions: { enrollment_id: string }[] | { enrollment_id: string } | null;
    };
    return ((data as unknown as Row[]) ?? []).map((r) => ({
      kind: r.kind,
      status: r.status,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      order: r.orders
        ? {
            id: r.orders.id,
            status: r.orders.status,
            amountClp: r.orders.amount_clp,
            refundedAmountClp: r.orders.refunded_amount_clp ?? 0,
            createdAt: r.orders.created_at,
            mpPaymentId: r.orders.mp_payment_id,
            paymentMethod: r.orders.payment_method,
            customerEmail: r.orders.customer_email,
            feeAmount: r.orders.payment_snapshot?.fee_amount ?? null,
          }
        : null,
      practice: Array.isArray(r.course_practice_redemptions)
        ? r.course_practice_redemptions.length > 0
        : !!r.course_practice_redemptions,
    }));
  }

  /** Líneas de esas órdenes (para attach de add-ons). */
  async analyticsLines(orderIds: string[]): Promise<AnalyticsLineRow[]> {
    if (orderIds.length === 0) return [];
    const { data } = await this.db
      .from("order_lines")
      .select("order_id, line_type, addon_key, description, subtotal_clp")
      .in("order_id", orderIds);
    return (data ?? []).map((l) => ({
      orderId: l.order_id,
      lineType: l.line_type,
      addonKey: l.addon_key,
      description: l.description,
      subtotalClp: l.subtotal_clp,
    }));
  }

  /** Horario semanal + excepciones del recurso principal (denominador de ocupación). */
  async analyticsSchedule(): Promise<{ openingHours: OpeningHourRow[]; exceptions: ExceptionRow[] }> {
    const resource = await this.defaultResource();
    if (!resource) return { openingHours: [], exceptions: [] };
    const [hours, exceptions] = await Promise.all([
      this.db.from("opening_hours").select("weekday, open_minute, close_minute").eq("resource_id", resource.id),
      this.db
        .from("schedule_exceptions")
        .select("date, closed, open_minute, close_minute")
        .eq("resource_id", resource.id),
    ]);
    return {
      openingHours: (hours.data ?? []).map((h) => ({
        weekday: h.weekday,
        openMinute: h.open_minute,
        closeMinute: h.close_minute,
      })),
      exceptions: (exceptions.data ?? []).map((e) => ({
        date: e.date,
        closed: e.closed,
        openMinute: e.open_minute,
        closeMinute: e.close_minute,
      })),
    };
  }

  /** Emails (lowercase) con alguna orden pagada creada ANTES de `beforeUtc` (recurrentes). */
  async priorCustomerEmails(beforeUtc: string): Promise<Set<string>> {
    const { data } = await this.db
      .from("orders")
      .select("customer_email")
      .in("status", ["paid", "refunded", "fulfilled"])
      .lt("created_at", beforeUtc)
      .not("customer_email", "is", null)
      .limit(2000);
    return new Set((data ?? []).map((o) => (o.customer_email as string).trim().toLowerCase()));
  }

  /** Métricas y pendientes del panel "Hoy". */
  async dashboard(): Promise<DashboardData> {
    const now = DateTime.now().setZone(TZ);
    const todayStart = now.startOf("day");
    const todayEnd = todayStart.plus({ days: 1 });
    const weekStart = now.startOf("week");
    const weekEnd = weekStart.plus({ weeks: 1 });

    const [weekBookings, upcoming, pendingPay, docsSummary] = await Promise.all([
      this.bookingsBetween(weekStart.toUTC().toISO()!, weekEnd.toUTC().toISO()!),
      this.upcomingBookings(40),
      // Mismo criterio que porHacerCount: la fila enlaza a /admin/reservas.
      this.db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending_payment")
        .in("kind", [...SELLABLE_ORDER_KINDS]),
      this.pendingTaxDocsSummary(),
    ]);

    const sessions = weekBookings.filter((b) => isSellableSession(b.kind));
    const isToday = (b: AdminBooking) => {
      const s = DateTime.fromISO(b.startsAt).setZone(TZ);
      return s >= todayStart && s < todayEnd;
    };
    // Solo reservas de cliente: una sesión de curso no tiene código de acceso
    // que enviar ni cliente a quien mostrarle en "Agenda de hoy".
    const vendidas = upcoming.filter((b) => isSellableSession(b.kind));
    const today = vendidas.filter(isToday);

    const weekRevenue = sessions.reduce((s, b) => s + (b.orderStatus === "paid" ? (b.amount ?? 0) : 0), 0);

    return {
      todaySessions: today.length,
      weekRevenue,
      weekOccupancyPct: await this.weekOccupancy(weekStart, sessions),
      pendingBoletas: docsSummary.count,
      oldestPendingDocAt: docsSummary.oldestCreatedAt,
      pendingPayments: pendingPay.count ?? 0,
      accessToLoad: await this.accessToLoadCount(),
      accessToRemove: await this.accessToRemoveCount(),
      today,
      upcoming: vendidas.filter((b) => !isToday(b)).slice(0, 12),
    };
  }

  /**
   * Conteo liviano de pendientes (boletas + pagos) para el badge de "Hoy".
   *
   * Los pagos se acotan a `kind='booking'`: el badge lleva a /admin/reservas, y un
   * cobro de curso no aparece ahí (no tiene reserva). Contarlo acá mandaría al
   * dueño a buscar algo que esa lista nunca le va a mostrar. El curso tiene su
   * propio contador en su sección.
   */
  async porHacerCount(): Promise<number> {
    const [b, p, load, remove] = await Promise.all([
      this.db.from("tax_documents").select("id", { count: "exact", head: true }).eq("status", "pendiente"),
      this.db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending_payment")
        .in("kind", [...SELLABLE_ORDER_KINDS]),
      // Los dos pasos manuales del PIN: cargarlo en la Yale y sacarlo después.
      this.accessToLoadCount(),
      this.accessToRemoveCount(),
    ]);
    return (b.count ?? 0) + (p.count ?? 0) + load + remove;
  }

  /** Ocupación de la semana: horas reservadas ÷ horas de apertura (0–100). */
  private async weekOccupancy(weekStart: DateTime, sessions: AdminBooking[]): Promise<number> {
    const { data: r } = await this.db.from("resources").select("id").eq("active", true).limit(1).single();
    if (!r) return 0;
    const { data: oh } = await this.db
      .from("opening_hours")
      .select("weekday, open_minute, close_minute")
      .eq("resource_id", r.id);
    let openMin = 0;
    for (let i = 0; i < 7; i++) {
      const wd = weekStart.plus({ days: i }).weekday % 7; // Luxon 1=Lun..7=Dom → 0=Dom..6=Sáb
      const row = (oh ?? []).find((x) => x.weekday === wd);
      if (row) openMin += row.close_minute - row.open_minute;
    }
    if (openMin === 0) return 0;
    const bookedMin = sessions.reduce(
      (s, b) => s + DateTime.fromISO(b.endsAt).diff(DateTime.fromISO(b.startsAt), "minutes").minutes,
      0,
    );
    return Math.min(100, Math.round((bookedMin / openMin) * 100));
  }

  async getBooking(id: string): Promise<AdminBookingDetail | null> {
    // Select propio (más rico que el compartido) para no cargar campos MP en los listados.
    const DETAIL_SELECT =
      "id, starts_at, ends_at, status, kind, customer_name, customer_email, customer_phone, access_code, access_sent_at, created_at, cancelled_at, notes, order_id, customer_id, reschedule_id, access_loaded_at, access_removed_at, orders(amount_clp, status, paid_at, refunded_at, refunded_amount_clp, points_redeemed_clp, mp_payment_id, mp_preference_id, mp_refund_id, payment_snapshot, payment_method, pricing_snapshot), course_practice_redemptions(enrollment_id), course_sessions(n, title)";
    const { data } = await this.db.from("reservations").select(DETAIL_SELECT).eq("id", id).single();
    if (!data) return null;
    const row = data as unknown as ResRow & {
      access_loaded_at: string | null;
      access_removed_at: string | null;
      orders:
        | (NonNullable<ResRow["orders"]> & {
            points_redeemed_clp: number | null;
            mp_payment_id: string | null;
            mp_preference_id: string | null;
            mp_refund_id: string | null;
            payment_snapshot: PaymentSnapshot | null;
            payment_method: string | null;
            pricing_snapshot: Json | null;
          })
        | null;
    };
    const base = map(row);

    let lines: { description: string; subtotal: number }[] = [];
    let addonKeys: string[] = [];
    let concession: CarriedConcession = { amount: 0, description: "" };
    let taxDocs: AdminBookingDetail["taxDocs"] = [];
    if (base.orderId) {
      const { data: l } = await this.db
        .from("order_lines")
        .select("line_type, description, subtotal_clp, addon_key")
        .eq("order_id", base.orderId);
      lines = (l ?? []).map((x) => ({ description: x.description, subtotal: x.subtotal_clp }));
      addonKeys = (l ?? []).map((x) => x.addon_key).filter((k): k is string => !!k);
      // El descuento que decidió el staff, para que el diálogo de reagendamiento
      // proyecte el MISMO delta que después calcula el servidor.
      concession = concessionFromLines(l ?? [], snapshotQuote(row.orders?.pricing_snapshot ?? null));
    }
    // taxDocsForReservation ya maneja orderId=null (una reserva sin pedido, p. ej. un
    // bloqueo, igual podría tener boletas vía sus propios reagendamientos-delta).
    taxDocs = await this.taxDocsForReservation(id, base.orderId);
    // Eventos de reagendamiento (keyed por reserva; los bloqueos no tienen).
    const { data: moves } = await this.db
      .from("reschedules")
      .select("id, kind, status, delta_order_id, old_starts_at, new_starts_at, new_ends_at, delta_clp, settled_clp, offline_settled_clp, created_at, applied_at")
      .eq("reservation_id", id)
      .order("created_at", { ascending: true });
    // Cobro pendiente: link persistido y vencimiento del hold del cupo (una fila por reserva
    // a lo más, por el índice único parcial).
    const pendingCharge = (moves ?? []).find((m) => m.status === "pending_charge");
    let initPoint: string | null = null;
    let holdExpiresAt: string | null = null;
    if (pendingCharge?.delta_order_id) {
      const { data: pi } = await this.db
        .from("payment_intents")
        .select("init_point")
        .eq("order_id", pendingCharge.delta_order_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      initPoint = pi?.init_point ?? null;
      const { data: hold } = await this.db
        .from("reservations")
        .select("expires_at, status")
        .eq("reschedule_id", pendingCharge.id)
        .maybeSingle();
      holdExpiresAt = hold?.status === "held" ? (hold.expires_at ?? null) : null;
    }
    // Esta reserva es el hold del cupo de OTRA reserva (reagendamiento pendiente).
    let holdOf: AdminBookingDetail["holdOf"] = null;
    if (row.reschedule_id) {
      const { data: h } = await this.db
        .from("reschedules")
        .select("reservation_id, delta_clp, status")
        .eq("id", row.reschedule_id)
        .maybeSingle();
      if (h) holdOf = { reservationId: h.reservation_id, deltaClp: h.delta_clp, status: h.status };
    }
    const reschedules = (moves ?? []).map((m) => ({
      id: m.id,
      kind: m.kind,
      status: m.status,
      deltaOrderId: m.delta_order_id,
      oldStartsAt: m.old_starts_at,
      newStartsAt: m.new_starts_at,
      newEndsAt: m.new_ends_at,
      deltaClp: m.delta_clp,
      settledClp: m.settled_clp,
      offlineSettledClp: m.offline_settled_clp,
      createdAt: m.created_at,
      appliedAt: m.applied_at,
      initPoint: m.status === "pending_charge" ? initPoint : null,
      holdExpiresAt: m.status === "pending_charge" ? holdExpiresAt : null,
    }));

    return {
      ...base,
      holdOf,
      lines,
      addonKeys,
      concessionClp: concession.amount,
      concessionLabel: concession.description,
      pointsRedeemedClp: row.orders?.points_redeemed_clp ?? 0,
      taxDocs,
      reschedules,
      mpPaymentId: row.orders?.mp_payment_id ?? null,
      mpPreferenceId: row.orders?.mp_preference_id ?? null,
      mpRefundId: row.orders?.mp_refund_id ?? null,
      paymentSnapshot: row.orders?.payment_snapshot ?? null,
      paymentMethod: row.orders?.payment_method ?? null,
      accessLoadedAt: row.access_loaded_at ?? null,
      accessRemovedAt: row.access_removed_at ?? null,
    };
  }

  /**
   * Timeline de la reserva desde el log append-only booking_events: fuente única,
   * ya ordenada (más reciente primero, con `seq` como desempate a igual instante).
   */
  async getBookingTimeline(reservationId: string): Promise<BookingTimelineEvent[]> {
    const { data, error } = await this.db
      .from("booking_events")
      .select("type, category, amount_clp, payment_ref, detail, occurred_at")
      .eq("reservation_id", reservationId)
      .order("occurred_at", { ascending: false })
      .order("seq", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((e) => ({
      type: e.type,
      category: e.category as BookingTimelineCategory,
      amountClp: e.amount_clp,
      paymentRef: e.payment_ref,
      detail: e.detail as BookingTimelineEvent["detail"],
      occurredAt: e.occurred_at,
    }));
  }

  // ── Documentos tributarios (superficie SII) ──────────────────────────────

  async taxDocsForOrders(orderIds: string[]): Promise<TaxDocRaw[]> {
    if (orderIds.length === 0) return [];
    const { data, error } = await this.db
      .from("tax_documents")
      .select(TAX_DOC_SELECT)
      .in("order_id", orderIds)
      .order("created_at", { ascending: true })
      // Misma tx (mismo created_at): la NC va antes que la boleta de saldo que la
      // acompaña — mismo criterio que byChrono en tax-doc-steps.ts. El enum
      // tax_doc_kind declara 'boleta' antes que 'nota_credito', así que DESC la
      // ordena primero; `id` como último desempate solo por determinismo.
      .order("kind", { ascending: false })
      .order("id", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map(toTaxDocRaw);
  }

  async taxDocsForOrder(orderId: string): Promise<TaxDocRaw[]> {
    return this.taxDocsForOrders([orderId]);
  }

  /**
   * Documentos de una reserva: los de su pedido + los de sus órdenes delta. La boleta
   * de un encarecimiento con slot tomado vive en la orden de DELTA (apply_reschedule_charge),
   * y sin este fallback la ficha no la mostraría nunca.
   */
  async taxDocsForReservation(reservationId: string, orderId: string | null): Promise<TaxDocRaw[]> {
    const { data, error } = await this.db
      .from("reschedules")
      .select("delta_order_id")
      .eq("reservation_id", reservationId)
      .not("delta_order_id", "is", null);
    if (error) throw new Error(error.message);
    const ids = [...(orderId ? [orderId] : []), ...(data ?? []).map((r) => r.delta_order_id!)];
    return this.taxDocsForOrders([...new Set(ids)]);
  }

  /** Todos los documentos del pedido al que pertenece `docId`; `null` si el doc no existe. */
  async taxDocsForOrderOf(docId: string): Promise<TaxDocRaw[] | null> {
    const { data, error } = await this.db.from("tax_documents").select("order_id").eq("id", docId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    return this.taxDocsForOrder(data.order_id);
  }

  /** Cola SII: pedidos con algo pendiente, más antiguo primero, con todos sus docs y a dónde ir. */
  async pendingTaxDocsQueue(): Promise<PendingTaxDocGroup[]> {
    const { data: pend, error } = await this.db
      .from("tax_documents")
      .select("order_id, created_at")
      .eq("status", "pendiente")
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    const oldest = new Map<string, string>();
    for (const p of pend ?? []) if (!oldest.has(p.order_id)) oldest.set(p.order_id, p.created_at);
    const orderIds = [...oldest.keys()];
    if (orderIds.length === 0) return [];

    const [docs, res, deltas, enr, ords] = await Promise.all([
      this.taxDocsForOrders(orderIds),
      this.db.from("reservations").select("id, order_id, customer_name, starts_at").in("order_id", orderIds).in("kind", [...SELLABLE_KINDS]),
      this.db.from("reschedules").select("delta_order_id, reservation_id").in("delta_order_id", orderIds),
      this.db.from("course_enrollments").select("id, order_id, student_name, course_generations(code)").in("order_id", orderIds),
      this.db.from("orders").select("id, customer_name").in("id", orderIds),
    ]);
    // Reservas alcanzadas solo vía orden delta: segundo lookup por id.
    const deltaResIds = [...new Set((deltas.data ?? []).map((d) => d.reservation_id))];
    const viaDelta = deltaResIds.length
      ? await this.db.from("reservations").select("id, order_id, customer_name, starts_at").in("id", deltaResIds)
      : { data: [] as { id: string; order_id: string | null; customer_name: string | null; starts_at: string }[] };

    const resByOrder = new Map((res.data ?? []).map((r) => [r.order_id, r]));
    const resById = new Map((viaDelta.data ?? []).map((r) => [r.id, r]));
    const deltaToRes = new Map((deltas.data ?? []).map((d) => [d.delta_order_id, d.reservation_id]));
    // Un dúo son dos inscripciones sobre el mismo pedido: con una basta para ir a la ficha.
    const enrByOrder = new Map((enr.data ?? []).map((e) => [e.order_id, e]));
    const orderName = new Map((ords.data ?? []).map((o) => [o.id, o.customer_name]));
    const docsByOrder = new Map<string, TaxDocRaw[]>();
    for (const d of docs) docsByOrder.set(d.orderId, [...(docsByOrder.get(d.orderId) ?? []), d]);

    const context = (orderId: string): PendingTaxDocContext => {
      const r = resByOrder.get(orderId) ?? resById.get(deltaToRes.get(orderId) ?? "");
      if (r) return { kind: "reserva", reservationId: r.id, customerName: r.customer_name, startsAt: r.starts_at };
      const e = enrByOrder.get(orderId);
      if (e) return { kind: "curso", enrollmentId: e.id, studentName: e.student_name, generationCode: e.course_generations?.code ?? "" };
      return { kind: "pedido", customerName: orderName.get(orderId) ?? null };
    };

    return orderIds
      .map((orderId) => ({ orderId, oldestPendingAt: oldest.get(orderId)!, docs: docsByOrder.get(orderId) ?? [], context: context(orderId) }))
      .sort((a, b) => a.oldestPendingAt.localeCompare(b.oldestPendingAt));
  }

  async pendingTaxDocsSummary(): Promise<PendingTaxDocsSummary> {
    const { data, count, error } = await this.db
      .from("tax_documents")
      .select("created_at", { count: "exact" })
      .eq("status", "pendiente")
      .order("created_at", { ascending: true })
      .limit(1);
    if (error) throw new Error(error.message);
    return { count: count ?? 0, oldestCreatedAt: data?.[0]?.created_at ?? null };
  }

  async upcomingBlocks(limit = 50): Promise<AdminBooking[]> {
    const { data } = await this.db
      .from("reservations")
      .select(SELECT)
      .eq("kind", "block")
      .gte("ends_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(limit);
    return ((data as unknown as ResRow[]) ?? []).map(map);
  }

  async defaultResource(): Promise<{ id: string; timezone: string } | null> {
    const { data: r } = await this.db
      .from("resources")
      .select("id, location_id")
      .eq("active", true)
      .limit(1)
      .single();
    if (!r) return null;
    const { data: loc } = await this.db
      .from("locations")
      .select("timezone")
      .eq("id", r.location_id)
      .single();
    return { id: r.id, timezone: loc?.timezone ?? "America/Santiago" };
  }

  // ── escrituras
  /**
   * Orden asociada a una reserva, con lo necesario para decidir el reembolso:
   * estado, pago MP, montos (boleta viva = amount − refunded) y inicio de sesión
   * (para la política de cancelación).
   */
  /** Igual que orderForReservation pero por PEDIDO: el curso no tiene reserva. */
  async orderById(orderId: string): Promise<{
    orderId: string;
    status: string;
    mpPaymentId: string | null;
    amountClp: number;
    refundedAmountClp: number;
    pointsRedeemedClp: number;
  } | null> {
    const { data: o } = await this.db
      .from("orders")
      .select("status, mp_payment_id, amount_clp, refunded_amount_clp, points_redeemed_clp")
      .eq("id", orderId)
      .maybeSingle();
    if (!o) return null;
    return {
      orderId,
      status: o.status,
      mpPaymentId: o.mp_payment_id,
      amountClp: o.amount_clp,
      refundedAmountClp: o.refunded_amount_clp,
      pointsRedeemedClp: o.points_redeemed_clp,
    };
  }

  async orderForReservation(reservationId: string): Promise<{
    orderId: string;
    status: string;
    mpPaymentId: string | null;
    amountClp: number;
    refundedAmountClp: number;
    pointsRedeemedClp: number;
    startsAt: string | null;
  } | null> {
    const { data: r } = await this.db
      .from("reservations")
      .select("order_id, starts_at")
      .eq("id", reservationId)
      .single();
    if (!r?.order_id) return null;
    const { data: o } = await this.db
      .from("orders")
      .select("status, mp_payment_id, amount_clp, refunded_amount_clp, points_redeemed_clp")
      .eq("id", r.order_id)
      .single();
    if (!o) return null;
    return {
      orderId: r.order_id,
      status: o.status,
      mpPaymentId: o.mp_payment_id,
      amountClp: o.amount_clp,
      refundedAmountClp: o.refunded_amount_clp ?? 0,
      pointsRedeemedClp: o.points_redeemed_clp ?? 0,
      startsAt: r.starts_at,
    };
  }

  /** Fila `pending_charge`/`pending_refund` viva de esta reserva, si la hay (H1). */
  async pendingRescheduleFor(reservationId: string): Promise<{ kind: "charge" | "refund"; amountClp: number } | null> {
    const { data, error } = await this.db
      .from("reschedules")
      .select("status, delta_clp")
      .eq("reservation_id", reservationId)
      .in("status", ["pending_charge", "pending_refund"])
      .maybeSingle();
    // Es una guarda de cancelación: un error de lectura tiene que CERRAR (lanzar), no abrir
    // (null = "no hay nada pendiente" y se cancelaría encima de un reembolso en vuelo).
    if (error) throw new Error(error.message);
    if (!data) return null;
    return { kind: data.status === "pending_charge" ? "charge" : "refund", amountClp: data.delta_clp };
  }

  /**
   * Convierte un hold de cliente (10 min) en hold firme (expires_at null) antes de emitir
   * un link de pago de 72 h — el link no debe sobrevivir al cupo. Queda en el mismo estado
   * que una reserva manual pendiente: expire_abandoned_manual_holds lo barre a las 72 h si
   * nadie paga. Un hold ya vencido (aunque el barrido no lo haya marcado) NO se resucita.
   *
   * Cuando no hay nada que afirmar devuelve el estado EFECTIVO observado ('expired',
   * 'confirmed', 'cancelled' — o 'held' si cambió entre las dos lecturas) para que la acción
   * hable con precisión: "venció" no es lo mismo que "ya está pagada".
   */
  async firmUpHold(reservationId: string): Promise<"firmed" | "already_firm" | ReservationStatus> {
    const { data: updated, error } = await this.db
      .from("reservations")
      .update({ expires_at: null })
      .eq("id", reservationId)
      .eq("status", "held")
      .not("expires_at", "is", null)
      .gt("expires_at", new Date().toISOString())
      .select("id");
    if (error) throw new Error(error.message);
    if (updated && updated.length > 0) return "firmed";
    const { data: r, error: selErr } = await this.db
      .from("reservations")
      .select("status, expires_at")
      .eq("id", reservationId)
      .single();
    if (selErr) throw new Error(selErr.message);
    if (r.status === "held" && r.expires_at === null) return "already_firm";
    return effectiveReservationStatus(r.status, r.expires_at);
  }

  /** Boletas vivas + su pago (más-antigua-primero) para repartir el reembolso por-pago. */
  async backingBoletas(orderId: string): Promise<BackingBoleta[]> {
    const { data, error } = await this.db.rpc("order_backing_boletas", { p_order: orderId });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({ liveAmount: r.live_amount, paymentId: r.payment_id }));
  }

  /**
   * Cancela una reserva SIN reembolso (la orden pagada queda 'paid'; la no pagada
   * → 'cancelled'). Los reembolsos van por `mark_refunded` (RefundService).
   */
  async cancelBooking(reservationId: string): Promise<void> {
    const { error } = await this.db.rpc("cancel_booking", { p_reservation: reservationId });
    if (error) throw new Error(error.message);
  }

  /** Orden 100% puntos: cancela reserva, marca 'refunded' y repone puntos (sin NC). */
  async refundPointsOrder(orderId: string, restorePoints: number): Promise<void> {
    const { error } = await this.db.rpc("refund_points_order", {
      p_order: orderId,
      p_restore: restorePoints,
    });
    if (error) throw new Error(error.message);
  }

  /**
   * Registra un pago offline. Devuelve el estado del RPC: 'confirmed' (hold confirmado),
   * 'paid_no_hold', o 'already_paid' (la orden ya estaba pagada: no se tocó nada).
   */
  async confirmOffline(orderId: string, method: OfflineMethod): Promise<string> {
    const { data, error } = await this.db.rpc("confirm_payment", {
      p_order: orderId,
      // Sin id de MP: el tipo generado no admite null, pero la función sí.
      p_payment_id: null as unknown as string,
      p_method: method,
    });
    if (error) throw new Error(error.message);
    return data as string;
  }

  /** Libera el hold y cancela una orden no pagada (limpieza si confirmar el pago falla). */
  async cancelUnpaidOrder(orderId: string): Promise<void> {
    const { error } = await this.db.rpc("cancel_unpaid_order", { p_order: orderId });
    if (error) throw new Error(error.message);
  }

  /**
   * Notas internas de la reserva de una orden (reserva manual pagada); devuelve
   * el id de la reserva. Con notes null solo resuelve el id, sin escribir.
   */
  async setNotesForOrder(orderId: string, notes: string | null): Promise<string | null> {
    if (notes) {
      const { data, error } = await this.db
        .from("reservations")
        .update({ notes })
        .eq("order_id", orderId)
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return data?.id ?? null;
    }
    const { data } = await this.db.from("reservations").select("id").eq("order_id", orderId).single();
    return data?.id ?? null;
  }

  /** Marca emitida con folio. Primera vez fija `emitted_at`; una corrección lo conserva. */
  async recordTaxDocFolio(docId: string, folio: string, firstTime: boolean): Promise<void> {
    const patch = firstTime ? { status: "emitida" as const, folio, emitted_at: new Date().toISOString() } : { folio };
    const { error } = await this.db.from("tax_documents").update(patch).eq("id", docId);
    if (error) throw new Error(error.message);
  }

  /**
   * Evento de timeline al registrar un folio. La reserva se resuelve por la orden del
   * documento, con fallback a `reschedules.delta_order_id` (la boleta delta de un
   * encarecimiento con slot tomado vive en la orden de delta). Un pedido de curso sin
   * reserva no loguea: no tiene timeline. Lanza si el RPC falla; el servicio lo captura.
   */
  async logTaxDocEmitted(doc: TaxDocRaw, folio: string, previousFolio: string | null, actor: string | null): Promise<void> {
    const { data: r } = await this.db
      .from("reservations").select("id").eq("order_id", doc.orderId).in("kind", [...SELLABLE_KINDS]).limit(1).maybeSingle();
    let reservationId = r?.id ?? null;
    if (!reservationId) {
      const { data: d } = await this.db
        .from("reschedules").select("reservation_id").eq("delta_order_id", doc.orderId).limit(1).maybeSingle();
      reservationId = d?.reservation_id ?? null;
    }
    if (!reservationId) return;
    const { error } = await this.db.rpc("log_booking_event", {
      p_reservation: reservationId,
      p_type: doc.kind === "boleta" ? "boleta_emitted" : "nota_credito_emitted",
      p_order: doc.orderId,
      p_tax_doc: doc.id,
      p_amount: doc.total,
      p_detail: previousFolio ? { folio, previous_folio: previousFolio } : { folio },
      p_created_by: actor ?? undefined,
    });
    if (error) throw new Error(error.message);
  }

  /**
   * Cambia el cliente de una reserva vigente (rpc `assign_booking_customer`).
   * TODO lo hace la RPC en una transacción: reescribe el snapshot de la reserva,
   * del pedido y de los pedidos delta, mueve el earn neto entre fichas con un
   * par de `adjust`, otorga el retro si el pedido nunca ganó, y registra el
   * evento `customer_changed`. Acá no se reimplementa nada: solo se traducen
   * sus cinco sentinelas a copy con el mapa del dominio.
   *
   * Reasignar a la MISMA ficha es un no-op silencioso de la RPC (sin evento,
   * sin ledger): no es un error y no hay que tratarlo como tal.
   */
  async assignCustomer(reservationId: string, customerId: string, actor: string | null): Promise<void> {
    const { error } = await this.db.rpc("assign_booking_customer", {
      p_reservation: reservationId,
      p_customer: customerId,
      p_created_by: actor ?? undefined,
    });
    if (error) {
      const sentinel = customerDbErrorCode(error.code, null, error.message);
      throw new Error(sentinel === "unknown" ? CUSTOMER_GENERIC_DB_ERROR : sentinel, { cause: error.message });
    }
  }

  /**
   * Código tipeado a mano (override). Deja el ciclo en "generado, sin cargar":
   * un código nuevo tiene que volver a cargarse en la cerradura antes de mandarse.
   */
  async markAccess(reservationId: string, code: string): Promise<void> {
    const { error } = await this.db
      .from("reservations")
      .update({ access_code: code, access_loaded_at: null, access_sent_at: null, access_removed_at: null })
      .eq("id", reservationId);
    if (error) throw new Error(error.message);
  }

  /**
   * Mueve la prueba del curso a otra hora (RPC `move_trial_reservation`): solo la hora, sin
   * plata. Devuelve la hora vieja y el pedido para los avisos; el error crudo del RPC
   * (`trial_slot_taken`…) sube tal cual y la acción lo traduce.
   */
  async moveTrial(
    reservationId: string,
    startsAt: string,
    endsAt: string,
    createdBy: string | null,
  ): Promise<{ oldStartsAt: string; oldEndsAt: string; orderId: string | null }> {
    const { data, error } = await this.db.rpc("move_trial_reservation", {
      p_reservation: reservationId,
      p_starts: startsAt,
      p_ends: endsAt,
      ...(createdBy ? { p_created_by: createdBy } : {}),
    });
    if (error) throw new Error(error.message);
    const m = data as { old_starts_at: string; old_ends_at: string; order_id: string | null };
    return { oldStartsAt: m.old_starts_at, oldEndsAt: m.old_ends_at, orderId: m.order_id };
  }

  /** Genera un PIN nuevo (RPC `generate_access_code`) y reinicia el ciclo. */
  async regenerateAccessCode(reservationId: string): Promise<string> {
    const { data: code, error: genError } = await this.db.rpc("generate_access_code");
    if (genError || !code) throw new Error(genError?.message ?? "No se pudo generar el código.");
    await this.markAccess(reservationId, code);
    return code;
  }

  /** El dueño confirmó que el PIN está en la Yale. Desde acá el cron puede mandarlo. */
  async markAccessLoaded(reservationId: string): Promise<void> {
    const { error } = await this.db
      .from("reservations")
      .update({ access_loaded_at: new Date().toISOString() })
      .eq("id", reservationId)
      .not("access_code", "is", null);
    if (error) throw new Error(error.message);
  }

  /** El dueño confirmó que lo borró de la cerradura: cierra el ciclo. */
  async markAccessRemoved(reservationId: string): Promise<void> {
    const { error } = await this.db
      .from("reservations")
      .update({ access_removed_at: new Date().toISOString() })
      .eq("id", reservationId)
      .not("access_code", "is", null);
    if (error) throw new Error(error.message);
  }

  /**
   * Barrido del cron, primera mitad: toda reserva de sala confirmada sin código
   * recibe uno. Devuelve cuántas. Se genera acá y no en confirm_payment para no
   * tocar el camino de plata.
   */
  async assignMissingAccessCodes(): Promise<number> {
    const { data, error } = await this.db
      .from("reservations")
      .select("id")
      // Solo quien entra solo (la práctica del curso incluida). La sesión guiada no lleva
      // PIN: el dueño o el instructor recibe al alumno en la puerta.
      .in("kind", [...DOOR_ACCESS_KINDS])
      .eq("status", "confirmed")
      .is("access_code", null)
      .gte("ends_at", new Date().toISOString());
    if (error) throw new Error(error.message);
    let n = 0;
    for (const r of data ?? []) {
      const { data: code, error: genError } = await this.db.rpc("generate_access_code");
      if (genError || !code) continue;
      const { error: upError } = await this.db
        .from("reservations")
        .update({ access_code: code })
        .eq("id", r.id)
        .is("access_code", null); // carrera con otra corrida del cron: el primero gana
      if (!upError) n++;
    }
    return n;
  }

  /**
   * Barrido del cron, segunda mitad: reservas cuyo PIN hay que mandar YA. Las
   * cuatro condiciones, todas: confirmada, con código, CARGADO en la cerradura,
   * y empieza dentro de la ventana. Sin `access_loaded_at` no se manda nunca,
   * porque el cliente recibiría un código que no abre.
   */
  async accessCodesDue(windowMinutes: number): Promise<
    {
      id: string;
      code: string;
      startsAt: string;
      customerName: string | null;
      customerEmail: string | null;
      phone: string | null;
      whatsappOptIn: boolean;
      people: SessionPerson[];
    }[]
  > {
    const now = new Date();
    const until = new Date(now.getTime() + windowMinutes * 60_000);
    const { data, error } = await this.db
      .from("reservations")
      // Literal: el inferidor de PostgREST necesita el string completo.
      .select(
        `id, access_code, starts_at, customer_name, customer_email, customer_phone, customers(phone, whatsapp_opt_in), ${PRACTICE_PEOPLE}`,
      )
      .in("kind", [...DOOR_ACCESS_KINDS])
      .eq("status", "confirmed")
      .not("access_code", "is", null)
      .not("access_loaded_at", "is", null)
      .is("access_sent_at", null)
      .gte("starts_at", now.toISOString())
      .lte("starts_at", until.toISOString());
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      code: r.access_code as string,
      startsAt: r.starts_at,
      customerName: r.customer_name,
      customerEmail: r.customer_email,
      phone: r.customers?.phone ?? r.customer_phone,
      whatsappOptIn: r.customers?.whatsapp_opt_in ?? false,
      people: practicePeople(r.course_practice_redemptions),
    }));
  }

  /** Marca el envío. Solo si aún no estaba marcado: dos corridas del cron no mandan dos veces. */
  async markAccessSent(reservationId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from("reservations")
      .update({ access_sent_at: new Date().toISOString() })
      .eq("id", reservationId)
      .is("access_sent_at", null)
      .select("id");
    if (error) throw new Error(error.message);
    return (data?.length ?? 0) > 0;
  }

  /** Suelta el reclamo de envío cuando el correo falló, para que la próxima corrida reintente. */
  async releaseAccessSent(reservationId: string): Promise<void> {
    const { error } = await this.db.from("reservations").update({ access_sent_at: null }).eq("id", reservationId);
    if (error) throw new Error(error.message);
  }

  /**
   * Las dos listas de /admin/cerradura. Mismos predicados que los conteos de abajo
   * (por eso viven juntos): el número de "Por hacer" y la lista tienen que coincidir.
   * "Por cargar" ordena por inicio ascendente (lo más urgente primero); "por quitar"
   * también ascendente, o sea el más viejo primero — es el que lleva más tiempo
   * abriendo la puerta sin dueño. Tope de 100: el dueño nunca debería acumular más
   * y, si pasa, el panel igual muestra el conteo real.
   */
  async accessToLoad(): Promise<AccessWorkRow[]> {
    const { data, error } = await this.db
      .from("reservations")
      .select(ACCESS_WORK_SELECT)
      .in("kind", [...DOOR_ACCESS_KINDS])
      .eq("status", "confirmed")
      .not("access_code", "is", null)
      .is("access_loaded_at", null)
      .gte("ends_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(100);
    if (error) throw new Error(error.message);
    return (data ?? []).map(accessWorkRow);
  }

  async accessToRemove(): Promise<AccessWorkRow[]> {
    // Sin filtro de kind a propósito: todo código que quedó en la cerradura se quita,
    // también el de una sesión guiada de antes de que dejaran de llevar PIN.
    const { data, error } = await this.db
      .from("reservations")
      .select(ACCESS_WORK_SELECT)
      .not("access_code", "is", null)
      .is("access_removed_at", null)
      .lt("ends_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(100);
    if (error) throw new Error(error.message);
    return (data ?? []).map(accessWorkRow);
  }

  /** PIN generado y sin cargar, para una sesión que todavía no terminó. */
  async accessToLoadCount(): Promise<number> {
    const { count } = await this.db
      .from("reservations")
      .select("id", { count: "exact", head: true })
      .in("kind", [...DOOR_ACCESS_KINDS])
      .eq("status", "confirmed")
      .not("access_code", "is", null)
      .is("access_loaded_at", null)
      .gte("ends_at", new Date().toISOString());
    return count ?? 0;
  }

  /** Códigos que siguen en la cerradura después de la sesión: la mitad del ciclo que nadie ve. */
  async accessToRemoveCount(): Promise<number> {
    const { count } = await this.db
      .from("reservations")
      .select("id", { count: "exact", head: true })
      .not("access_code", "is", null)
      .is("access_removed_at", null)
      .lt("ends_at", new Date().toISOString());
    return count ?? 0;
  }

  async createBlock(resourceId: string, startsAt: string, endsAt: string): Promise<void> {
    const { error } = await this.db.from("reservations").insert({
      resource_id: resourceId,
      kind: "block",
      status: "confirmed",
      starts_at: startsAt,
      ends_at: endsAt,
    });
    if (error) throw new Error(error.code === "23P01" ? "overlap" : error.message);
  }

  /**
   * Reserva de cortesía: confirmada, sin pedido ni boleta (comp gratis). Devuelve el id.
   *
   * INVARIANTE (spec §"Invariante central"): quien escribe customer_id escribe también el
   * snapshot DESDE la ficha. La cortesía no pasa por create_checkout, así que replica su
   * semántica a mano: con `customerId` manda la ficha; sin id pero con email, la resuelve el
   * MISMO escritor de invitados que usa el checkout (`upsert_guest_customer`), que devuelve
   * null cuando el email no pasa la puerta de forma → la reserva queda sin vincular.
   *
   * Son dos o tres sentencias (rpc + opcional select + insert): un `slot_taken` en el insert
   * deja la ficha creada. Es dato válido de directorio, no un huérfano — decisión explícita de
   * la spec.
   *
   * OJO (fix round 2): `upsert_guest_customer` no solo CREA. Sobre una ficha de invitado que
   * ya existe también PISA nombre y teléfono con lo tipeado (para el checkout eso es lo
   * correcto: lo recién escrito es la verdad más fresca para WhatsApp/MP). Así que una
   * cortesía que después falla por `slot_taken` no deja "solo una ficha nueva": si el email
   * ya era de un cliente real, le deja el contacto REESCRITO, y eso no se revierte. Un typo
   * en el nombre o un teléfono viejo quedan en el directorio aunque la reserva nunca exista.
   * Un titular de cuenta (`auth_user_id` no nulo) está a salvo: conserva nombre y email, y
   * solo se le rellena un teléfono vacío.
   *
   * LOCKS sobre `customers` (fix round 2, Finding 2 — corrige la consecuencia escrita en el fix
   * round 1: esa versión decía que reordenar el insert de `reservations` antes del rpc armaba
   * un ciclo KEY SHARE → NO KEY UPDATE. Eso es FALSO: verificado en vivo con dos conexiones
   * — una sostiene `FOR KEY SHARE` 8s mientras la otra pide `FOR NO KEY UPDATE` sobre la MISMA
   * fila, y viceversa; en ambas direcciones la segunda entra en 3-4ms, sin esperar nada. Los dos
   * modos son COMPATIBLES entre sí — no conflictan, no hay ciclo posible solo por reordenar
   * estas dos sentencias. Ver report § Fix round 2 para la evidencia completa.):
   *
   * El upsert de `upsert_guest_customer` SÍ toma el lock más fuerte que existe sobre la fila
   * del cliente, `FOR NO KEY UPDATE` (el `on conflict do update` solo toca columnas que no son
   * key, igual que el bloque de canje de `create_checkout` tras el fix round 1 de la Task 3) —
   * el mismo lock, no uno distinto, así que cortesía y el canje SÍ compiten por la fila. Es
   * seguro porque ese `FOR NO KEY UPDATE` vive en SU PROPIA sentencia autocommit (el rpc), y
   * para cuando el insert de `reservations` toma el `FOR KEY SHARE` implícito de la FK
   * (sentencia aparte, autocommit también), el `FOR NO KEY UPDATE` del rpc ya se soltó — nunca
   * están sostenidos a la vez (aunque, como se verificó arriba, tampoco importaría si lo
   * estuvieran: son compatibles).
   *
   * Los dos peligros REALES sobre esta fila (no el que se escribió en el fix round 1):
   * 1. El ciclo de una sola fila es sostener `FOR KEY SHARE` (por la FK) y DESPUÉS pedir
   *    `FOR UPDATE` — no `NO KEY UPDATE` — sobre esa MISMA fila. Es exactamente el ciclo que el
   *    fix round 1 de la Task 3 cerró bajando el lock del canje de `FOR UPDATE` a `FOR NO KEY
   *    UPDATE`; por eso ningún escritor de este camino puede volver a pedir `FOR UPDATE` sobre
   *    `customers`.
   * 2. El peligro ordinario multi-fila: dos cortesías que tocan DOS fichas distintas en orden
   *    opuesto (p.ej. cortesía A vincula la 1 y luego la 2; cortesía B vincula la 2 y luego la
   *    1) deadlockean igual que cualquier transacción multi-fila sin orden fijo, sin importar
   *    el modo de lock que usen.
   */
  async createCourtesyBooking(
    resourceId: string,
    startsAt: string,
    endsAt: string,
    customer: { name?: string; email?: string; phone?: string },
    notes?: string,
    customerId?: string,
  ): Promise<string> {
    let linkedId: string | null = customerId ?? null;

    if (linkedId === null && customer.email) {
      const { data: guestId, error: guestErr } = await this.db.rpc("upsert_guest_customer", {
        // El generador tipa los text params como `string` y el retorno como no-nulo; la
        // función SQL acepta NULL y devuelve NULL si el email no pasa la puerta. Los casts
        // documentan el gap, no cambian runtime.
        p_name: (customer.name ?? null) as unknown as string,
        p_email: customer.email,
        p_phone: (customer.phone ?? null) as unknown as string,
      });
      if (guestErr) throw new Error(guestErr.message);
      linkedId = (guestId as string | null) ?? null;
    }

    // Fix round 1 (Finding 1): nombre, email y teléfono se normalizan IGUAL que create_checkout
    // (supabase/migrations/20260909130000_customer_directory_activate.sql:106-109 —
    // `nullif(left(trim(name), 80), '')`, `nullif(lower(trim(email)), '')`, y el teléfono solo
    // si `char_length(trim(phone))` cae entre 6 y 40). Sin esto, un teléfono de 3 dígitos
    // quedaba como "123" por cortesía y como NULL por checkout, y un nombre de 120 caracteres
    // quedaba entero por cortesía y truncado a 80 por checkout — misma ficha, dos snapshots.
    // Si upsert_guest_customer rechaza el email por forma, la reserva queda sin vincular pero
    // con los TRES campos en la MISMA grafía que habría guardado el checkout público. También
    // alimenta los fallbacks de abajo (`rec.name ?? snapName`, `rec.phone ?? snapPhone`), que
    // heredan la normalización por construcción.
    let snapName = customer.name?.trim().slice(0, 80) || null;
    let snapEmail = customer.email?.trim().toLowerCase() || null;
    const phoneTrimmed = customer.phone?.trim();
    let snapPhone = phoneTrimmed && phoneTrimmed.length >= 6 && phoneTrimmed.length <= 40 ? phoneTrimmed : null;

    if (linkedId !== null) {
      const { data: rec, error: recErr } = await this.db
        .from("customers")
        .select("name, email, phone")
        .eq("id", linkedId)
        .maybeSingle();
      if (recErr) throw new Error(recErr.message);
      if (!rec) throw new Error("customer_not_found");
      // Espejo de create_checkout (20261017120000): sin customerId (invitado por email) gana lo
      // tipeado, porque upsert_guest_customer ya no lo copia a una ficha existente; con
      // customerId elegido en el picker manda la ficha. El email siempre es el de la ficha.
      const guest = customerId == null;
      snapName = guest ? (snapName ?? rec.name) : (rec.name ?? snapName);
      snapEmail = rec.email;
      snapPhone = guest ? (snapPhone ?? rec.phone) : (rec.phone ?? snapPhone);
    }

    const { data, error } = await this.db
      .from("reservations")
      .insert({
        resource_id: resourceId,
        kind: "booking",
        status: "confirmed",
        starts_at: startsAt,
        ends_at: endsAt,
        customer_name: snapName,
        customer_email: snapEmail,
        customer_phone: snapPhone,
        customer_id: linkedId,
        notes: notes ? `Cortesía — ${notes}` : "Cortesía",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.code === "23P01" ? "slot_taken" : error.message);
    // Best-effort, NO throw: la reserva YA existe (el insert de arriba ya hizo commit).
    // Si esto lanzara, el caller vería "No se pudo crear la reserva" sobre una cortesía
    // que sí se creó — mismo criterio que el email de cortesía (notifyCourtesyCancelled
    // más abajo en el archivo de actions): un fallo del log no puede convertir un éxito
    // en un error, solo dejar un hueco en el timeline que se puede reconstruir a mano.
    const { error: eventErr } = await this.db.rpc("log_booking_event", {
      p_reservation: data.id,
      p_type: "courtesy_confirmed",
    });
    if (eventErr) console.error("[cortesia:event]", eventErr);
    return data.id;
  }

  async deleteBlock(reservationId: string): Promise<void> {
    const { error } = await this.db
      .from("reservations")
      .delete()
      .eq("id", reservationId)
      .eq("kind", "block");
    if (error) throw new Error(error.message);
  }
}
