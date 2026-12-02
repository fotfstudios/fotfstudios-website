// Regala el Curso de DJ — dominio del código de regalo: constantes y validación
// ISOMÓRFICAS (sin estado ni dependencias de runtime), seguras de importar desde
// un componente de cliente. La generación con CSPRNG vive en ./gift-code
// (importa node:crypto → solo servidor), para no arrastrar node:crypto al bundle
// del cliente que usa estas constantes (p. ej. EmitirRegaloDialog).

/** Alfabeto sin ambigüedad: sin 0/O ni 1/I, para que se pueda dictar o copiar sin errores. */
export const GIFT_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const GIFT_CODE_PREFIX = "REGALO-";
export const GIFT_CODE_GROUPS = 3;
export const GIFT_CODE_GROUP_LENGTH = 4;

/**
 * Formato `REGALO-XXXX-XXXX-XXXX` (~59 bits). El código es una credencial que
 * desbloquea el curso, por eso la entropía es alta. La unicidad real la
 * garantiza la DB, no este módulo.
 */
const group = `[${GIFT_CODE_ALPHABET}]{${GIFT_CODE_GROUP_LENGTH}}`;
export const GIFT_CODE_RE = new RegExp(
  `^REGALO(?:-${group}){${GIFT_CODE_GROUPS}}$`,
);

/** Metadata del regalo, persistida en course_credits.gift. */
export interface GiftMeta {
  buyerEmail: string;
  buyerName: string;
  recipientName: string;
  message?: string;
}

/** Precio del curso al regalarlo (CLP). */
export const GIFT_COURSE_AMOUNT_CLP = 249990;

export function isGiftCode(s: string): boolean {
  return GIFT_CODE_RE.test(s);
}

/**
 * Vencimiento de los regalos de la oferta de Navidad 2026.
 * Es una fecha FIJA (31-03-2027 23:59:59 en America/Santiago, UTC-3 en verano),
 * NO relativa a "ahora": todos los regalos de esta oferta vencen el mismo día,
 * sin importar cuándo se compren.
 */
export function giftExpiry(): Date {
  return new Date("2027-03-31T23:59:59-03:00");
}
