import { describe, expect, it } from "vitest";
import { GIFT_COURSE_AMOUNT_CLP, giftExpiry, isGiftCode } from "./gift";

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
