/**
 * Inicios de la grilla del admin (Nueva reserva y Reagendar) — puro, en minutos del día.
 * A diferencia del público (`validStarts`, solo horas en punto y libres), acá se listan
 * TODOS los inicios cada media hora con su estado: la hora se coordina con el cliente y
 * puede no calzar en punto (p. ej. 15:30–17:00).
 */
import { occupancyTag } from "@/components/admin/occupancy-tag";
import { overlaps, type Interval } from "@/src/domain/scheduling/availability";

export const ADMIN_START_STEP = 30;
/** Toda reserva dura al menos 1 h: ningún inicio a menos de eso del cierre. */
const MIN_DURATION = 60;

/** Estado visible de un inicio posible. */
export interface SlotView {
  minute: number;
  tag: "ocupado" | "bloqueo" | "curso" | "no alcanza" | "pasado" | null;
  disabled: boolean;
  /** Seleccionable solo como cortesía (pasado / fuera de horario) — se pinta en sirena. */
  warn: boolean;
}

export interface AdminSlotsInput {
  /** Primer inicio posible y fin de la ventana (la sesión debe terminar a más tardar ahí). */
  from: number;
  to: number;
  durationHours: number;
  occupancy: (Interval & { kind: string })[];
  /** Los inicios hasta este minuto (incluido) ya pasaron: -1 = ninguno, 1440 = todos. */
  pastUntil: number;
  /** Una cortesía nueva puede registrarse en el pasado; el resto no. */
  allowPast?: boolean;
  /** Marca los libres como advertencia (fuera de horario). */
  warn?: boolean;
  /** Tramo a omitir por estar ya listado (el horario normal, al armar "fuera de horario"). */
  skip?: Interval;
}

export function adminSlots(i: AdminSlotsInput): SlotView[] {
  const out: SlotView[] = [];
  for (let m = i.from; m + MIN_DURATION <= i.to; m += ADMIN_START_STEP) {
    if (i.skip && m >= i.skip.start && m < i.skip.end) continue;
    out.push(slotAt(m, i));
  }
  return out;
}

function slotAt(minute: number, i: AdminSlotsInput): SlotView {
  // "Ocupado" = la sala está tomada justo a esa hora. Si está libre pero la sesión choca
  // más adelante (o pasa el cierre), "no alcanza".
  const now = { start: minute, end: minute + ADMIN_START_STEP };
  const hits = i.occupancy.filter((o) => overlaps(now, o));
  if (hits.length > 0) return { minute, tag: occupancyTag(hits), disabled: true, warn: false };

  const full = { start: minute, end: minute + i.durationHours * 60 };
  if (full.end > i.to || i.occupancy.some((o) => overlaps(full, o))) {
    return { minute, tag: "no alcanza", disabled: true, warn: false };
  }
  if (minute <= i.pastUntil) {
    const allowPast = i.allowPast ?? false;
    return { minute, tag: "pasado", disabled: !allowPast, warn: allowPast };
  }
  return { minute, tag: null, disabled: false, warn: i.warn ?? false };
}
