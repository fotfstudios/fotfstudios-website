import { describe, expect, it } from "vitest";
import {
  generateGiftCode,
  GIFT_CODE_ALPHABET,
  GIFT_CODE_RE,
  GIFT_COURSE_AMOUNT_CLP,
  giftExpiry,
  isGiftCode,
} from "./gift";

describe("generateGiftCode", () => {
  it("cumple el formato REGALO-XXXX", () => {
    for (let i = 0; i < 200; i++) {
      expect(generateGiftCode()).toMatch(GIFT_CODE_RE);
    }
  });

  it("nunca usa caracteres ambiguos (0, O, 1, I)", () => {
    for (let i = 0; i < 500; i++) {
      expect(generateGiftCode().slice("REGALO-".length)).not.toMatch(/[0O1I]/);
    }
    expect(GIFT_CODE_ALPHABET).not.toMatch(/[0O1I]/);
  });

  it("es determinista con una fuente de aleatoriedad inyectada", () => {
    expect(generateGiftCode(() => 0)).toBe("REGALO-AAAA");
    expect(generateGiftCode(() => 0.999999)).toBe("REGALO-9999");
    const a = generateGiftCode(() => 0.5);
    expect(generateGiftCode(() => 0.5)).toBe(a);
  });
});

describe("isGiftCode", () => {
  it("acepta un código válido", () => {
    expect(isGiftCode("REGALO-7K2M")).toBe(true);
  });
  it("rechaza minúsculas, largos incorrectos y caracteres ambiguos", () => {
    expect(isGiftCode("regalo-x")).toBe(false);
    expect(isGiftCode("REGALO-7K2")).toBe(false);
    expect(isGiftCode("REGALO-7K2M9")).toBe(false);
    expect(isGiftCode("REGALO-0O1I")).toBe(false);
    expect(isGiftCode("XREGALO-7K2M")).toBe(false);
  });
});

describe("constantes de la oferta", () => {
  it("el curso de regalo cuesta 249.990", () => {
    expect(GIFT_COURSE_AMOUNT_CLP).toBe(249990);
  });

  it("giftExpiry es 2027-03-31 fin del día en Santiago (verano, -03:00)", () => {
    expect(giftExpiry().toISOString()).toBe("2027-04-01T02:59:59.000Z");
  });

  it("giftExpiry es fija: no depende de now", () => {
    expect(giftExpiry().getTime()).toBe(giftExpiry().getTime());
  });
});
