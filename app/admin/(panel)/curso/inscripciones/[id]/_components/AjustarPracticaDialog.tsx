"use client";

import { useState } from "react";
import { ActionForm } from "@/components/admin/ui/ActionForm";
import { Choice } from "@/components/admin/ui/Choice";
import { Dialog } from "@/components/admin/ui/Dialog";
import { Field, Input, Select } from "@/components/admin/ui/Field";
import { SubmitButton } from "@/components/admin/ui/SubmitButton";
import { btn } from "@/components/admin/ui/styles";
import { adjustPracticeHoursAction } from "../../../actions";

const OTRO = "__otro__";

/**
 * Suma o corrige horas de práctica libre del alumno. El motivo se elige de la lista (los
 * ya usados) o se escribe uno nuevo con "Otro…"; el form manda UN solo campo `reason`.
 */
export function AjustarPracticaDialog({
  alumnos,
  reasons,
}: {
  /** Uno, o los dos del dúo: el ajuste es siempre al saldo de UNA persona. */
  alumnos: { enrollmentId: string; label: string }[];
  reasons: { id: string; label: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [enrollmentId, setEnrollmentId] = useState(alumnos[0].enrollmentId);
  const [direction, setDirection] = useState<"sumar" | "quitar">("sumar");
  const [picked, setPicked] = useState<string>(reasons[0]?.label ?? OTRO);
  const [freeText, setFreeText] = useState("");
  const finalReason = picked === OTRO ? freeText.trim() : picked;

  const close = () => {
    setOpen(false);
    setDirection("sumar");
    setPicked(reasons[0]?.label ?? OTRO);
    setFreeText("");
  };

  return (
    <>
      <button type="button" className={btn("secondary", "sm")} onClick={() => setOpen(true)}>
        Ajustar horas
      </button>
      {open && (
        <Dialog title="Ajustar práctica libre" onClose={close}>
          <ActionForm
            action={adjustPracticeHoursAction}
            success="Horas ajustadas."
            onDone={close}
            className="flex flex-col gap-4"
          >
            {alumnos.length > 1 ? (
              <Choice
                name="enrollmentId"
                legend="¿A quién?"
                options={alumnos.map((a) => ({ value: a.enrollmentId, label: a.label }))}
                value={enrollmentId}
                onChange={setEnrollmentId}
              />
            ) : (
              <input type="hidden" name="enrollmentId" value={enrollmentId} />
            )}
            <input type="hidden" name="reason" value={finalReason} />
            <Choice
              name="direction"
              legend="Acción"
              options={[
                { value: "sumar", label: "Sumar" },
                { value: "quitar", label: "Quitar" },
              ]}
              value={direction}
              onChange={setDirection}
            />
            <Field label="Horas">
              <Input type="number" name="hours" min={1} max={12} step={1} required defaultValue={1} />
            </Field>
            <Field label="Motivo">
              <Select value={picked} onChange={(e) => setPicked(e.target.value)}>
                {reasons.map((r) => (
                  <option key={r.id} value={r.label}>
                    {r.label}
                  </option>
                ))}
                <option value={OTRO}>Otro…</option>
              </Select>
            </Field>
            {picked === OTRO && (
              <Field label="Nuevo motivo">
                <Input
                  type="text"
                  maxLength={80}
                  required
                  value={freeText}
                  onChange={(e) => setFreeText(e.target.value)}
                />
              </Field>
            )}
            <div className="flex justify-end gap-3">
              <button type="button" onClick={close} className={btn("secondary", "sm")}>
                Cancelar
              </button>
              <SubmitButton variant="primary" size="sm" pendingLabel="Guardando…">
                Guardar
              </SubmitButton>
            </div>
          </ActionForm>
        </Dialog>
      )}
    </>
  );
}
