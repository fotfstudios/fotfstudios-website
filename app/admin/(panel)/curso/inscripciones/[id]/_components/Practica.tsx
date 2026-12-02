import { fmtDateTime } from "@/components/admin/format";
import { Card } from "@/components/admin/ui/Card";
import { ConfirmForm } from "@/components/admin/ui/ConfirmForm";
import { MeterCell } from "@/components/admin/ui/MeterCell";
import { MoverPracticaDialog } from "@/components/admin/MoverPracticaDialog";
import { practiceHoursLabel } from "@/src/domain/course/practice";
import { courseDayAction, movePracticeAction, releasePracticeAction } from "../../../actions";
import { AgendarPracticaDialog } from "./AgendarPracticaDialog";
import { AjustarPracticaDialog } from "./AjustarPracticaDialog";

/**
 * Las horas de práctica libre, como saldo. No se pre-bloquean: se materializan
 * como reserva recién al agendarlas, y ahí recién ocupan la cabina.
 */
export function Practica({
  enrollmentId,
  total,
  redeemed,
  redemptions,
  tz,
  studentName,
  studentEmail,
  reasons,
  canGrant,
}: {
  enrollmentId: string;
  total: number;
  redeemed: number;
  redemptions: {
    id: string;
    reservationId: string;
    hours: number;
    startsAt: string | null;
    endsAt: string | null;
    releasedAt: string | null;
    accessLoaded: boolean;
  }[];
  tz: string;
  studentName: string | null;
  studentEmail: string | null;
  reasons: { id: string; label: string }[];
  canGrant: boolean;
}) {
  const libres = Math.max(0, total - redeemed);
  const vivas = redemptions.filter((r) => !r.releasedAt);

  return (
    <Card title="Práctica libre">
      <MeterCell
        pct={total > 0 ? (redeemed / total) * 100 : 0}
        label={`${libres.toLocaleString("es-CL")} de ${practiceHoursLabel(total)} disponibles`}
      />

      {vivas.length > 0 && (
        <ul className="mt-5 flex flex-col border-t hairline pt-4">
          {vivas.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 border-t hairline py-3 first:border-0 first:pt-0">
              <span className="font-mono text-sm text-bone-dim">
                {r.startsAt ? fmtDateTime(r.startsAt) : "—"}
                <span className="ml-2 text-bone-quiet">
                  {practiceHoursLabel(r.hours)}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {/* También una pasada (no vino): se mueve a un horario futuro sin tocar el saldo. */}
                {r.startsAt && r.endsAt && (
                  <MoverPracticaDialog
                    action={movePracticeAction}
                    loadDay={courseDayAction}
                    reservationId={r.reservationId}
                    tz={tz}
                    startsAt={r.startsAt}
                    endsAt={r.endsAt}
                    studentName={studentName}
                    studentEmail={studentEmail}
                    accessLoaded={r.accessLoaded}
                    libres={libres}
                  />
                )}
                <ConfirmForm
                  action={releasePracticeAction}
                  hidden={{ enrollmentId, reservationId: r.reservationId }}
                  trigger={{ label: "Cancelar", variant: "ghost", size: "sm" }}
                  title="Cancelar la práctica"
                  message="El horario vuelve a estar disponible y la hora regresa al saldo del alumno."
                  cta="Cancelar práctica"
                  success="Práctica cancelada."
                />
              </span>
            </li>
          ))}
        </ul>
      )}

      {libres >= 1 ? (
        <div className="mt-5 border-t hairline pt-5">
          <AgendarPracticaDialog enrollmentId={enrollmentId} libres={libres} tz={tz} />
        </div>
      ) : (
        <p className="mt-5 border-t hairline pt-4 label-sm text-bone-quiet">
          {total === 0
            ? "Esta inscripción no incluye horas de práctica."
            : libres > 0
              ? "Le queda media hora: no alcanza para una práctica (mínimo 1 hora). Puede sumarla alargando una agendada."
              : "Ya usó todas sus horas."}
        </p>
      )}

      {canGrant && (
        <div className="mt-5 border-t hairline pt-5">
          <AjustarPracticaDialog enrollmentId={enrollmentId} reasons={reasons} />
        </div>
      )}
    </Card>
  );
}
