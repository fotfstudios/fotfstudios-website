// Generación del código de regalo con CSPRNG. Importa node:crypto, así que es
// SOLO de servidor: nunca lo importes desde un componente de cliente (rompería
// el bundle con UnhandledSchemeError "node:crypto"). Las constantes y la
// validación isomórficas viven en ./gift.
import { randomInt } from "node:crypto";
import {
  GIFT_CODE_ALPHABET,
  GIFT_CODE_GROUP_LENGTH,
  GIFT_CODE_GROUPS,
  GIFT_CODE_PREFIX,
} from "./gift";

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
