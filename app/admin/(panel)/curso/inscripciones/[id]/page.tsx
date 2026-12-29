import { notFound } from "next/navigation";
import { fmtDateTime } from "@/components/admin/format";
import { ActionForm } from "@/components/admin/ui/ActionForm";
import { Card } from "@/components/admin/ui/Card";
import { ConfirmForm } from "@/components/admin/ui/ConfirmForm";
import { CopyButton } from "@/components/admin/ui/CopyButton";
import { PageHeader } from "@/components/admin/ui/PageHeader";
import { StatusPill } from "@/components/admin/ui/StatusPill";
import { SubmitButton } from "@/components/admin/ui/SubmitButton";
import { Field, Input, Textarea } from "@/components/admin/ui/Field";
import { TaxDocsCard } from "@/components/admin/tax-docs/TaxDocsCard";
import { adminRepository, courseRepository } from "@/src/composition";
import { courseCancellationPolicy } from "@/src/domain/course/cancellation-policy";
import { joinNames, shortNames } from "@/src/domain/course/practice-duo";
import { describeTaxDocs } from "@/src/domain/tax/tax-doc-steps";
import { hasPermission } from "@/src/domain/auth/permissions";
import { can, currentClaims } from "@/src/infrastructure/auth/require-admin";
import { Forbidden } from "@/components/admin/ui/Forbidden";
import {
  cancelEnrollmentAction,
  recordTaxDocFolioAction,
  setEnrollmentNotesAction,
  setProgramInstructorAction,
} from "../../actions";
import { AnularPagada } from "./_components/AnularPagada";
import { CobroCurso } from "./_components/CobroCurso";
import { Practica } from "./_components/Practica";
import { Sesiones } from "./_components/Sesiones";
import { SinDinero } from "./_components/SinDinero";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inscripción — Admin", robots: { index: false } };

