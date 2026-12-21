/**
 * Motor de precios — puro y determinista. Reemplaza al `quote()` legacy, pero
 * las tarifas/volumen/add-ons son DATOS inyectados (RatePlan), no constantes.
 * Server-authoritative: este resultado es la verdad del monto a cobrar.
 */
import { netFromGrossInclusive, roundTo, taxFromGrossInclusive } from "@/src/domain/money/money";
import { err, ok, type Result } from "@/src/domain/shared/result";
import type { AddonLine, Quote, QuoteInput, RatePlan, RateTier, TierLine } from "./types";

const HOUR = 60;
/** Bloque mínimo de cobro: media hora (el admin vende 1,5 h; la web, solo horas enteras). */
const BLOCKS_PER_HOUR = 2;

/** Franja aplicable a (día, minuto); desempata por prioridad y monto. */
export function rateForSlot(plan: Pick<RatePlan, "tiers">, weekday: number, minute: number): RateTier | null {
  const matches = plan.tiers.filter(
    (t) => t.weekdays.includes(weekday) && minute >= t.startMinute && minute < t.endMinute,
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.priority - a.priority || b.amount - a.amount);
  return matches[0];
}

/** Descuento por volumen según horas totales (mayor umbral aplicable). */
export function volumePctFor(plan: RatePlan, hours: number): number {
  return plan.volumeDiscounts
    .filter((v) => hours >= v.minHours)
    .reduce((max, v) => Math.max(max, v.pct), 0);
}

export function quote(plan: RatePlan, input: QuoteInput): Result<Quote, string> {
  const { weekday, startMinute, durationHours } = input;
  const blocks = durationHours * BLOCKS_PER_HOUR;
  if (!Number.isInteger(blocks) || durationHours < plan.minHours) {
    return err(`duración inválida (mínimo ${plan.minHours}h, bloques de media hora)`);
  }

  // Suma por franja, de a media hora: cada una vale la mitad de la tarifa de SU franja.
  const byTier = new Map<string, TierLine>();
  for (let i = 0; i < blocks; i++) {
    const minute = startMinute + (i * HOUR) / BLOCKS_PER_HOUR;
    const tier = rateForSlot(plan, weekday, minute);
    if (!tier) return err(`sin tarifa para el minuto ${minute} (día ${weekday})`);
    const line = byTier.get(tier.key) ?? { key: tier.key, hours: 0, rate: tier.amount, subtotal: 0 };
    line.hours += 1 / BLOCKS_PER_HOUR;
    line.subtotal += tier.amount / BLOCKS_PER_HOUR;
    byTier.set(tier.key, line);
  }
  // Media hora de una tarifa impar deja 0,5 pesos: cada línea se redondea a CLP entero.
  const tierLines = [...byTier.values()].map((l) => ({ ...l, subtotal: Math.round(l.subtotal) }));
  const roomSubtotal = tierLines.reduce((s, l) => s + l.subtotal, 0);

  // Add-ons (no entran al descuento por volumen). 'per_hour' escala con la duración
  // (p. ej. la sesión 1:1 guiada: tarifa/hora × horas); el resto es monto fijo.
  const addonLines: AddonLine[] = [];
  for (const key of input.addonKeys ?? []) {
    const a = plan.addons.find((x) => x.key === key);
    if (!a) return err(`add-on desconocido: ${key}`);
    const amount = a.kind === "per_hour" ? Math.round(a.amount * durationHours) : a.amount;
    addonLines.push({ key: a.key, name: a.name, amount });
  }
  const addonsTotal = addonLines.reduce((s, a) => s + a.amount, 0);

  const volumePct = volumePctFor(plan, durationHours);
  const discountExact = roomSubtotal * volumePct; // exacto; el total se redondea al final
  const total = roundTo(roomSubtotal - discountExact + addonsTotal, plan.roundingIncrement);
  const net = netFromGrossInclusive(total, plan.taxPct);
  const tax = taxFromGrossInclusive(total, plan.taxPct);

  return ok({
    tierLines,
    addonLines,
    roomSubtotal,
    volumePct,
    discount: Math.round(discountExact),
    addonsTotal,
    total,
    net,
    tax,
    endMinute: startMinute + durationHours * HOUR,
  });
}
