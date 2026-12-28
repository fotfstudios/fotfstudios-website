import Link from "next/link";
import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { cancelBookingAction, recordTaxDocFolioAction } from "./actions";
import { fmtDate, fmtDateTime, fmtDateTimeSec } from "@/components/admin/format";
import { Card } from "@/components/admin/ui/Card";
import { ConfirmForm } from "@/components/admin/ui/ConfirmForm";
import { CopyButton } from "@/components/admin/ui/CopyButton";
import { Icon } from "@/components/admin/ui/icons";
import { btn } from "@/components/admin/ui/styles";
import { StatusPill } from "@/components/admin/ui/StatusPill";
import { TaxDocsCard } from "@/components/admin/tax-docs/TaxDocsCard";
import { adminRepository, courseRepository, pricingService } from "@/src/composition";
import type { AdminBookingDetail, BookingTimelineEvent, PaymentSnapshot } from "@/src/infrastructure/db/admin-repository";
import { formatCLP } from "@/src/domain/money/money";
import { paymentMethodLabel } from "@/src/domain/money/payment-method";
import { refundPolicy, reschedulePolicy, suggestedRefund } from "@/src/domain/scheduling/cancellation-policy";
import { todayInTz } from "@/src/domain/scheduling/time";
import { canReschedule as kindCanReschedule, isCourseSession, isRoomBlock, isTrialSession } from "@/src/domain/scheduling/reservation-kind";
import { describeTaxDocs } from "@/src/domain/tax/tax-doc-steps";
import { hasPermission } from "@/src/domain/auth/permissions";
import { currentClaims } from "@/src/infrastructure/auth/require-admin";
import { AccessCodeCard } from "./_components/AccessCodeCard";
import { CambiarClienteDialog } from "./_components/CambiarClienteDialog";
import { CancelBookingDialog } from "./_components/CancelBookingDialog";
import { CobroPendiente } from "./_components/CobroPendiente";
import { PendingRescheduleCard } from "./_components/PendingRescheduleCard";
import { RescheduleDialog } from "./_components/RescheduleDialog";
import { MoverPruebaDialog } from "./_components/MoverPruebaDialog";
import { joinNames } from "@/src/domain/course/practice-duo";
import { MoverPracticaDialog } from "@/components/admin/MoverPracticaDialog";
import { courseDayAction, movePracticeAction } from "../../curso/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reserva — Admin", robots: { index: false } };

/** Zona horaria del estudio — misma resolución de siempre (una sala, sin multi-tz). */
const TZ = "America/Santiago";

/** Categoría de cada evento del timeline de actividad (espejo de booking_events.category). */
type ActivityTag = "Reservas" | "Pagos" | "Puntos" | "Documentos tributarios" | "Notificaciones";

/**
 * Tono por categoría (leyenda + punto + chip). Familia oro = plata: oro vivo para
 * pagos en vivo, oro profundo para los documentos del SII, oro atenuado para los
 * puntos (dinero-equivalente que NO toca el banco). Los grises quedan para lo
 * administrativo. Sirena fuera — solo urgencia.
 */
const TAG_TONE: Record<ActivityTag, { dot: string; text: string }> = {
  Pagos: { dot: "bg-gold", text: "text-gold" },
  Puntos: { dot: "bg-gold/60", text: "text-gold/70" },
  "Documentos tributarios": { dot: "bg-gold-deep", text: "text-gold-deep" },
  Reservas: { dot: "bg-bone", text: "text-bone" },
  Notificaciones: { dot: "bg-bone-dim", text: "text-bone-dim" },
};
/** La categoría "Puntos" viene de la DB (booking_event_category); al staff se le dice Beatcoins. */
const TAG_LABEL: Partial<Record<ActivityTag, string>> = { Puntos: "Beatcoins" };
const TAG_ORDER: ActivityTag[] = ["Reservas", "Pagos", "Puntos", "Documentos tributarios", "Notificaciones"];