/** Cómo se llama cada alternativa sin dinero, en la voz del dueño. */
const REMEDY_LABEL: Record<string, string> = {
  substitute: "designar un reemplazante",
  reschedule_sessions: "reagendar las sesiones",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InscripcionPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await can("course.manage"))) return <Forbidden />;
  const { id } = await params;
  // Un id malformado va a 404, no a un error de Postgres.
  if (!UUID_RE.test(id)) notFound();

  const repo = courseRepository();
  const inscripcion = await repo.enrollmentById(id);
  if (!inscripcion) notFound();

  const [compañeros, taxDocs, sesiones, programa, practicaVence, resource, practiceReasons] = await Promise.all([
    inscripcion.orderId ? repo.enrollmentsByOrder(inscripcion.orderId) : Promise.resolve([inscripcion]),
    inscripcion.orderId ? adminRepository().taxDocsForOrder(inscripcion.orderId) : Promise.resolve([]),
    repo.listSessions(inscripcion.generationId),
    repo.getGeneration(inscripcion.generationId),
    repo.practiceValidUntil(inscripcion.generationId),
    adminRepository().defaultResource(),
    repo.listPracticeReasons(),
  ]);
  const canRecordFolio = hasPermission(await currentClaims(), "reservations.boleta");
  const canGrant = await can("course.billing");
  const taxSteps = describeTaxDocs(taxDocs, { now: new Date().toISOString() });
  // Una sola ficha por programa: los del dúo juntos, por cupo, se entre por quien se entre.
  // Una inscripción que ya no está viva se ve sola (es historia, no opera).
  const viva = inscripcion.status === "pagada" || inscripcion.status === "reservada";
  const alumnos = viva ? compañeros.filter((c) => c.status === inscripcion.status) : [inscripcion];
  const esDuo = alumnos.length > 1;
  const nombres = joinNames(alumnos.map((a) => a.studentName));
  const cortos = shortNames(alumnos.map((a) => a.studentName));
  const elegibles = alumnos.map((a, i) => ({ enrollmentId: a.id, label: cortos[i] }));
  const practicas =
    inscripcion.status === "pagada" ? await Promise.all(alumnos.map((a) => repo.practiceRedemptions(a.id))) : [];

  // Qué dicen los términos para ESTA inscripción, hoy. Se calcula en el servidor
  // para que el dueño vea la regla ya resuelta y no tenga que contar días.
  const primeraSesion =
    sesiones
      .filter((s) => s.status === "agendada" && s.startsAt)
      .map((s) => s.startsAt!)
      .sort()[0] ?? null;
  const politica = courseCancellationPolicy(primeraSesion);
  const waDigits = (inscripcion.studentPhone ?? "").replace(/\D/g, "");
  const totalPedido = inscripcion.orderAmountClp ?? inscripcion.priceClp;

  return (
    <>
      <PageHeader
        kicker={`${inscripcion.generationCode} · ${inscripcion.plan === "duo" ? "En dúo" : "Individual"}`}
        title={nombres}
        action={<StatusPill status={inscripcion.status} />}
      />

      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-6">
          <Card title="Datos">
            <dl className="flex flex-col gap-3">
              {alumnos.map((al) => (
                <Contacto key={al.id} alumno={al} conNombre={esDuo} />
              ))}
              <Dato label="Programa">
                <span className="font-mono text-bone">{inscripcion.generationCode}</span>
              </Dato>
            </dl>
            {(inscripcion.status === "pagada" || inscripcion.status === "reservada") && (
              <ActionForm
                action={setProgramInstructorAction}
                success="Instructor guardado."
                className="mt-5 grid gap-4 border-t hairline pt-5 sm:grid-cols-[1fr_auto] sm:items-end"
              >
                <input type="hidden" name="enrollmentId" value={inscripcion.id} />
                <Field label="Instructor" hint="Texto libre. Las sesiones ya agendadas conservan el suyo.">
                  <Input name="instructor" maxLength={60} defaultValue={programa?.instructor ?? ""} />
                </Field>
                <div className="pb-1">
                  <SubmitButton size="sm" variant="secondary" pendingLabel="Guardando…">
                    Guardar
                  </SubmitButton>
                </div>
              </ActionForm>
            )}
          </Card>

          <Sesiones
            enrollmentId={inscripcion.id}
            sessions={sesiones}
            practiceValidUntil={practicaVence}
            duo={esDuo ? nombres : null}
            canSchedule={inscripcion.status === "pagada" || inscripcion.status === "reservada"}
            tz={resource?.timezone ?? "America/Santiago"}
          />

          {alumnos.map((al, i) => (
            <Card key={al.id} title={esDuo ? `Notas · ${cortos[i]}` : "Notas"}>
              <ActionForm action={setEnrollmentNotesAction} success="Notas guardadas." className="flex flex-col gap-4">
                <input type="hidden" name="enrollmentId" value={al.id} />
                <Textarea
                  name="notes"
                  aria-label={`Notas de ${al.studentName}`}
                  rows={3}
                  maxLength={500}
                  defaultValue={al.notes ?? ""}
                />
                <div>
                  <SubmitButton size="sm" variant="secondary" pendingLabel="Guardando…">
                    Guardar notas
                  </SubmitButton>
                </div>
              </ActionForm>
            </Card>
          ))}

          <TaxDocsCard
            steps={taxSteps}
            action={recordTaxDocFolioAction}
            backPath={`/admin/curso/inscripciones/${inscripcion.id}`}
            canRecord={canRecordFolio}
          />
        </div>

        <aside className="flex flex-col gap-6">
          <CobroCurso
            enrollmentId={inscripcion.id}
            status={inscripcion.status}
            totalClp={inscripcion.orderAmountClp ?? inscripcion.priceClp}
            paidMethod={inscripcion.paidMethod}
            paidAt={inscripcion.paidAt ? fmtDateTime(inscripcion.paidAt) : null}
            waDigits={waDigits || null}
          />

          {inscripcion.status === "pagada" && (
            <Practica
              alumnos={alumnos.map((a, i) => ({
                enrollmentId: a.id,
                name: a.studentName,
                email: a.studentEmail,
                total: a.practiceHoursTotal,
                redeemed: a.practiceHoursRedeemed,
                redemptions: practicas[i],
              }))}
              tz={resource?.timezone ?? "America/Santiago"}
              reasons={practiceReasons}
              canGrant={canGrant}
            />
          )}

          {(inscripcion.status === "pagada" || inscripcion.status === "reservada") && (
            <SinDinero alumnos={elegibles} buyerName={(compañeros[0] ?? inscripcion).studentName} />
          )}

          {inscripcion.status === "pagada" && (
            <Card title="Cancelar">
              <p className="mb-4 text-sm text-bone-dim">{politica.label}.</p>
              <AnularPagada
                enrollmentId={inscripcion.id}
                totalClp={totalPedido}
                policyLabel={politica.label}
                policyAmount={politica.refundPct === 1 ? totalPedido : null}
                remedies={politica.remedies
                  .filter((r) => r !== "refund")
                  .map((r) => REMEDY_LABEL[r] ?? r)}
              />
            </Card>
          )}

          {inscripcion.status === "reservada" && (
            <Card title="Anular">
              <p className="mb-4 text-sm text-bone-dim">
                Cancela el pedido pendiente. Si no queda otro alumno en el programa, sus sesiones agendadas
                se liberan de la sala.
              </p>
              <ConfirmForm
                action={cancelEnrollmentAction}
                hidden={{ enrollmentId: inscripcion.id }}
                trigger={{ label: "Anular inscripción", variant: "danger", size: "sm" }}
                title="Anular inscripción"
                message="El cobro pendiente se cancela y las sesiones agendadas del programa se liberan de la sala. No se emite boleta. Le avisamos por email."
                cta="Anular inscripción"
                success="Inscripción anulada."
              />
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}

/** Email y WhatsApp de un alumno; en dúo, cada bloque dice de quién es. */
function Contacto({
  alumno,
  conNombre,
}: {
  alumno: { studentName: string; studentEmail: string; studentPhone: string | null };
  conNombre: boolean;
}) {
  return (
    <>
      {conNombre && (
        <Dato label="Alumno">
          <span className="text-bone">{alumno.studentName}</span>
        </Dato>
      )}
      <Dato label="Email">
        <a href={`mailto:${alumno.studentEmail}`} className="text-gold hover:text-bone">
          {alumno.studentEmail}
        </a>
        <CopyButton value={alumno.studentEmail} label="Copiar email" />
      </Dato>
      {alumno.studentPhone && (
        <Dato label="WhatsApp">
          <a
            href={`https://wa.me/${alumno.studentPhone.replace(/\D/g, "")}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-gold hover:text-bone"
          >
            {alumno.studentPhone}
          </a>
        </Dato>
      )}
    </>
  );
}

function Dato({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3">
      <dt className="label-sm w-28 shrink-0 text-bone-quiet">{label}</dt>
      <dd className="flex items-center gap-2 text-sm text-bone-dim">{children}</dd>
    </div>
  );
}
