/**
 * Práctica libre en dúo: juntos o cada uno por su lado. Las clases guiadas son siempre en
 * conjunto; la práctica no. Practicar juntos es UNA reserva que descuenta las horas del saldo
 * de cada uno, así que el tope lo pone quien tenga menos.
 */
import { PRACTICE_MIN_HOURS } from "./practice";

export interface PracticeSeat {
  enrollmentId: string;
  name: string;
  /** Horas que le quedan sin agendar. */
  left: number;
}

/** Valor de "Juntos" en el selector; los demás valores son el id de la inscripción. */
export const TOGETHER = "juntos";

export interface PracticeAudience {
  value: string;
  label: string;
  seats: PracticeSeat[];
  /** Horas disponibles para esta combinación: el menor saldo. */
  max: number;
  /** Con menos del mínimo no se puede agendar. */
  disabled: boolean;
}

/** "Ana y Benja": los nombres del programa en una línea. */
export const joinNames = (names: string[]): string => names.join(" y ");

/** Primer nombre de cada uno; el nombre completo si se repite (dos Carlos). */
export function shortNames(names: string[]): string[] {
  const first = names.map((n) => n.trim().split(/\s+/)[0] || n);
  const unique = new Set(first.map((n) => n.toLocaleLowerCase("es"))).size === first.length;
  return unique ? first : names;
}

/** Para quién se puede agendar: "Juntos" primero (es lo publicado en los términos). */
export function practiceAudiences(seats: PracticeSeat[]): PracticeAudience[] {
  const of = (value: string, label: string, who: PracticeSeat[]): PracticeAudience => {
    const max = Math.min(...who.map((s) => s.left));
    return { value, label, seats: who, max, disabled: max < PRACTICE_MIN_HOURS };
  };
  if (seats.length === 0) return [];
  if (seats.length === 1) return [of(seats[0].enrollmentId, seats[0].name, seats)];
  const short = shortNames(seats.map((s) => s.name));
  return [of(TOGETHER, "Juntos", seats), ...seats.map((s, i) => of(s.enrollmentId, `Solo ${short[i]}`, [s]))];
}

/** Las inscripciones que elige `value`, o null si no corresponde a este programa. */
export function audienceEnrollments(value: string, enrollmentIds: string[]): string[] | null {
  if (value === TOGETHER) return enrollmentIds.length > 1 ? enrollmentIds : null;
  return enrollmentIds.includes(value) ? [value] : null;
}

/**
 * Las prácticas de cada alumno en una sola lista: una conjunta aparece en el saldo de los dos
 * pero es UNA reserva. Por fecha; `who` son los índices de quienes van.
 */
export function mergePractices<T extends { reservationId: string; startsAt: string | null }>(
  bySeat: T[][],
): (T & { who: number[] })[] {
  const byReservation = new Map<string, T & { who: number[] }>();
  bySeat.forEach((rows, seat) => {
    for (const r of rows) {
      const seen = byReservation.get(r.reservationId);
      if (seen) seen.who.push(seat);
      else byReservation.set(r.reservationId, { ...r, who: [seat] });
    }
  });
  return [...byReservation.values()].sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""));
}
