import { trialCreditState } from "@/src/domain/course/credit";
import type { GiftMeta } from "@/src/domain/course/gift";

/** Por qué un código de regalo no se puede canjear (tipado para que la UI distinga). */
export type GiftRedeemRejection = "no_encontrado" | "usado" | "vencido" | "anulado";

export type GiftRedeemDecision =
  | { ok: true; creditId: string; applicableAmount: number; gift: GiftMeta }
  | { ok: false; reason: GiftRedeemRejection; error: string };

export const GIFT_REJECTION_MESSAGE: Record<GiftRedeemRejection, string> = {
  no_encontrado: "No encontramos ese código de regalo.",
  usado: "Ese regalo ya se canjeó.",
  vencido: "Ese regalo venció.",
  anulado: "Ese regalo fue anulado.",
};

type GiftCredit = {
  id: string;
  amountClp: number;
  expiresAt: string;
  consumedOrderId: string | null;
  voidedAt: string | null;
  gift: GiftMeta;
};

/**
 * Decide si un regalo (leído sin filtrar por estado) se puede canjear. Solo el
 * estado "vigente" de trialCreditState pasa; el resto se rechaza con motivo.
 */
export function decideGiftRedeem(credit: GiftCredit | null, now: Date = new Date()): GiftRedeemDecision {
  const reject = (reason: GiftRedeemRejection): GiftRedeemDecision => ({
    ok: false,
    reason,
    error: GIFT_REJECTION_MESSAGE[reason],
  });
  if (!credit) return reject("no_encontrado");
  const state = trialCreditState(credit, now);
  if (state !== "vigente") return reject(state);
  return { ok: true, creditId: credit.id, applicableAmount: credit.amountClp, gift: credit.gift };
}
