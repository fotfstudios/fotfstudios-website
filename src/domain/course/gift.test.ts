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
  it("cumple el formato REGALO-XXXX-XXXX-XXXX", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateGiftCode();
      expect(code).toMatch(GIFT_CODE_RE);
      expect(code.split("-")).toHaveLength(4);
      expect(code.split("-").slice(1).every((g) => g.length === 4)).toBe(true);
    }
  });

  it("nunca usa caracteres ambiguos (0, O, 1, I)", () => {
    for (let i = 0; i < 500; i++) {
      expect(generateGiftCode().slice("REGALO-".length)).not.toMatch(/[0O1I]/);
    }
    expect(GIFT_CODE_ALPHABET).not.toMatch(/[0O1I]/);
  });

  it("es determinista con un randInt inyectado", () => {
    expect(generateGiftCode(() => 0)).toBe("REGALO-AAAA-AAAA-AAAA");
    expect(generateGiftCode((max) => max - 1)).toBe("REGALO-9999-9999-9999");
    let n = 0;
    const seq = () => n++ % GIFT_CODE_ALPHABET.length;
    expect(generateGiftCode(seq)).toBe("REGALO-ABCD-EFGH-JKLM");
  });
});

describe("isGiftCode", () => {
  it("acepta un código válido de 3 grupos", () => {
    expect(isGiftCode("REGALO-7K2M-X9QP-ABCD")).toBe(true);
  });
  it("rechaza el formato viejo de 1 grupo y códigos malformados", () => {
    expect(isGiftCode("REGALO-7K2M")).toBe(false);
    expect(isGiftCode("regalo-7k2m-x9qp-abcd")).toBe(false);
    expect(isGiftCode("REGALO-7K2M-X9QP")).toBe(false);
    expect(isGiftCode("REGALO-7K2M-X9QP-ABCD-WXYZ")).toBe(false);
    expect(isGiftCode("REGALO-7K2M-X9QP-ABC")).toBe(false);
    expect(isGiftCode("REGALO-7K2M-X9QP-0O1I")).toBe(false);
    expect(isGiftCode("REGALO-7K2MX9QPABCD")).toBe(false);
    expect(isGiftCode("XREGALO-7K2M-X9QP-ABCD")).toBe(false);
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
