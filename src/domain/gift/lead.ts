/**
 * Solicitud de regalo del Curso de DJ (formulario público de /regala-dj) — validación
 * pura, sin IO, mismo contrato que parseCourseLead: corre en el cliente antes de enviar
 * Y en el route handler. Tres vías: ok (normalizado), spam (honeypot, descarte silencioso)
 * o invalid (todos los issues juntos).
 *
 * Una solicitud NO cobra ni emite nada: es un lead para el CRM. El dueño cierra el pago y
 * emite el regalo desde el admin.
 */
import { EMAIL_RE, normalizePhone } from "@/src/domain/contact/contact";

export const GIFT_LEAD_CAPS = {
  buyerName: 80,
  buyerEmail: 120,
  buyerPhone: 40,
  recipientName: 80,
  message: 500,
} as const;

export type GiftLeadField = keyof typeof GIFT_LEAD_CAPS;
export type GiftLeadIssueCode = "required" | "too_long" | "invalid";
export type GiftLeadIssue = { field: GiftLeadField; code: GiftLeadIssueCode };

export interface GiftLeadInput {
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  recipientName: string | null;
  message: string | null;
}

export type ParsedGiftLead =
  | { kind: "ok"; value: GiftLeadInput }
  | { kind: "spam" }
  | { kind: "invalid"; issues: GiftLeadIssue[] };

/** Una línea: sin caracteres de control (va al correo del dueño). */
function str(raw: Record<string, unknown>, key: string): string {
  const v = raw[key];
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").trim() : "";
}

/** Multilínea: conserva \n, quita el resto de controles. */
function text(raw: Record<string, unknown>, key: string): string {
  const v = raw[key];
  return typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim() : "";
}

export function parseGiftLead(raw: unknown): ParsedGiftLead {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { kind: "invalid", issues: [{ field: "buyerName", code: "required" }] };
  }
  const obj = raw as Record<string, unknown>;

  if (typeof obj.website === "string" && obj.website.trim() !== "") return { kind: "spam" };

  const issues: GiftLeadIssue[] = [];
  const add = (field: GiftLeadField, code: GiftLeadIssueCode) => issues.push({ field, code });

  const buyerName = str(obj, "buyerName");
  if (!buyerName) add("buyerName", "required");
  else if (buyerName.length > GIFT_LEAD_CAPS.buyerName) add("buyerName", "too_long");

  const buyerEmail = str(obj, "buyerEmail").toLowerCase();
  if (!buyerEmail) add("buyerEmail", "required");
  else if (buyerEmail.length > GIFT_LEAD_CAPS.buyerEmail) add("buyerEmail", "too_long");
  else if (!EMAIL_RE.test(buyerEmail)) add("buyerEmail", "invalid");

  const phoneRaw = str(obj, "buyerPhone");
  let buyerPhone = "";
  if (!phoneRaw) add("buyerPhone", "required");
  else if (phoneRaw.length > GIFT_LEAD_CAPS.buyerPhone) add("buyerPhone", "too_long");
  else {
    const normalized = normalizePhone(phoneRaw);
    if (!normalized) add("buyerPhone", "invalid");
    else buyerPhone = normalized;
  }

  const recipientName = str(obj, "recipientName");
  if (recipientName.length > GIFT_LEAD_CAPS.recipientName) add("recipientName", "too_long");

  const message = text(obj, "message");
  if (message.length > GIFT_LEAD_CAPS.message) add("message", "too_long");

  if (issues.length > 0) return { kind: "invalid", issues };

  return {
    kind: "ok",
    value: { buyerName, buyerEmail, buyerPhone, recipientName: recipientName || null, message: message || null },
  };
}
