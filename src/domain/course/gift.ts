// Regala el Curso de DJ — dominio del código de regalo (sin estado propio).
import { randomInt } from "node:crypto";

/** Alfabeto sin ambigüedad: sin 0/O ni 1/I, para que se pueda dictar o copiar sin errores. */
export const GIFT_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const GIFT_CODE_PREFIX = "REGALO-";
const GIFT_CODE_GROUPS = 3;
const GIFT_CODE_GROUP_LENGTH = 4;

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

/**
 * Genera un código de regalo con CSPRNG (node:crypto randomInt). `randInt(max)`
 * es inyectable (devuelve un entero en [0, max)) para tests deterministas.
 */
export function generateGiftCode(
  randInt: (max: number) => number = (max) => randomInt(max),
): string {
  const groups: string[] = [];
  for (let g = 0; g < GIFT_CODE_GROUPS; g++) {
    let chunk = "";
    for (let i = 0; i < GIFT_CODE_GROUP_LENGTH; i++) {
      chunk += GIFT_CODE_ALPHABET[randInt(GIFT_CODE_ALPHABET.length)];
    }
    groups.push(chunk);
  }
  return GIFT_CODE_PREFIX + groups.join("-");
}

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