/** Renderiza un evento del log al par (label es-CL, detalle) del timeline. */
function timelineEntry(
  e: BookingTimelineEvent,
  ctx: { origin: string; originalStart: string; payMethod: string },
): { label: string; detail?: string } {
  const clp = (n: number | null) => (n != null ? formatCLP(n) : "");
  const move = () =>
    e.detail?.old_starts_at && e.detail?.new_starts_at
      ? `${fmtDateTime(e.detail.old_starts_at)} → ${fmtDateTime(e.detail.new_starts_at)}`
      : undefined;
  switch (e.type) {
    case "created":
      return { label: "Reserva creada", detail: `${ctx.origin} · ${fmtDateTime(ctx.originalStart)}` };
    case "courtesy_confirmed":
      return { label: "Confirmada (cortesía)" };
    case "payment_confirmed":
      return { label: "Pago confirmado", detail: `${clp(e.amountClp)} · ${ctx.payMethod}` };
    case "access_sent":
      return { label: "Acceso enviado" };
    case "reschedule_moved":
      return { label: "Reagendada", detail: move() };
    case "reschedule_charge_pending":
      return { label: "Reagendamiento pendiente de pago", detail: `${move() ?? ""} · ${clp(e.amountClp)} extra — se mueve al pagarse` };
    case "reschedule_charge_paid":
      return { label: "Cobro extra por reagendamiento", detail: clp(e.amountClp) };
    case "reschedule_refund":
      return { label: "Reembolso por reagendamiento", detail: clp(e.amountClp) };
    case "reschedule_failed_slot_taken": {
      // `reason` distingue por qué el cobro pagado no movió la reserva (H3/H5):
      // el horario se lo ganaron, la reserva ya no existe, o el cobro estaba
      // anulado/expirado y llegó pagado tarde. Sin distinguir, los tres se veían
      // igual y "horario tomado" era engañoso para los otros dos casos.
      const reason = (e.detail as { reason?: string } | null)?.reason;
      const label =
        reason === "charge_void"
          ? "Cobro anulado pagado tarde"
          : reason === "reservation_gone"
            ? "Reagendamiento fallido (reserva cancelada)"
            : "Reagendamiento fallido (horario tomado)";
      return { label, detail: `${move() ?? ""} · ${clp(e.amountClp)} devueltos` };
    }
    case "reschedule_expired":
      return { label: "Cobro de reagendamiento expirado", detail: move() };
    case "reschedule_cancelled":
      return { label: "Reagendamiento anulado", detail: `${move()} · ${clp(e.amountClp)}` };
    case "points_restored":
      return { label: "Beatcoins repuestos", detail: `+${e.amountClp} Beatcoins` };
    case "boleta_issued":
      return { label: "Boleta generada", detail: clp(e.amountClp) };
    case "boleta_emitted":
      return e.detail?.previous_folio
        ? { label: "Folio de boleta corregido", detail: `${e.detail.previous_folio} → ${e.detail.folio}` }
        : { label: "Boleta emitida", detail: `${e.detail?.folio ? `Folio ${e.detail.folio} · ` : ""}${clp(e.amountClp)}` };
    case "nota_credito_issued":
      return { label: "Nota de crédito generada", detail: clp(e.amountClp) };
    case "nota_credito_emitted":
      return e.detail?.previous_folio
        ? { label: "Folio de nota de crédito corregido", detail: `${e.detail.previous_folio} → ${e.detail.folio}` }
        : { label: "Nota de crédito emitida", detail: `${e.detail?.folio ? `Folio ${e.detail.folio} · ` : ""}${clp(e.amountClp)}` };
    case "points_earned":
      return { label: "Beatcoins otorgados", detail: e.amountClp != null ? `+${e.amountClp} Beatcoins` : undefined };
    case "points_revoked":
      return { label: "Beatcoins revocados", detail: e.amountClp != null ? `−${e.amountClp} Beatcoins` : undefined };
    case "customer_changed": {
      const from = e.detail?.from_name ?? e.detail?.from_email ?? "sin cliente";
      const to = e.detail?.to_name ?? e.detail?.to_email ?? "—";
      const pts = e.detail?.points_moved ?? 0;
      return { label: "Cliente reasignado", detail: `${from} → ${to}${pts > 0 ? ` · ${pts} Beatcoins movidos` : ""}` };
    }
    case "transfer_requested":
      return {
        label: "Eligió pagar por transferencia",
        detail: `${clp(e.amountClp)}${e.detail?.pay_by ? ` · plazo ${fmtDateTime(e.detail.pay_by)}` : ""}`,
      };
    case "transfer_declared":
      return {
        label: "Avisó que transfirió — verificar",
        detail: e.detail?.hold_until ? `Cupo apartado hasta ${fmtDateTime(e.detail.hold_until)}` : undefined,
      };
    case "cancelled":
      return { label: "Cancelada" };
    case "refunded":
      return { label: "Reembolsada", detail: clp(e.amountClp) };
    default:
      return { label: e.type };
  }
}

