import Link from "next/link";
import { hhmm } from "@/components/booking/format";
import { StatusPill } from "@/components/admin/ui/StatusPill";
import { overlaps } from "@/src/domain/scheduling/availability";
import type { OccupancyEntry } from "../types";

/**
 * "Cinta del día": el día en medias horas (beat grid), rotulado por hora — reservas llenas,
 * bloqueos atenuados y la selección en curso en oro. Es visualización (aria-hidden);
 * la lista accesible con nombres va debajo y es la misma data.
 */
import { isMaintenanceBlock } from "@/src/domain/scheduling/reservation-kind";

/** Media hora: los inicios y las duraciones del admin van de a 30 min. */
const CELL = 30;

export function DayStrip({
  open,
  close,
  occupancy,
  selection,
  current = null,
}: {
  open: number;
  close: number;
  occupancy: OccupancyEntry[];
  selection: { start: number; end: number } | null;
  /** Reagendar: el horario ACTUAL de la reserva que se mueve — se dibuja aparte, no cuenta como ocupado. */
  current?: { start: number; end: number } | null;
}) {
  const cells: number[] = [];
  for (let m = open; m + CELL <= close; m += CELL) cells.push(m);

  const cellCls = (m: number): string => {
    const cell = { start: m, end: m + CELL };
    if (selection && overlaps(cell, selection)) return "bg-gold/15 border-l-2 border-gold";
    if (current && overlaps(cell, current)) return "bg-gold/5 border-l-2 border-dashed border-gold/60";
    const hit = occupancy.find((o) => overlaps(cell, o));
    // Solo la mantención va apagada: una sesión del curso es sala trabajando, como una reserva.
    if (hit && isMaintenanceBlock(hit.kind)) return "bg-ink-soft border-l-2 border-bone-mute/40 opacity-70";
    if (hit) return "bg-bone-dim/15 border-l-2 border-bone-dim";
    return "bg-ink";
  };

  const cols = { gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` };
  const sorted = [...occupancy].sort((a, b) => a.start - b.start);

  return (
    <div>
      {cells.length > 0 && (
        <div aria-hidden>
          <div className="grid gap-px border hairline bg-ink-line" style={cols}>
            {cells.map((m) => (
              <div key={m} className={`h-9 transition-colors ${cellCls(m)}`} />
            ))}
          </div>
          <div className="mt-1 grid gap-px" style={cols}>
            {cells.filter((m) => (m - open) % 60 === 0).map((m) => (
              <span key={m} className="label-sm col-span-2 text-center text-bone-quiet">
                {String(Math.floor(m / 60)).padStart(2, "0")}
              </span>
            ))}
          </div>
        </div>
      )}

      {sorted.length === 0 && !current ? (
        <p className="label-sm mt-4 text-bone-quiet">Día libre. Sin reservas.</p>
      ) : (
        <ul className="mt-3">
          {current && (
            <li className="flex items-center justify-between gap-3 border-b hairline px-1 py-3">
              <span className="flex min-w-0 items-baseline gap-3">
                <span className="shrink-0 font-mono text-xs text-bone">
                  {hhmm(current.start)}–{hhmm(current.end)}
                </span>
                <span className="truncate text-xs text-bone-dim">Tu reserva actual — se mueve</span>
              </span>
              <span className="label-sm shrink-0 text-gold">Actual</span>
            </li>
          )}
          {sorted.map((o) => (
            <li key={o.id} className="border-b hairline last:border-0">
              <Link
                href={`/admin/reservas/${o.id}`}
                className="flex items-center justify-between gap-3 px-1 py-3 transition-colors hover:bg-ink-soft"
              >
                <span className="flex min-w-0 items-baseline gap-3">
                  <span className="shrink-0 font-mono text-xs text-bone">
                    {hhmm(o.start)}–{hhmm(o.end)}
                  </span>
                  <span className="truncate text-xs text-bone-dim">
                    {o.kind === "curso" ? "Curso" : o.kind === "block" ? "Bloqueo" : (o.name ?? "Sin nombre")}
                  </span>
                </span>
                <StatusPill status={o.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
