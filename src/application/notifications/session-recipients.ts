import type { SessionPerson } from "@/src/application/ports/notifications";

/** Una persona a la que se le escribe. `dedupeSuffix` separa su WhatsApp del de su dúo. */
export interface SessionRecipient extends SessionPerson {
  email: string;
  dedupeSuffix?: string;
}

/**
 * A quiénes avisar de una reserva: las personas de la sesión del curso (en dúo, las dos) o,
 * si no hay, el contacto de la reserva. Sin email no hay a quién mandar. El primero no lleva
 * sufijo: su clave de WhatsApp es la de siempre.
 */
export function sessionRecipients(r: {
  customerName: string | null;
  customerEmail: string | null;
  phone?: string | null;
  whatsappOptIn?: boolean;
  people?: SessionPerson[];
}): SessionRecipient[] {
  const people: SessionPerson[] = r.people?.length
    ? r.people
    : [{ name: r.customerName, email: r.customerEmail, phone: r.phone, whatsappOptIn: r.whatsappOptIn }];
  return people
    .filter((p): p is SessionPerson & { email: string } => !!p.email)
    .map((p, i) => (i === 0 ? p : { ...p, dedupeSuffix: `:${p.enrollmentId ?? i}` }));
}

/**
 * Manda a cada uno por separado. Lanza solo si no le llegó a NADIE (el barrido suelta el
 * reclamo y reintenta): reintentar por uno le repetiría el aviso al otro.
 */
export async function sendToEach(
  people: SessionRecipient[],
  tag: string,
  id: string,
  send: (p: SessionRecipient) => Promise<unknown>,
): Promise<void> {
  const failures: unknown[] = [];
  for (const p of people) {
    try {
      await send(p);
    } catch (e) {
      failures.push(e);
    }
  }
  if (failures.length > 0 && failures.length === people.length) throw failures[0];
  for (const e of failures) console.error(tag, id, "no le llegó a uno del dúo", e);
}
