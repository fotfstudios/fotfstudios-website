/**
 * Crédito de la sesión de prueba contra el curso — reglas puras, sin IO.
 *
 * /terminos: "El valor de la sesión de prueba ($19.990) se descuenta del precio
 * del curso si te inscribes dentro de los 7 días siguientes a la sesión de prueba."
 *
 * Dos detalles que salen del texto y no de la intuición:
 *  · la ventana corre desde la SESIÓN, no desde el pago;
 *  · no hay borde inferior — inscribirse ANTES de la prueba también acredita.
 */
export const TRIAL_CREDIT_DAYS = 7;

export interface CourseCredit {
  id: string;
  email: string;
  amountClp: number;
  expiresAt: string;
  consumedOrderId: string | null;
}

/** Estado de un crédito para el admin (lista de pruebas). */
export type TrialCreditState = "vigente" | "usado" | "vencido" | "anulado";

export function trialCreditState(
  c: { consumedOrderId: string | null; voidedAt: string | null; expiresAt: string },
  now: Date = new Date(),
): TrialCreditState {
  if (c.consumedOrderId) return "usado";
  if (c.voidedAt) return "anulado";
  return new Date(c.expiresAt).getTime() > now.getTime() ? "vigente" : "vencido";
}

/** ¿Se puede extender? Lo vigente y lo vencido (decisión del dueño, caso a caso). */
export const canExtendCredit = (state: TrialCreditState): boolean => state === "vigente" || state === "vencido";

// Hoy igual que canExtendCredit, pero intención distinta (ofrecer inscribir); cambiar una no debe arrastrar la otra.
export const canEnrollFromTrialCredit = (state: TrialCreditState): boolean => state === "vigente" || state === "vencido";

/**
 * Horizonte máximo para fijar a mano el vencimiento de un crédito (guarda anti-dedazo).
 * El "Extender 7 días" apila una semana; fijar una fecha retiene el crédito hasta ese día
 * —para quien se inscribe más allá de la ventana—, pero sin resucitarlo en el pasado ni
 * aceptar una fecha absurda por un error de tipeo.
 */
export const MAX_CREDIT_HORIZON_DAYS = 365;

/** ¿Sirve `targetMs` como vencimiento fijado a mano? Futuro y dentro del horizonte. */
export function isValidExpiryTarget(targetMs: number, now: Date = new Date()): boolean {
  if (!Number.isFinite(targetMs)) return false;
  const delta = targetMs - now.getTime();
  return delta > 0 && delta <= MAX_CREDIT_HORIZON_DAYS * 24 * 60 * 60 * 1000;
}

/** Vencimiento del crédito a partir del inicio de la sesión de prueba. */
export function creditExpiryFrom(sessionStartsAt: string | Date): string {
  const start = typeof sessionStartsAt === "string" ? new Date(sessionStartsAt) : sessionStartsAt;
  if (Number.isNaN(start.getTime())) throw new Error("curso_credito_fecha_invalida");
  return new Date(start.getTime() + TRIAL_CREDIT_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

/** ¿Este crédito sirve para este alumno, ahora? */
export function isCreditApplicable(credit: CourseCredit, email: string, now: Date = new Date()): boolean {
  if (credit.consumedOrderId) return false;
  if (credit.email.toLowerCase() !== email.toLowerCase()) return false;
  return new Date(credit.expiresAt).getTime() > now.getTime();
}

/**
 * Cuánto se descuenta. Se acota al total: un crédito nunca puede dejar el pedido
 * en negativo (ni convertirse en un pago al alumno).
 */
export function creditDiscount(credit: CourseCredit, totalClp: number): number {
  return Math.min(credit.amountClp, totalClp);
}
