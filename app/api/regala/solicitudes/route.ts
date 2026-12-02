import { createHash } from "node:crypto";
import { db, leadService, notificationService, rateLimiter } from "@/src/composition";
import { parseGiftLead } from "@/src/domain/gift/lead";
import { clientIpFromHeaders } from "@/lib/request-ip";

export const dynamic = "force-dynamic";

// Antiabuso por IP: 5 solicitudes cada 10 min. La IP se hashea con sal antes de tocar la
// DB. Sal PROPIA: el regalo es otro embudo que el curso y no comparte contador con él.
const RATE_MAX = 5;
const RATE_WINDOW_S = 600;
const RATE_SALT = "fotf-regala-v1";

function rateKey(ip: string): string {
  return "regala-leads:" + createHash("sha256").update(RATE_SALT + ip).digest("hex");
}

/**
 * POST /api/regala/solicitudes → alta pública de una solicitud de regalo del Curso de DJ.
 *
 * No cobra ni emite nada: crea una ficha en el CRM (source "regalo") y avisa al dueño, que
 * cierra el pago y emite el regalo desde el admin. A diferencia de /api/curso/solicitudes
 * NO depende de CURSO_ABIERTO: el regalo es un producto distinto y sigue disponible aunque
 * el curso regular esté en pausa. El honeypot devuelve 200 idéntico al éxito.
 */
export async function POST(req: Request): Promise<Response> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 8_192) return Response.json({ error: "validacion" }, { status: 400 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "json_invalido" }, { status: 400 });
  }

  const parsed = parseGiftLead(body);
  if (parsed.kind === "spam") return Response.json({ ok: true });
  if (parsed.kind === "invalid") {
    return Response.json({ error: "validacion", issues: parsed.issues }, { status: 400 });
  }

  const client = db();

  // Fail-open: un problema de DB en el limitador no debe bloquear a quien quiere comprar.
  try {
    const ip = clientIpFromHeaders(req.headers) ?? "unknown";
    const allowed = await rateLimiter(client).hit(rateKey(ip), RATE_MAX, RATE_WINDOW_S);
    if (!allowed) return Response.json({ error: "rate_limited" }, { status: 429 });
  } catch (e) {
    console.error("[regala-leads:ratelimit]", e);
  }

  const lead = parsed.value;

  // CRM primero: es el registro duradero de la solicitud (el aviso por correo es best-effort).
  let captured = true;
  await leadService(client)
    .capture({
      email: lead.buyerEmail,
      name: lead.buyerName,
      phone: lead.buyerPhone,
      source: "regalo",
      kind: "curso_solicitud",
      detail: { producto: "regalo", para: lead.recipientName, mensaje: lead.message },
    })
    .catch((e) => {
      captured = false;
      console.error("[regala-leads:crm]", e);
    });

  let notified = true;
  await notificationService(client)
    .notifyGiftLead(lead)
    .catch((e) => {
      notified = false;
      console.error("[regala-leads:email]", e);
    });

  // Si ni la ficha ni el aviso quedaron, el dueño nunca se entera: no fingir éxito.
  if (!captured && !notified) return Response.json({ error: "no_disponible" }, { status: 503 });
  return Response.json({ ok: true });
}
