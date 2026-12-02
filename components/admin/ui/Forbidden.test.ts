import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Forbidden } from "./Forbidden";

/**
 * Estado "sin permiso" del panel: un miembro admin autenticado que entra por URL
 * directa a una sección que no tiene otorgada ve un mensaje claro (no un 500), con
 * una salida hacia la home del panel. El no-autenticado no llega acá (lo redirige
 * el middleware a /admin/login) — eso se cubre en middleware, no en este componente.
 */
describe("Forbidden", () => {
  const html = renderToStaticMarkup(h(Forbidden));

  it("muestra un mensaje de sin-permiso, no un error genérico", () => {
    expect(html).toContain("No tienes acceso a esta sección");
    expect(html).not.toContain("Algo falló");
  });

  it("ofrece volver a la home del panel", () => {
    expect(html).toContain('href="/admin"');
    expect(html).toContain("Volver al panel");
  });

  it("no filtra el catálogo de permisos ni detalles internos", () => {
    expect(html).not.toContain(".manage");
    expect(html).not.toContain("digest");
  });
});
