"use client";

import { useState } from "react";
import { Button } from "@/components/admin/ui/Button";
import { CopyButton } from "@/components/admin/ui/CopyButton";
import { Dialog } from "@/components/admin/ui/Dialog";
import { Field, Input, Textarea } from "@/components/admin/ui/Field";
import { SubmitButton } from "@/components/admin/ui/SubmitButton";
import { formatCLP } from "@/src/domain/money/money";
import { GIFT_COURSE_AMOUNT_CLP } from "@/src/domain/course/gift";
import { issueGiftAction } from "../actions";

/**
 * Emitir un regalo del curso: el dueño registra a quien regala y a quien recibe, y
 * obtiene el código. El certificado le llega por correo al comprador; el código en
 * pantalla sirve para pasarle el link de pago o reenviarlo por WhatsApp.
 */
export function EmitirRegaloDialog() {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [emailSent, setEmailSent] = useState(true);
  const [error, setError] = useState<string | null>(null);

  function close() {
    setOpen(false);
    setCode(null);
    setError(null);
  }

  async function submit(fd: FormData) {
    setError(null);
    const r = await issueGiftAction(null, fd);
    if (r.ok) {
      setCode(r.data.code);
      setEmailSent(r.data.emailSent);
    }
    else setError(r.error);
  }

  return (
    <>
      <Button variant="secondary" icon="add" onClick={() => setOpen(true)}>
        Emitir regalo
      </Button>

      {open && (
        <Dialog title="Emitir regalo del curso" onClose={close}>
          {code ? (
            <div className="flex flex-col gap-5">
              <p className="text-sm text-bone-dim">
                Regalo emitido por {formatCLP(GIFT_COURSE_AMOUNT_CLP)}. {emailSent
                  ? "El certificado salió al correo de quien regala."
                  : "No se pudo enviar el certificado por correo: pásale el código a mano."}
              </p>
              <p className="border border-ink-edge px-4 py-3 font-mono text-lg tracking-wider text-gold">{code}</p>
              <div className="flex gap-2">
                <CopyButton value={code} label="Código copiado" />
                <Button variant="ghost" onClick={close}>
                  Cerrar
                </Button>
              </div>
            </div>
          ) : (
            <form action={submit} className="flex flex-col gap-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Quien regala · nombre">
                  <Input name="buyerName" required maxLength={80} />
                </Field>
                <Field label="Quien regala · email">
                  <Input name="buyerEmail" type="email" required maxLength={120} />
                </Field>
              </div>
              <Field label="Quien recibe · nombre">
                <Input name="recipientName" required maxLength={80} />
              </Field>
              <Field label="Mensaje" hint="Opcional. Aparece en el certificado.">
                <Textarea name="message" maxLength={500} rows={3} />
              </Field>
              {error && (
                <p role="alert" className="border border-sirena/40 bg-sirena/10 px-3 py-2.5 label-sm text-sirena">
                  {error}
                </p>
              )}
              <div>
                <SubmitButton icon="add" pendingLabel="Emitiendo…">
                  Emitir regalo
                </SubmitButton>
              </div>
            </form>
          )}
        </Dialog>
      )}
    </>
  );
}
