import { fmtDateTime } from "@/components/admin/format";
import { Card } from "@/components/admin/ui/Card";
import { ConfirmForm } from "@/components/admin/ui/ConfirmForm";
import { MeterCell } from "@/components/admin/ui/MeterCell";
import { MoverPracticaDialog } from "@/components/admin/MoverPracticaDialog";
import { practiceHoursLabel } from "@/src/domain/course/practice";
import { mergePractices, practiceAudiences, shortNames } from "@/src/domain/course/practice-duo";
import { courseDayAction, movePracticeAction, releasePracticeAction } from "../../../actions";
import { AgendarPracticaDialog } from "./AgendarPracticaDialog";
import { AjustarPracticaDialog } from "./AjustarPracticaDialog";

export interface PracticaAlumno {
  enrollmentId: string;
  name: string;
  email: string;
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
}

/**
 * Las horas de práctica libre, como saldo. No se pre-bloquean: se materializan
 * como reserva recién al agendarlas, y ahí recién ocupan la cabina.
 *
 * En dúo cada persona tiene SU saldo y la práctica puede ser juntos o de uno solo (a
 * diferencia de las clases guiadas): los dos saldos se ven acá y cada práctica dice de quién es.
 */
export function Practica({
  alumnos,
  tz,
  reasons,
  canGrant,
}: {
  alumnos: PracticaAlumno[];
  tz: string;
  reasons: { id: string; label: string }[];
  canGrant: boolean;
}) {
  const duo = alumnos.length > 1;
  const cortos = shortNames(alumnos.map((a) => a.name));
  const seats = alumnos.map((a) => ({
    enrollmentId: a.enrollmentId,
    name: a.name,
    email: a.email,
    left: Math.max(0, a.total - a.redeemed),
  }));
  const vivas = mergePractices(alumnos.map((a) => a.redemptions.filter((r) => !r.releasedAt)));
  const puedeAgendar = practiceAudiences(seats).some((a) => !a.disabled);

  return (
    <Card title="Práctica libre">
      <ul className="flex flex-col gap-4">
        {alumnos.map((a, i) => (
          <li key={a.enrollmentId}>
            {duo && <p className="label-sm mb-1.5 text-bone-quiet">{cortos[i]}</p>}
            <MeterCell
              pct={a.total > 0 ? (a.redeemed / a.total) * 100 : 0}
              label={`${seats[i].left.toLocaleString("es-CL")} de ${practiceHoursLabel(a.total)} disponibles`}
            />
          </li>
        ))}
      </ul>

      {vivas.length > 0 && (
        <ul className="mt-5 flex flex-col border-t hairline pt-4">
          {vivas.map((r) => {
            const van = r.who.map((i) => seats[i]);
            const juntos = van.length > 1;
            return (
              <li key={r.reservationId} className="flex flex-wrap items-center justify-between gap-3 border-t hairline py-3 first:border-0 first:pt-0">
                <span className="font-mono text-sm text-bone-dim">
                  {r.startsAt ? fmtDateTime(r.startsAt) : "—"}
                  <span className="ml-2 text-bone-quiet">
                    {practiceHoursLabel(r.hours)}
                  </span>
                  {duo && (
                    <span className={`label-sm mt-1 block ${juntos ? "text-gold" : "text-bone"}`}>
                      {juntos ? "Juntos" : cortos[r.who[0]]}
                    </span>
                  )}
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
                      seats={van}
                      accessLoaded={r.accessLoaded}
                    />
                  )}
                  <ConfirmForm
                    action={releasePracticeAction}
                    hidden={{ enrollmentId: van[0].enrollmentId, reservationId: r.reservationId }}
                    trigger={{ label: "Cancelar", variant: "ghost", size: "sm" }}
                    title={juntos ? "Cancelar la práctica de los dos" : "Cancelar la práctica"}
                    message={
                      juntos
                        ? "El horario vuelve a estar disponible y las horas regresan al saldo de cada uno. Les avisamos a los dos."
                        : "El horario vuelve a estar disponible y la hora regresa al saldo del alumno."
                    }
                    cta="Cancelar práctica"
                    success="Práctica cancelada."
                  />
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {puedeAgendar ? (
        <div className="mt-5 border-t hairline pt-5">
          <AgendarPracticaDialog seats={seats} tz={tz} />
        </div>
      ) : (
        <p className="mt-5 border-t hairline pt-4 label-sm text-bone-quiet">
          {alumnos.every((a) => a.total === 0)
            ? "Esta inscripción no incluye horas de práctica."
            : seats.some((s) => s.left > 0)
              ? "Queda media hora: no alcanza para una práctica (mínimo 1 hora). Se puede sumar alargando una agendada."
              : duo
                ? "Ya usaron todas sus horas."
                : "Ya usó todas sus horas."}
        </p>
      )}

      {canGrant && (
        <div className="mt-5 border-t hairline pt-5">
          <AjustarPracticaDialog
            alumnos={alumnos.map((a, i) => ({ enrollmentId: a.enrollmentId, label: cortos[i] }))}
            reasons={reasons}
          />
        </div>
      )}
    </Card>
  );
}
