import Link from "next/link";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { btn } from "@/components/admin/ui/styles";

/**
 * Estado "sin permiso" dentro del shell del panel. Lo renderizan las páginas que
 * exigen un permiso cuando un miembro admin autenticado entra por URL directa a una
 * sección que no tiene otorgada (p. ej. /admin/leads sin `leads.manage`): el sidebar
 * ya le oculta el enlace, pero navegar a mano caía al error boundary y mostraba un
 * 500 crudo. Esto deja un mensaje claro, no un fallo.
 *
 * El no-autenticado no llega acá: el middleware lo manda a /admin/login antes de
 * ejecutar la página.
 */
export function Forbidden() {
  return (
    <EmptyState
      icon="block"
      title="No tienes acceso a esta sección"
      hint="Esta parte del panel está reservada. Si crees que deberías verla, pídele acceso a quien administra el panel."
      action={
        <Link href="/admin" className={btn("secondary", "md")}>
          ← Volver al panel
        </Link>
      }
    />
  );
}