export default async function BookingDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = await adminRepository().getBooking(id);
  if (!b) notFound();

  // Hold del cupo de un reagendamiento pendiente (migración 20260915120000): no es una
  // reserva propia — es el horario NUEVO que se le guarda al cliente mientras paga la
  // diferencia. No tiene orden ni acciones; todo se maneja desde la ficha original.
  if (b.holdOf) {
    const original = b.holdOf;
    return (
      <>
        <nav className="flex items-center gap-2 label-sm text-bone-quiet">
          <Link href="/admin/reservas" className="transition-colors hover:text-gold">
            Reservas
          </Link>
          <Icon name="chevron" size={12} className="text-bone-quiet/50" />
          <span className="text-bone-dim">{fmtDate(b.startsAt)}</span>
        </nav>
        <header className="mt-4 flex flex-wrap items-center justify-between gap-4 border-b hairline pb-6">
          <div>
            <h1 className="font-display text-3xl text-bone sm:text-4xl">{fmtDateTime(b.startsAt)}</h1>
            <p className="mt-2 flex items-center gap-2">
              <StatusPill status={b.status} />
              <span className="label-sm text-gold">Cupo de reagendamiento</span>
            </p>
          </div>
        </header>
        <div className="mt-8 max-w-xl">
          <Card title="Cupo reservado para un reagendamiento pendiente">
            <p className="text-sm leading-relaxed text-bone-dim">
              {b.customerName ?? "El cliente"} pidió mover su sesión a este horario y debe pagar{" "}
              {formatCLP(original.deltaClp)} de diferencia. Mientras tanto el cupo queda reservado a su nombre
              {b.status === "expired" ? " (venció el plazo del link: el cupo ya se liberó)" : ""}. Cuando pague, la reserva
              original se mueve acá y este hold desaparece; si el cobro se anula o vence, también.
            </p>
            <p className="mt-4">
              <Link href={`/admin/reservas/${original.reservationId}`} className={btn("secondary", "sm")}>
                Ver la reserva original <Icon name="external" size={14} />
              </Link>
            </p>
          </Card>
        </div>
      </>
    );
  }

  const isBlock = isRoomBlock(b.kind);
  // Hora de práctica del curso: sin pedido como una cortesía, pero su saldo vive en la
  // ficha del alumno. Acá solo se mira; moverla o cancelarla se hace allá.
  const isPractice = !!b.practiceEnrollmentId;
  const isCourtesy = !isBlock && !b.orderId && !isPractice;
  const isPaid = !isBlock && !!b.paidAt; // pagada → puede reembolsarse
  // Solo para "Ver ficha ↗": /admin/clientes exige este permiso y sin él daría 403.
  const claims = await currentClaims();
  const canManageCustomers = hasPermission(claims, "customers.manage");
  const canRecordFolio = hasPermission(claims, "reservations.boleta");
  const taxSteps = describeTaxDocs(b.taxDocs, { now: new Date().toISOString() });
  // Cambiar cliente: reserva de sala vigente. La RPC vuelve a verificar todo.
  const canReassign =
    !isBlock && !isPractice && kindCanReschedule(b.kind) && (b.status === "held" || b.status === "confirmed");

  // Cobro o reembolso de reagendamiento pendiente: a lo más UNA fila por reserva
  // (índice único en la migración H3/H5). Con `pending_charge` la reserva sigue en su
  // horario ORIGINAL hasta que se pague o se anule; con `pending_refund` YA se movió y
  // falta que MP devuelva la diferencia. En ambos casos no se puede reagendar de nuevo.
  const pending = b.reschedules.find((m) => m.status === "pending_charge" || m.status === "pending_refund") ?? null;

  // Reagendar: reservas pagadas (sin puntos, ≥12 h de anticipación) o cortesías
  // confirmadas (sin plata no aplica la política — misma flexibilidad que crearlas).
  // Los props del picker se calculan en el server (force-dynamic) solo si aplica.
  // Una prueba del curso no pasa por los RPC de reagendar (son de `booking`): se cancela
  // y se vuelve a crear.
  const canReschedule =
    kindCanReschedule(b.kind) &&
    !isPractice &&
    b.status !== "cancelled" &&
    !pending &&
    ((isPaid && b.pointsRedeemedClp === 0 && reschedulePolicy(b.startsAt).allowed) ||
      (isCourtesy && b.status === "confirmed"));
  const reschedProps = canReschedule ? await rescheduleDialogProps(b, isCourtesy) : null;
  // Prueba del curso: no pasa por los RPC de reagendar (son de `booking`); se mueve solo de
  // hora con move_trial_reservation. Vigente = pendiente o confirmada.
  // Hora de práctica: se mueve acá (también de duración: el saldo absorbe la diferencia);
  // cancelarla sigue siendo desde la ficha del alumno.
  const canMovePractice = isPractice && b.status === "confirmed" && hasPermission(claims, "course.manage");
  // Quiénes van (dos si el dúo practica junto) y lo que les queda sin agendar: el tope para
  // alargarla. Si no se puede leer, se mueve pero no se alarga.
  const practiceSeats: { name: string; email: string | null; left: number }[] = isPractice
    ? await courseRepository()
        .practiceSeats(b.id)
        .catch(() => [])
    : [];
  if (isPractice && practiceSeats.length === 0) {
    practiceSeats.push({ name: b.customerName ?? "Sin nombre", email: b.customerEmail, left: 0 });
  }
  const practiceTogether = practiceSeats.length > 1;
  const canMoveTrial =
    isTrialSession(b.kind) && (b.status === "held" || b.status === "confirmed") && hasPermission(claims, "reservations.reschedule");
  // Cancelar con un reembolso pendiente en vuelo cruzaría dos flujos de plata a la
  // vez: bloqueado acá y en RefundService.cancelBooking (H1) hasta que "Reintentar" lo
  // resuelva; un cobro pendiente sí se puede cancelar — "Anular cobro" ya lo cierra primero.
  const canCancel = !isPractice && b.status !== "cancelled" && pending?.status !== "pending_refund";


  const waDigits = (b.customerPhone ?? "").replace(/\D/g, "");

  // Enriquecimiento del render que depende del pedido (no vive en cada evento):
  // el origen de "Reserva creada" y el método de "Pago confirmado". El horario
  // original es el del primer reagendamiento aplicado (si lo hubo).
  const firstApplied = b.reschedules.find((m) => m.status === "applied" || m.status === "pending_refund");
  const originalStart = firstApplied ? firstApplied.oldStartsAt : b.startsAt;
  const origin = !b.orderId ? "cortesía (admin)" : b.mpPreferenceId ? "vía checkout web" : "manual (admin)";
  // Pago por MP: el detalle del snapshot ("Visa crédito …"); si no, el método guardado.
  const isMpPayment = b.paymentMethod === "mercadopago";
  // Id real de MP: solo un pago de MP tiene operación que mostrar (un pago manual deja
  // mp_payment_id en null desde 20261007130000).
  const mpOperationId = isMpPayment ? b.mpPaymentId : null;
  const snapshotMethod = isMpPayment && b.paymentSnapshot ? mpMethodLabel(b.paymentSnapshot) : "—";
  const payMethod =
    snapshotMethod !== "—" ? snapshotMethod : (paymentMethodLabel(b.paymentMethod) ?? "Mercado Pago");

  // Timeline: fuente ÚNICA y ya ordenada (booking_events, newest-first con `seq`).
  const events = await adminRepository().getBookingTimeline(b.id);
  const timeline = events.map((e) => {
    const { label, detail } = timelineEntry(e, { origin, originalStart, payMethod });
    return { label, detail, at: e.occurredAt, tag: e.category };
  });

  return (
    <>
      <nav className="flex items-center gap-2 label-sm text-bone-quiet">
        <Link href="/admin/reservas" className="transition-colors hover:text-gold">
          Reservas
        </Link>
        <Icon name="chevron" size={12} className="text-bone-quiet/50" />
        <span className="text-bone-dim">{fmtDate(b.startsAt)}</span>
      </nav>

      <header className="mt-4 flex flex-wrap items-center justify-between gap-4 border-b hairline pb-6">
        <div>
          <h1 className="font-display text-3xl text-bone sm:text-4xl">
            {fmtDateTime(b.startsAt)}
          </h1>
          <p className="mt-2 flex items-center gap-2">
            <StatusPill status={b.status} />
            {isBlock && !isCourseSession(b.kind) && <span className="inline-flex items-center gap-1.5 label-sm text-bone-quiet"><Icon name="block" size={13} /> Bloqueo</span>}
            {isCourseSession(b.kind) && (
              <span className="label-sm text-gold">
                Curso · {b.courseSession ? `Sesión ${b.courseSession.n} · ${b.courseSession.title}` : "sesión guiada"}
                {b.customerName ? ` · ${b.customerName}` : ""}
              </span>
            )}
            {isCourtesy && <span className="label-sm text-gold">Cortesía</span>}
            {isTrialSession(b.kind) && <span className="label-sm text-gold">Prueba del Curso DJ · sin PIN (guiada)</span>}
            {isPractice && <span className="label-sm text-gold">Práctica · curso DJ{practiceTogether ? " · juntos" : ""}</span>}
          </p>
        </div>
      </header>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_20rem]">
        {/* Columna principal */}
        <div className="flex flex-col gap-6">
          {b.lines.length > 0 && (
            <Card title="Detalle del pedido">
              <table className="w-full text-sm">
                <tbody>
                  {b.lines.map((l, i) => (
                    <tr key={i} className="border-b hairline last:border-0">
                      <td className="py-2.5 text-bone-dim">{l.description}</td>
                      <td className="py-2.5 text-right font-mono text-bone">{formatCLP(l.subtotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {!isBlock && (
            <div className="grid gap-6 sm:grid-cols-2">
              <AccessCodeCard
                reservationId={b.id}
                status={b.status}
                endsAt={b.endsAt}
                customerEmail={b.customerEmail}
                accessCode={b.accessCode}
                accessLoadedAt={b.accessLoadedAt}
                accessSentAt={b.accessSentAt}
                accessRemovedAt={b.accessRemovedAt}
              />

              <TaxDocsCard steps={taxSteps} action={recordTaxDocFolioAction} backPath={`/admin/reservas/${b.id}`} canRecord={canRecordFolio} />
            </div>
          )}
        </div>

        {/* Sidebar derecha */}
        <aside className="flex flex-col gap-6">
          {b.notes && (
            <Card title="Notas">
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-bone-dim">{b.notes}</p>
            </Card>
          )}

          {!isBlock && (
            <Card
              title="Cliente"
              action={
                b.customerId && canManageCustomers ? (
                  <Link
                    href={`/admin/clientes/${b.customerId}`}
                    target="_blank"
                    rel="noopener"
                    className="label-sm text-bone-quiet underline hover:text-gold"
                  >
                    Ver ficha ↗
                  </Link>
                ) : undefined
              }
            >
              <p className="text-bone">{b.customerName ?? "Sin nombre"}</p>
              <p className="mt-0.5 text-sm text-bone-dim">{b.customerEmail ?? "Sin email"}</p>
              {!b.customerId && (
                <p className="mt-0.5 label-sm text-bone-quiet">Sin ficha en el directorio.</p>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                {b.customerPhone && (
                  <a
                    href={`https://wa.me/${waDigits}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 border hairline px-4 py-2 label-sm text-bone transition-colors hover:border-gold hover:text-gold"
                  >
                    <Icon name="whatsapp" size={15} /> WhatsApp
                  </a>
                )}
                {canReassign && (
                  <CambiarClienteDialog
                    reservationId={b.id}
                    currentLabel={b.customerName ?? b.customerEmail ?? "sin cliente"}
                    currentCustomerId={b.customerId}
                    isPaid={isPaid}
                    usedPoints={b.pointsRedeemedClp > 0}
                  />
                )}
              </div>
            </Card>
          )}

          <Card title="Pago">
            <p className="font-display text-3xl text-bone">{b.amount ? formatCLP(b.amount) : "—"}</p>
            {b.orderStatus && (
              <div className="mt-3 flex items-center justify-between">
                <span className="label-sm text-bone-quiet">Pedido</span>
                <StatusPill status={b.orderStatus} />
              </div>
            )}
          </Card>

          {/* Solo para holds vivos: expired/cancelled ya no tienen cupo que cobrar
              (ver BookingsTable "overdue", que excluye ambos por el mismo motivo). */}
          {b.orderId && b.orderStatus === "pending_payment" && b.status === "held" && (
            <Card title="Cobro">
              <p className="text-sm leading-relaxed text-bone-dim">
                Reserva pendiente de pago. Márcala pagada (efectivo/transferencia) o comparte un link de Mercado Pago.
              </p>
              <div className="mt-4">
                <CobroPendiente reservationId={b.id} amount={b.amount ?? 0} customerPhone={b.customerPhone} />
              </div>
            </Card>
          )}

          {b.orderId && (b.paymentMethod || b.paymentSnapshot) && (() => {
            // Pago manual (offline): efectivo/transferencia/puntos, sin operación real en
            // MP — el link "Ver actividad" y la referencia interna del pedido no aplican.
            const isOfflinePayment = !isMpPayment;
            const isPointsPayment = b.paymentMethod === "puntos";
            // Una orden 100% puntos no tiene reembolso en pesos: refund_points_order marca
            // refunded_at pero nunca refunded_amount_clp (no hay boleta/NC de por medio), así
            // que la fila "Reembolsado" mostraría siempre $0. El timeline (points_restored) ya
            // deja constancia de los puntos repuestos — acá se oculta en vez de mostrar $0.
            const isPointsOrder = (b.amount ?? 0) === 0 && b.pointsRedeemedClp > 0;
            return (
              <Card title={isOfflinePayment ? "Pago manual" : "Mercado Pago"}>
                {isPointsPayment ? (
                  <p className="text-sm text-bone">Pagado 100 % con Beatcoins</p>
                ) : isOfflinePayment ? (
                  <div className="flex flex-col gap-2.5">
                    <MpRow label="Método" value={paymentMethodLabel(b.paymentMethod) ?? "—"} />
                    {b.pointsRedeemedClp > 0 && (
                      <MpRow label="Beatcoins" value={`−${formatCLP(b.pointsRedeemedClp)}`} />
                    )}
                  </div>
                ) : (
                  b.paymentSnapshot && (
                    <div className="flex flex-col gap-2.5">
                      <MpRow label="Método" value={mpMethodLabel(b.paymentSnapshot)} />
                      {b.paymentSnapshot.fee_amount != null && (
                        <MpRow label="Comisión MP" value={`−${formatCLP(b.paymentSnapshot.fee_amount)}`} />
                      )}
                      {b.paymentSnapshot.net_received_amount != null && (
                        <MpRow label="Neto recibido" value={formatCLP(b.paymentSnapshot.net_received_amount)} />
                      )}
                    </div>
                  )
                )}

                {b.refundedAt && !isPointsOrder && (
                  <div className="mt-3 border-t hairline pt-3">
                    <MpRow
                      label="Reembolsado"
                      value={`${formatCLP(b.refundedAmount && b.refundedAmount > 0 ? b.refundedAmount : (b.amount ?? 0))} · ${fmtDateTime(b.refundedAt)}`}
                    />
                  </div>
                )}

                <div className="mt-4 flex flex-col gap-2 border-t hairline pt-4">
                  {mpOperationId && <MpIdRow label="Operación #" value={mpOperationId} />}
                  {b.mpRefundId && <MpIdRow label="Reembolso #" value={b.mpRefundId} />}
                  {b.mpPreferenceId && <MpIdRow label="Preferencia" value={b.mpPreferenceId} />}
                  {b.orderId && !isOfflinePayment && <MpIdRow label="Pedido (ref)" value={b.orderId} />}
                </div>

                {mpOperationId && (
                  <a
                    href="https://www.mercadopago.cl/activities"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-4 inline-flex items-center gap-2 border hairline px-4 py-2 label-sm text-bone transition-colors hover:border-gold hover:text-gold"
                  >
                    Ver actividad en Mercado Pago <Icon name="external" size={14} />
                  </a>
                )}
              </Card>
            );
          })()}

          {isPractice && (
            <Card title="Práctica del curso">
              <p className="text-sm leading-relaxed text-bone-dim">
                {practiceTogether
                  ? `Es una práctica libre en conjunto de ${joinNames(practiceSeats.map((s) => s.name))}: lo que cambies acá es para los dos y ajusta el saldo de cada uno. `
                  : "Es una hora de práctica libre de un alumno del curso. "}
                Muévela a otro horario o cámbiale la duración
                acá (alargarla descuenta de su saldo, acortarla lo devuelve); para cancelarla y devolver la hora a su
                saldo, ve a su ficha.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-4">
                {canMovePractice && (
                  <MoverPracticaDialog
                    action={movePracticeAction}
                    loadDay={courseDayAction}
                    reservationId={b.id}
                    tz={TZ}
                    startsAt={b.startsAt}
                    endsAt={b.endsAt}
                    seats={practiceSeats}
                    accessLoaded={!!b.accessCode && !!b.accessLoadedAt && !b.accessRemovedAt}
                  />
                )}
                <Link
                  href={`/admin/curso/inscripciones/${b.practiceEnrollmentId}`}
                  className="label-sm inline-block py-2 text-gold transition-colors hover:text-bone"
                >
                  Ir a la ficha del alumno →
                </Link>
              </div>
            </Card>
          )}

          {pending && <PendingRescheduleCard reservationId={b.id} pending={pending} tz={TZ} customerPhone={b.customerPhone} />}

          {reschedProps && (
            <Card title="Reagendar">
              <p className="text-sm leading-relaxed text-bone-dim">
                {isCourtesy
                  ? "Mueve la cortesía a otro horario. Sin cobro."
                  : "Mueve la sesión a otro horario. Si el nuevo horario cuesta menos, se reembolsa la diferencia al cliente."}
              </p>
              <div className="mt-4">
                <RescheduleDialog {...reschedProps} />
              </div>
            </Card>
          )}

          {canMoveTrial && (
            <Card title="Mover prueba">
              <p className="text-sm leading-relaxed text-bone-dim">
                Cambia el día u hora de la prueba del curso. Sin cobro ni reembolso: dura 1 hora y el precio no cambia.
                Al cliente y a ti les llega el aviso.
              </p>
              <div className="mt-4">
                <MoverPruebaDialog
                  reservationId={b.id}
                  tz={TZ}
                  startsAt={b.startsAt}
                  endsAt={b.endsAt}
                  customerName={b.customerName}
                  customerEmail={b.customerEmail}
                />
              </div>
            </Card>
          )}

          {canCancel && (
            <Card title="Zona de peligro">
              {isPaid ? (
                (() => {
                  // Política de cancelación calculada en el server (force-dynamic):
                  // sugiere el reembolso; el dueño decide en el dialog. Una orden pagada
                  // 100% con puntos no tiene plata que reembolsar: la "boleta viva" son
                  // los puntos canjeados, y no hay devolución offline que registrar.
                  const isPointsOrder = (b.amount ?? 0) === 0 && b.pointsRedeemedClp > 0;
                  const liveBoleta = isPointsOrder
                    ? b.pointsRedeemedClp
                    : (b.amount ?? 0) - (b.refundedAmount ?? 0);
                  const unit: "clp" | "points" = isPointsOrder ? "points" : "clp";
                  const tier = refundPolicy(b.startsAt);
                  return (
                    <>
                      <p className="text-sm leading-relaxed text-bone-dim">
                        Cancelar libera el horario. La política sugiere el reembolso según la
                        anticipación (<strong className="text-bone">≥24 h: total · 12–24 h: 50% · &lt;12 h: sin
                        reembolso</strong>) y tú decides el monto final.
                      </p>
                      <div className="mt-4">
                        <CancelBookingDialog
                          reservationId={b.id}
                          liveBoleta={liveBoleta}
                          unit={unit}
                          policy={{
                            label: tier.label,
                            hoursUntil: tier.hoursUntil,
                            suggested: suggestedRefund(tier, liveBoleta),
                          }}
                          isOffline={!isPointsOrder && !isMpPayment}
                        />
                      </div>
                    </>
                  );
                })()
              ) : (
                <>
                  <p className="text-sm leading-relaxed text-bone-dim">Cancelar libera el horario.</p>
                  <div className="mt-4">
                    <ConfirmForm
                      action={cancelBookingAction}
                      hidden={{ reservationId: b.id, mode: "none" }}
                      trigger={{ label: isBlock ? "Cancelar bloqueo" : "Cancelar reserva", variant: "danger", size: "sm" }}
                      title={isBlock ? "Cancelar bloqueo" : "Cancelar reserva"}
                      message="Se liberará el horario. Esta acción no se puede deshacer."
                      cta={isBlock ? "Cancelar bloqueo" : "Cancelar reserva"}
                      success="Reserva cancelada."
                    />
                  </div>
                </>
              )}
            </Card>
          )}
        </aside>
      </div>

      {/* Timeline de actividad: ancho completo, al final de la página. */}
      {!isBlock && (
        <div className="mt-6">
          <Card
            title="Actividad"
            action={
              <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1">
                {TAG_ORDER.filter((t) => timeline.some((e) => e.tag === t)).map((t) => (
                  <span key={t} className={`inline-flex items-center gap-1.5 whitespace-nowrap label-sm ${TAG_TONE[t].text}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${TAG_TONE[t].dot}`} />
                    {TAG_LABEL[t] ?? t}
                  </span>
                ))}
              </div>
            }
          >
            <ol className="flex flex-col gap-4">
              {timeline.map((a, i) => (
                <li key={i} className="flex gap-3">
                  <span className={`mt-1 size-2 shrink-0 rounded-full ${TAG_TONE[a.tag].dot}`} />
                  <div className="-mt-0.5 flex-1">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm text-bone">{a.label}</p>
                      <span className={`shrink-0 whitespace-nowrap border hairline px-2 py-0.5 label-sm ${TAG_TONE[a.tag].text}`}>
                        {a.tag}
                      </span>
                    </div>
                    {a.detail && <p className="mt-0.5 text-xs leading-relaxed text-bone-dim">{a.detail}</p>}
                    <p className="label-sm mt-0.5 text-bone-quiet">{a.at ? fmtDateTimeSec(a.at) : "—"}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      )}
    </>
  );
}

/** Props del picker de reagendamiento (sala default + catálogo), calculados en el server. */
async function rescheduleDialogProps(b: AdminBookingDetail, isCourtesy: boolean) {
  const resource = await adminRepository().defaultResource();
  if (!resource) return null;
  const today = todayInTz(resource.timezone);
  const catalog = isCourtesy ? null : await pricingService().getCatalog(resource.id);
  return {
    reservationId: b.id,
    oldLive: (b.amount ?? 0) - (b.refundedAmount ?? 0),
    resourceId: resource.id,
    tz: resource.timezone,
    today,
    maxDate: DateTime.fromISO(today).plus({ days: 180 }).toFormat("yyyy-MM-dd"),
    initialMonth: today.slice(0, 7),
    // Arranca el picker en la duración real de la reserva (en medias horas), no siempre en 1h:
    // redondear a la hora convertía una de 1,5 h en 2 h y cobraba la diferencia.
    initialDuration: Math.max(
      1,
      Math.round(DateTime.fromISO(b.endsAt).diff(DateTime.fromISO(b.startsAt), "hours").hours * 2) / 2,
    ),
    // Horario ACTUAL en minutos locales: el picker lo dibuja como "tu reserva actual" (sigue
    // elegible, para mover dentro/alrededor de sí misma) y bloquea confirmar el mismo horario.
    current: (() => {
      const s = DateTime.fromISO(b.startsAt).setZone(resource.timezone);
      const e = DateTime.fromISO(b.endsAt).setZone(resource.timezone);
      return { date: s.toFormat("yyyy-MM-dd"), start: s.hour * 60 + s.minute, end: e.hour * 60 + e.minute };
    })(),
    addonKeys: b.addonKeys,
    concessionClp: b.concessionClp,
    concessionLabel: b.concessionLabel,
    isOffline: b.paymentMethod !== "mercadopago",
    isCourtesy,
    customerPhone: b.customerPhone,
    volumeDiscounts: catalog?.volumeDiscounts ?? [],
  };
}

function MpRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="label-sm text-bone-quiet">{label}</span>
      <span className="text-sm text-bone">{value}</span>
    </div>
  );
}

function MpIdRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="label-sm text-bone-quiet">{label}</span>
      <span className="flex items-center gap-2 font-mono text-xs text-bone-dim">
        <span className="max-w-44 truncate">{value}</span>
        <CopyButton value={value} />
      </span>
    </div>
  );
}

const MP_BRAND: Record<string, string> = {
  master: "Mastercard",
  visa: "Visa",
  amex: "American Express",
};
const MP_PTYPE: Record<string, string> = {
  credit_card: "crédito",
  debit_card: "débito",
  account_money: "dinero en cuenta",
  ticket: "efectivo",
  bank_transfer: "transferencia",
};

function mpMethodLabel(s: PaymentSnapshot): string {
  const parts: string[] = [];
  if (s.payment_method_id) parts.push(MP_BRAND[s.payment_method_id] ?? s.payment_method_id);
  if (s.payment_type_id) parts.push(MP_PTYPE[s.payment_type_id] ?? s.payment_type_id);
  if (s.card_last4) parts.push(`••${s.card_last4}`);
  if (s.installments && s.installments > 1) parts.push(`· ${s.installments} cuotas`);
  return parts.join(" ") || "—";
}
