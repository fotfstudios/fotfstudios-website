import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/admin/ui/ActionForm";
import { Button } from "@/components/admin/ui/Button";
import { Card } from "@/components/admin/ui/Card";
import { ConfirmForm } from "@/components/admin/ui/ConfirmForm";
import { DataTable, Td, Th, Tr } from "@/components/admin/ui/DataTable";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { Field, Input } from "@/components/admin/ui/Field";
import { Icon } from "@/components/admin/ui/icons";
import { Stat } from "@/components/admin/ui/Stat";
import { StatusPill } from "@/components/admin/ui/StatusPill";
import { SubmitButton } from "@/components/admin/ui/SubmitButton";
import { fmtDate, fmtDateTime } from "@/components/admin/format";
import { fmtPts, fmtPtsSigned } from "@/components/cuenta/format";
import { beatcoinsExpiryLine } from "@/lib/beatcoins-expiry-copy";
import type { WhatsAppConsent } from "@/src/application/ports/customers";
import { courseRepository, customerDirectory } from "@/src/composition";
import { CUSTOMER_CAPS, customerLabel } from "@/src/domain/customers/customer-input";
import { formatCLP } from "@/src/domain/money/money";
import { can } from "@/src/infrastructure/auth/require-admin";
import { Forbidden } from "@/components/admin/ui/Forbidden";
import { sendPointsBalanceAction, updateCustomerAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cliente — Admin", robots: { index: false } };

/** Un id malformado va a 404, no a un error de Postgres (mismo guard que el curso). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOVEMENTS_SHOWN = 10;

const CONSENT_SOURCE: Record<string, string> = { customer: "al reservar", account: "desde su cuenta", staff: "por el staff" };

/** Rastro del consentimiento para el staff: cuándo y por dónde se dio (o se quitó). */
function whatsappConsentLabel(w: WhatsAppConsent): string {
  if (w.optIn && w.optInAt) return `Aceptó el ${fmtDateTime(w.optInAt)}, ${CONSENT_SOURCE[w.source ?? ""] ?? "sin origen"}.`;
  if (w.optOutAt) return `Se dio de baja el ${fmtDateTime(w.optOutAt)}.`;
  return "Nunca lo ha aceptado.";
}

export default async function ClienteDetalle({ params }: { params: Promise<{ id: string }> }) {
  if (!(await can("customers.manage"))) return <Forbidden />;
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();

  const dir = customerDirectory();
  const c = await dir.get(id);
  if (!c) notFound();
  const expiryLine = beatcoinsExpiryLine({ balance: c.pointsBalance, protected: c.pointsProtected, activityAt: c.pointsActivityAt });
  const [movements, bookings, cursos] = await Promise.all([
    dir.movements(c.id, MOVEMENTS_SHOWN + 1),
    dir.bookings(c),
    courseRepository().enrollmentsForCustomer(c.id),
  ]);

  const hasAccount = c.authUserId !== null;
  const upcoming = bookings.filter((b) => b.status === "confirmed" || b.status === "held");

  return (
    <>
      <nav aria-label="Migas" className="label-sm flex items-center gap-2 text-bone-quiet">
        <Link href="/admin/clientes" className="hover:text-gold">
          Clientes
        </Link>
        <Icon name="chevron" size={12} />
        <span className="text-bone-dim">{customerLabel(c)}</span>
      </nav>
      <header className="mt-4 border-b hairline pb-6">
        <h1 className="font-display text-3xl text-bone sm:text-4xl">
          {customerLabel(c)}
        </h1>
        <p className="mt-2 font-mono text-xs text-bone-dim">
          {[c.email, c.phone].filter(Boolean).join(" · ") || "Sin contacto"}
          {hasAccount && <span className="ml-3 label-sm text-bone-quiet">Con cuenta</span>}
          <span className="ml-3 label-sm text-bone-quiet">Desde {fmtDate(c.createdAt)}</span>
        </p>
      </header>

      {/* min-w-0 en los hijos: sin eso conservan min-width:auto y la tabla de
          32rem infla la columna hasta que la página entera scrollea horizontal
          en móvil (medido: 576px de scrollWidth en un viewport de 365). */}
      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card title="Datos">
            <ActionForm action={updateCustomerAction} success="Cliente actualizado." className="max-w-md space-y-4">
              <input type="hidden" name="id" value={c.id} />
              <Field label="Nombre">
                <Input name="name" defaultValue={c.name ?? ""} maxLength={CUSTOMER_CAPS.name} autoComplete="off" />
              </Field>
              <Field
                label="Email"
                hint={
                  hasAccount
                    ? "Su email es su acceso a la cuenta y no se puede cambiar desde acá."
                    : "Opcional si hay teléfono. Los Beatcoins se acumulan por email."
                }
              >
                <Input
                  name="email"
                  type="email"
                  defaultValue={c.email ?? ""}
                  maxLength={CUSTOMER_CAPS.email}
                  disabled={hasAccount}
                  autoComplete="off"
                />
                {/* Un input disabled no viaja en el FormData: el email del titular se reenvía tal cual. */}
                {hasAccount && <input type="hidden" name="email" value={c.email ?? ""} />}
              </Field>
              <Field label="Teléfono" hint="Opcional si hay email. +56 9 …">
                <Input name="phone" type="tel" defaultValue={c.phone ?? ""} maxLength={CUSTOMER_CAPS.phone} autoComplete="off" />
              </Field>
              <label className="flex items-start gap-2.5 text-sm text-bone-dim">
                <input
                  type="checkbox"
                  name="whatsapp"
                  defaultChecked={c.whatsapp.optIn}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-gold"
                />
                <span className="leading-relaxed">
                  Quiere avisos por WhatsApp
                  <span className="mt-0.5 block label-sm text-bone-quiet">{whatsappConsentLabel(c.whatsapp)}</span>
                </span>
              </label>
              <input type="hidden" name="whatsapp_field" value="1" />
              <p className="label-sm text-bone-quiet">
                Al guardar, el nombre y el teléfono se actualizan también en sus reservas y pedidos.
              </p>
              <SubmitButton pendingLabel="Guardando…">Guardar cambios</SubmitButton>
            </ActionForm>
          </Card>

          <Card
            title="Reservas"
            action={
              <Button href={`/admin/reservas/nueva?c=${c.id}`} icon="add" size="sm">
                Nueva reserva
              </Button>
            }
          >
            {bookings.length === 0 ? (
              <EmptyState size="compact" icon="bookings" title="Sin reservas todavía" />
            ) : (
              <DataTable
                minWidthClassName="min-w-[32rem]"
                head={
                  <>
                    <Th>Sesión</Th>
                    <Th>Estado</Th>
                    <Th right>Monto</Th>
                  </>
                }
              >
                {bookings.map((b) => (
                  <Tr key={b.id} muted={b.status === "cancelled" || b.status === "expired"}>
                    <Td>
                      <Link href={`/admin/reservas/${b.id}`} className="text-bone hover:text-gold">
                        {fmtDateTime(b.startsAt)}
                      </Link>
                    </Td>
                    <Td>
                      <StatusPill status={b.status} />
                    </Td>
                    <Td right>
                      <span className="font-mono text-bone-dim">{b.amountClp !== null ? formatCLP(b.amountClp) : "—"}</span>
                    </Td>
                  </Tr>
                ))}
              </DataTable>
            )}
            {upcoming.length > 0 && (
              <p className="mt-3 label-sm text-bone-quiet">
                {upcoming.length === 1 ? "1 reserva vigente" : `${upcoming.length} reservas vigentes`}
              </p>
            )}
          </Card>

          {cursos.length > 0 && (
            <Card title="Curso de DJ">
              <DataTable
                minWidthClassName="min-w-[32rem]"
                head={
                  <>
                    <Th>Programa</Th>
                    <Th>Formato</Th>
                    <Th>Estado</Th>
                    <Th right>Práctica</Th>
                  </>
                }
              >
                {cursos.map((k) => (
                  <Tr key={k.enrollmentId} muted={k.status !== "reservada" && k.status !== "pagada"}>
                    <Td>
                      <Link href={`/admin/curso/inscripciones/${k.enrollmentId}`} className="font-mono text-bone hover:text-gold">
                        {k.generationCode}
                      </Link>
                      <span className="label-sm ml-2 text-bone-quiet">{fmtDate(k.createdAt)}</span>
                    </Td>
                    <Td className="text-bone-dim">{k.plan === "duo" ? "En dúo" : "Individual"}</Td>
                    <Td>
                      <StatusPill status={k.status} />
                    </Td>
                    <Td right>
                      <span className="font-mono text-bone-dim">
                        {k.practiceHoursRedeemed.toLocaleString("es-CL")}/{k.practiceHoursTotal} h
                      </span>
                    </Td>
                  </Tr>
                ))}
              </DataTable>
            </Card>
          )}
        </div>

        <aside className="flex min-w-0 flex-col gap-6">
          <Card title="Beatcoins">
            <Stat label="Disponibles" value={`${fmtPts(c.pointsBalance)} pts`} accent={c.pointsBalance > 0} />
            {expiryLine && <p className="mt-2 label-sm text-bone-quiet">{expiryLine}</p>}
            {!c.email && (
              <p className="mt-3 label-sm text-bone-quiet">Los Beatcoins se acumulan por email. Agrega uno para que sume.</p>
            )}
            {/* El botón solo aparece cuando hay algo que mandar; la guarda de verdad
                es la de la action (un saldo negativo jamás sale por correo). */}
            {c.email && c.pointsBalance > 0 && (
              <div className="mt-4">
                <ConfirmForm
                  action={sendPointsBalanceAction}
                  hidden={{ id: c.id }}
                  trigger={{ label: "Enviar saldo por correo", variant: "secondary" }}
                  confirm="primary"
                  title="Enviar saldo por correo"
                  message={`Le llega a ${c.email} un correo con sus ${fmtPts(c.pointsBalance)} Beatcoins, a cuánto equivalen y un enlace para reservar.`}
                  cta="Enviar"
                  success="Correo enviado."
                />
              </div>
            )}
            {movements.length > 0 && (
              <ul className="mt-4 flex flex-col divide-y divide-bone/10">
                {movements.slice(0, MOVEMENTS_SHOWN).map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="flex flex-col">
                      <StatusPill status={m.kind} />
                      <span className="label-sm mt-1 text-bone-quiet">{fmtDate(m.createdAt)}</span>
                    </div>
                    <span className={`font-mono ${m.amount > 0 ? "text-gold" : "text-bone-dim"}`}>{fmtPtsSigned(m.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
            {movements.length > MOVEMENTS_SHOWN && (
              <p className="mt-2 label-sm text-bone-quiet">Se muestran los últimos {MOVEMENTS_SHOWN} movimientos.</p>
            )}
          </Card>
        </aside>
      </div>
    </>
  );
}
