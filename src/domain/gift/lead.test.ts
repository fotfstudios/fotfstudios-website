import { describe, expect, it } from "vitest";
import { GIFT_LEAD_CAPS, parseGiftLead } from "./lead";

const base = { buyerName: "  Luis Pérez ", buyerEmail: " LUIS@Correo.cl ", buyerPhone: "+56 9 1234 5678" };

describe("parseGiftLead", () => {
  it("normaliza un cuerpo válido (opcionales ausentes → null)", () => {
    const r = parseGiftLead(base);
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.value.buyerName).toBe("Luis Pérez");
    expect(r.value.buyerEmail).toBe("luis@correo.cl");
    expect(r.value.buyerPhone).toMatch(/^\+569/);
    expect(r.value.recipientName).toBeNull();
    expect(r.value.message).toBeNull();
  });

  it("conserva destinatario y mensaje, quita controles del nombre", () => {
    const r = parseGiftLead({ ...base, recipientName: "Ana\r\nBcc: x", message: "¡Feliz Navidad!\r\nUn abrazo" });
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.value.recipientName).toBe("AnaBcc: x");
    expect(r.value.message).toBe("¡Feliz Navidad!\nUn abrazo");
  });

  it("honeypot → spam", () => {
    expect(parseGiftLead({ ...base, website: "http://spam" })).toEqual({ kind: "spam" });
  });

  it("junta todos los issues de un cuerpo malformado", () => {
    const r = parseGiftLead({ buyerName: "", buyerEmail: "nope", buyerPhone: "abc" });
    expect(r.kind).toBe("invalid");
    if (r.kind !== "invalid") return;
    expect(r.issues).toEqual([
      { field: "buyerName", code: "required" },
      { field: "buyerEmail", code: "invalid" },
      { field: "buyerPhone", code: "invalid" },
    ]);
  });

  it("topes de largo", () => {
    const r = parseGiftLead({ ...base, message: "x".repeat(GIFT_LEAD_CAPS.message + 1), recipientName: "y".repeat(GIFT_LEAD_CAPS.recipientName + 1) });
    expect(r.kind).toBe("invalid");
    if (r.kind !== "invalid") return;
    expect(r.issues).toEqual([
      { field: "recipientName", code: "too_long" },
      { field: "message", code: "too_long" },
    ]);
  });

  it("rechaza lo que no es objeto", () => {
    expect(parseGiftLead(null).kind).toBe("invalid");
    expect(parseGiftLead([]).kind).toBe("invalid");
  });
});
