"use client";

import { useRef, useState } from "react";
import { trackGiftLead } from "@/lib/analytics";
import { GIFT_LEAD_CAPS, parseGiftLead, type GiftLeadField, type GiftLeadIssueCode } from "@/src/domain/gift/lead";
import Button from "@/components/ds/Button";
import Faders from "@/components/ds/Faders";
import Input, { Textarea } from "@/components/ds/Input";

type FormState = { buyerName: string; buyerEmail: string; buyerPhone: string; recipientName: string; message: string };
const EMPTY: FormState = { buyerName: "", buyerEmail: "", buyerPhone: "", recipientName: "", message: "" };

/** Orden de foco al primer inválido. */
const FIELD_ORDER: GiftLeadField[] = ["buyerName", "buyerEmail", "buyerPhone", "recipientName", "message"];

const FIELD_LABEL: Record<GiftLeadField, string> = {
  buyerName: "tu nombre",
  buyerEmail: "tu email",
  buyerPhone: "tu WhatsApp",
  recipientName: "el nombre de quien recibe",
  message: "el mensaje",
};

function fieldMessage(field: GiftLeadField, code: GiftLeadIssueCode): string {
  if (code === "required") return `Falta ${FIELD_LABEL[field]}.`;
  if (code === "too_long") return `Es muy largo: máximo ${GIFT_LEAD_CAPS[field]} caracteres.`;
  return field === "buyerEmail" ? "Revisa el email: no parece válido." : "Revisa el número: ej. +56 9 1234 5678.";
}

function errorMessage(code: string | undefined): string {
  if (code === "rate_limited") return "Has enviado varias solicitudes seguidas. Espera unos minutos e inténtalo de nuevo.";
  if (code === "validacion") return "Revisa los datos e inténtalo de nuevo.";
  return "No pudimos enviar tu solicitud. Inténtalo de nuevo o escríbenos por WhatsApp.";
}

export default function RegaloForm() {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [website, setWebsite] = useState(""); // honeypot
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<GiftLeadField, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const okRef = useRef<HTMLDivElement>(null);
  const refs = useRef<Partial<Record<GiftLeadField, HTMLElement | null>>>({});
  const started = useRef(false);

  const set = (k: keyof FormState) => (v: string) => {
    if (!started.current) {
      started.current = true;
      trackGiftLead("start");
    }
    setForm((f) => ({ ...f, [k]: v }));
    setFieldErrors((e) => ({ ...e, [k]: undefined }));
  };

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    // Misma validación que corre el servidor: los mensajes no se desincronizan.
    const payload = { ...form, website };
    const parsed = parseGiftLead(payload);
    if (parsed.kind === "spam") {
      setDone(true); // silencio idéntico al éxito
      return;
    }
    if (parsed.kind === "invalid") {
      const map: Partial<Record<GiftLeadField, string>> = {};
      for (const i of parsed.issues) map[i.field] ??= fieldMessage(i.field, i.code);
      setFieldErrors(map);
      const firstBad = FIELD_ORDER.find((f) => map[f]);
      if (firstBad) refs.current[firstBad]?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/regala/solicitudes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(errorMessage(data?.error));
        return;
      }
      trackGiftLead("submit");
      setDone(true);
      requestAnimationFrame(() => okRef.current?.focus());
    } catch {
      setError(errorMessage("network"));
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div
        ref={okRef}
        tabIndex={-1}
        role="status"
        className="flex flex-col gap-3.5 rounded-[var(--radius-md)] border border-[var(--accent)] px-6 py-7 outline-none"
      >
        <Faders size={40} />
        <p className="ds-display m-0 text-4xl">Te escribimos</p>
        <p className="m-0 text-[15px] leading-normal text-[var(--text-secondary)]">
          Gracias, {form.buyerName.trim().split(/\s+/)[0]}. Te contactamos por WhatsApp para coordinar el pago. Apenas
          lo confirmamos, el certificado de regalo llega por correo con el código para canjear.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <Input
        label="Tu nombre"
        inputRef={(el) => { refs.current.buyerName = el; }}
        value={form.buyerName}
        onChange={(e) => set("buyerName")(e.target.value)}
        maxLength={GIFT_LEAD_CAPS.buyerName}
        autoComplete="name"
        error={fieldErrors.buyerName}
      />
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Input
          label="Tu email"
          type="email"
          placeholder="tu@email.com"
          inputRef={(el) => { refs.current.buyerEmail = el; }}
          value={form.buyerEmail}
          onChange={(e) => set("buyerEmail")(e.target.value)}
          maxLength={GIFT_LEAD_CAPS.buyerEmail}
          autoComplete="email"
          error={fieldErrors.buyerEmail}
        />
        <Input
          label="Tu WhatsApp"
          type="tel"
          mono
          placeholder="+56 9 1234 5678"
          inputRef={(el) => { refs.current.buyerPhone = el; }}
          value={form.buyerPhone}
          onChange={(e) => set("buyerPhone")(e.target.value)}
          maxLength={GIFT_LEAD_CAPS.buyerPhone}
          autoComplete="tel"
          error={fieldErrors.buyerPhone}
        />
      </div>
      <Input
        label="¿Para quién es?"
        hint="Opcional"
        placeholder="Nombre de quien recibe el regalo"
        inputRef={(el) => { refs.current.recipientName = el; }}
        value={form.recipientName}
        onChange={(e) => set("recipientName")(e.target.value)}
        maxLength={GIFT_LEAD_CAPS.recipientName}
        error={fieldErrors.recipientName}
      />
      <Textarea
        label="Mensaje para el certificado"
        hint="Opcional"
        textareaRef={(el) => { refs.current.message = el; }}
        value={form.message}
        onChange={(e) => set("message")(e.target.value)}
        maxLength={GIFT_LEAD_CAPS.message}
        error={fieldErrors.message}
      />

      {/* Honeypot: fuera de pantalla, sin tabIndex, invisible para lectores. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="rg-website">Sitio web</label>
        <input
          id="rg-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      <div className="flex flex-col gap-2.5 border-t border-[var(--border-strong)] pt-5">
        {error && (
          <p role="alert" className="m-0 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" glow fullWidth disabled={submitting}>
          {submitting ? "Enviando…" : "Quiero regalar el curso"}
        </Button>
        <p className="m-0 text-[13px] leading-snug text-[var(--text-muted)]">
          No se paga nada acá. Te escribimos por WhatsApp para coordinar el pago y emitir el certificado.
        </p>
      </div>
    </form>
  );
}
