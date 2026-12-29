"use client";

import { useState } from "react";
import { ActionForm } from "@/components/admin/ui/ActionForm";
import { Button } from "@/components/admin/ui/Button";
import { Choice } from "@/components/admin/ui/Choice";
import { Dialog } from "@/components/admin/ui/Dialog";
import { Field, Select } from "@/components/admin/ui/Field";
import { SubmitButton } from "@/components/admin/ui/SubmitButton";
import { SlotPicker } from "@/components/admin/SlotPicker";
import { practiceDurations, practiceHoursLabel } from "@/src/domain/course/practice";
import { type PracticeSeat, practiceAudiences, shortNames } from "@/src/domain/course/practice-duo";
import { courseDayAction, redeemPracticeAction } from "../../../actions";

/**
 * Agenda horas de práctica libre contra el saldo, en medias horas (mínimo 1 h). En dúo lo
 * primero es para quién ("Juntos" por defecto): cambia el tope de horas. Las horas van antes
 * que el horario porque cambian qué inicios alcanzan: 2 h a las 15:00 puede chocar donde 1 h no.
 * Diálogo y no formulario en línea: la tarjeta vive en la columna angosta.
 */
export function AgendarPracticaDialog({ seats, tz }: { seats: PracticeSeat[]; tz: string }) {
  const audiences = practiceAudiences(seats);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [wanted, setHours] = useState(1);

  // Derivado y no guardado: si el saldo cambia (se acaba de agendar otra), la elección sigue válida.
  const who = audiences.find((a) => a.value === picked && !a.disabled) ?? audiences.find((a) => !a.disabled);
  if (!who) return null;
  const durations = practiceDurations(who.max);
  const hours = Math.min(wanted, durations[durations.length - 1]);
  const duo = seats.length > 1;
  const cortos = shortNames(seats.map((s) => s.name));
  const quedan = seats
    .map((s, i) => {
      const left = who.seats.includes(s) ? s.left - hours : s.left;
      return `${cortos[i]} queda con ${practiceHoursLabel(left)}`;
    })
    .join(" · ");

  return (
    <>
      <Button variant="secondary" size="sm" icon="add" onClick={() => setOpen(true)}>
        Agendar práctica
      </Button>
      {open && (
        <Dialog title="Agendar práctica libre" onClose={() => setOpen(false)}>
          <ActionForm
            action={redeemPracticeAction}
            success="Práctica agendada."
            onDone={() => setOpen(false)}
            className="flex flex-col gap-5"
          >
            <input type="hidden" name="enrollmentId" value={seats[0].enrollmentId} />
            {duo && (
              <Choice
                name="who"
                legend="¿Para quién?"
                options={audiences.map((a) => ({ value: a.value, label: a.label, disabled: a.disabled }))}
                value={who.value}
                onChange={setPicked}
              />
            )}
            <Field
              label="Duración"
              hint={duo ? `${quedan}.` : `Le ${who.max === 1 ? "queda" : "quedan"} ${practiceHoursLabel(who.max)}.`}
            >
              <Select name="hours" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                {durations.map((h) => (
                  <option key={h} value={h}>
                    {practiceHoursLabel(h)}
                    {who.seats.length > 1 ? " cada uno" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <SlotPicker loadDay={courseDayAction} durationMin={hours * 60} tz={tz} />
            <div>
              <SubmitButton pendingLabel="Agendando…">Agendar práctica</SubmitButton>
            </div>
          </ActionForm>
        </Dialog>
      )}
    </>
  );
}
