"use client";

import type { ActionDataResult, ActionResult } from "@/components/admin/ui/action";
import type { DayConsoleData } from "@/components/admin/day-occupancy";
import { practiceDurations, practiceHoursLabel } from "@/src/domain/course/practice";
import { joinNames, shortNames } from "@/src/domain/course/practice-duo";
import { MoveSlotDialog } from "./MoveSlotDialog";

/**
 * Mover una hora de práctica libre del curso: día, hora y duración (medias horas, mínimo 1 h).
 * Alargarla descuenta la diferencia del saldo y acortarla la devuelve; hasta la duración
 * actual + lo que le queda. Una práctica en conjunto se mueve para los dos: el tope lo pone
 * quien tenga menos saldo.
 * Vive acá (y no en un segmento) porque la usan la ficha del alumno y la de la reserva; las
 * server actions llegan por props desde cada página.
 */
export function MoverPracticaDialog({
  action,
  loadDay,
  reservationId,
  tz,
  startsAt,
  endsAt,
  seats,
  accessLoaded,
}: {
  action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;
  /** Ocupación del día; el selector descuenta la propia práctica con `ignoreId`. */
  loadDay: (date: string) => Promise<ActionDataResult<DayConsoleData>>;
  reservationId: string;
  tz: string;
  startsAt: string;
  endsAt: string;
  /** Quiénes van (los dos del dúo si practican juntos), con lo que les queda sin agendar. */
  seats: { name: string; email: string | null; left: number }[];
  /** PIN cargado en la cerradura (y no quitado): el resumen dice si hay que tocarla. */
  accessLoaded: boolean;
}) {
  const hours = Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 1_800_000) / 2;
  const juntos = seats.length > 1;
  const libres = seats.length > 0 ? Math.min(...seats.map((s) => s.left)) : 0;
  const cortos = shortNames(seats.map((s) => s.name));
  const emails = seats.flatMap((s) => (s.email ? [s.email] : []));
  const durations = practiceDurations(hours + libres).map((h) => ({ hours: h, label: practiceHoursLabel(h) }));
  const saldo = (min: number) => {
    const delta = min / 60 - hours;
    const left = libres - delta;
    if (delta === 0) return `${practiceHoursLabel(hours)} · el saldo de horas no cambia`;
    if (juntos) {
      const quedan = seats.map((s, i) => `${cortos[i]} queda con ${practiceHoursLabel(s.left - delta)}`).join(" · ");
      return `${delta > 0 ? "Descuenta" : "Devuelve"} ${practiceHoursLabel(Math.abs(delta))} a cada uno · ${quedan}`;
    }
    return `${delta > 0 ? "Descuenta" : "Devuelve"} ${practiceHoursLabel(Math.abs(delta))} · le ${left === 1 ? "queda" : "quedan"} ${practiceHoursLabel(left)}`;
  };
  return (
    <MoveSlotDialog
      trigger="Mover"
      title="Mover la práctica libre"
      action={action}
      success={juntos ? "Práctica movida. Les avisamos a los dos." : "Práctica movida. Le avisamos al alumno."}
      hidden={{ reservationId }}
      tz={tz}
      startsAt={startsAt}
      endsAt={endsAt}
      loadDay={loadDay}
      ignoreId={reservationId}
      who={{ label: juntos ? "Juntos" : "Alumno", value: joinNames(seats.map((s) => s.name)) || "Sin nombre" }}
      durations={durations}
      rows={(min) => [
        { label: "Saldo", value: saldo(min) },
        {
          label: "PIN",
          value: accessLoaded
            ? "Sigue cargado en la cerradura: no hay que tocarla. Se vuelve a mandar antes del nuevo horario."
            : "Todavía sin cargar: cárgalo antes del nuevo horario.",
        },
        {
          label: "Avisos",
          value: emails.length > 0
            ? `Correo a ${emails.join(" y ")} con el nuevo horario, y a ti.`
            : "El alumno no tiene email: avísale tú. A ti te llega el correo.",
        },
      ]}
      pickerNote={
        juntos
        ? `Practican juntos: el cambio es para los dos. Hoy dura ${practiceHoursLabel(hours)} y pueden sumar hasta ${practiceHoursLabel(libres)}. Alargarla descuenta la diferencia del saldo de cada uno y acortarla la devuelve.`
        : `Hoy dura ${practiceHoursLabel(hours)}; le quedan ${practiceHoursLabel(libres)} sin agendar. Alargarla descuenta la diferencia del saldo y acortarla la devuelve.`}
    />
  );
}
