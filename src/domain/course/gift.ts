// Regala el Curso de DJ — dominio puro del código de regalo (sin IO).

/** Alfabeto sin ambigüedad: sin 0/O ni 1/I, para que se pueda dictar o copiar sin errores. */
export const GIFT_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const GIFT_CODE_PREFIX = "REGALO-";
const GIFT_CODE_LENGTH = 4;

/** Formato `REGALO-XXXX`. La unicidad real la garantiza la DB, no este módulo. */
export const GIFT_CODE_RE = new RegExp(
  `^REGALO-[${GIFT_CODE_ALPHABET}]{${GIFT_CODE_LENGTH}}$`,
);

/** Precio del curso al regalarlo (CLP). */
export const GIFT_COURSE_AMOUNT_CLP = 249990;

/**
 * Genera un código `REGALO-XXXX`. `rand` es inyectable (devuelve [0, 1)) para que
 * los tests sean deterministas; en producción se usa Math.random.
 */
export function generateGiftCode(rand: () => number = Math.random): string {
  let suffix = "";
  for (let i = 0; i < GIFT_CODE_LENGTH; i++) {
    const idx = Math.min(
      GIFT_CODE_ALPHABET.length - 1,
      Math.floor(rand() * GIFT_CODE_ALPHABET.length),
    );
    suffix += GIFT_CODE_ALPHABET[idx];
  }
  return GIFT_CODE_PREFIX + suffix;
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
