# Inscribir al curso desde una prueba — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Añadir un botón "Inscribir al curso" en las filas elegibles de la tabla de sesiones de prueba del admin, que abre el diálogo Nuevo programa pre-llenado con los datos de esa persona.

**Architecture:** El diálogo `NuevoProgramaDialog` ya pre-llena la ficha y aplica el crédito al tipear el email, y ya soporta abrirse pre-llenado (prop `lead`, usada desde Solicitudes). Se generaliza a un pre-llenado sin `leadId` (una prueba no es una solicitud) y se añade el disparador por fila en `TrialsTable`, con elegibilidad = crédito vigente o vencido. Sin acción de servidor nueva, sin cambios de DB.

**Tech Stack:** Next.js 15 (App Router), React 19, TypeScript, Tailwind v4, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-30-inscribir-desde-prueba-design.md`

## Global Constraints

- Marca/tooling admin: usar `components/admin/ui/*`; tokens de superficie tool; no editar las clases base `.label`; secundario text `bone-quiet`.
- `npx eslint .` y `npm run build` deben pasar (exit 0); respetar los contract tests del admin.
- No crear `app/admin/layout.tsx`/`error.tsx`; no cambiar el flujo de Solicitudes (`lead` sigue igual, con su `leadId`).
- Alcance B: el botón aparece solo con crédito **vigente** o **vencido** (oculto en usado/anulado).
- El botón solo **abre** el diálogo pre-llenado; la inscripción la confirma el dueño con "Crear programa" (sin inscripción automática).

## Review Focus

- **Fila sin nombre** (crédito emitido a mano, `name === null`): el botón y el título deben caer al email, no mostrar "undefined". → cubierto en Task 2 (prefill usa `name ?? email`).
- **Persona ya inscrita desde otra vía mientras su crédito sigue vigente**: `createProgramAction` ya rechaza el crédito no disponible (`curso_credito_no_disponible`) y el diálogo muestra el error; no se añade camino nuevo. → sin test nuevo; comportamiento existente.
- **Crédito vencido**: el diálogo no aplica descuento (`applicableCredit` filtra por vigencia) y el total queda a precio lleno; el botón igual abre. → verificación manual en Task 2.

---

### Task 1: Predicado de elegibilidad `canEnrollFromTrialCredit`

**Files:**
- Modify: `src/domain/course/credit.ts`
- Test: `src/domain/course/credit.test.ts`

**Interfaces:**
- Produces: `canEnrollFromTrialCredit(state: TrialCreditState): boolean` — `true` para `"vigente"` y `"vencido"`, `false` para `"usado"` y `"anulado"`.

Nota: hoy coincide con `canExtendCredit`, pero expresa una intención distinta (ofrecer inscribir vs. ofrecer extender); se declara aparte para que cambiar una no arrastre la otra.

- [ ] **Step 1: Escribir el test que falla**

En `src/domain/course/credit.test.ts`, dentro de un `describe("canEnrollFromTrialCredit")`:

```ts
it("ofrece inscribir con crédito vigente o vencido, no con usado ni anulado", () => {
  expect(["vigente", "vencido", "usado", "anulado"].map((s) => canEnrollFromTrialCredit(s as never)))
    .toEqual([true, true, false, false]);
});
```

Añadir `canEnrollFromTrialCredit` al bloque de import desde `./credit`.

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run src/domain/course/credit.test.ts`
Expected: FAIL — `canEnrollFromTrialCredit is not a function` / import no resuelto.

- [ ] **Step 3: Implementar el predicado**

En `src/domain/course/credit.ts`, junto a `canExtendCredit`, exportar `canEnrollFromTrialCredit(state: TrialCreditState): boolean` que devuelve `state === "vigente" || state === "vencido"`, con un comentario de una línea.

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npx vitest run src/domain/course/credit.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/domain/course/credit.ts src/domain/course/credit.test.ts
git commit -m "feat(curso): predicado canEnrollFromTrialCredit (vigente|vencido)"
```

---

### Task 2: Botón "Inscribir" por fila + pre-llenado sin lead en el diálogo

**Files:**
- Modify: `app/admin/(panel)/curso/_components/NuevoProgramaDialog.tsx`
- Modify: `app/admin/(panel)/curso/_components/TrialsTable.tsx`

**Interfaces:**
- Consumes: `canEnrollFromTrialCredit` (Task 1); `createProgramAction`, `lookupTrialCreditAction` (existentes); `NuevoProgramaDialog` prop `trigger` (existente).
- Produces: `NuevoProgramaDialog` acepta una prop opcional nueva `prefill?: { name: string; email: string; plan?: string }` para abrirse pre-llenado **sin** emitir `leadId`.

- [ ] **Step 1: Generalizar el pre-llenado del diálogo**

En `NuevoProgramaDialog.tsx`:
- Añadir la prop `prefill?: { name: string; email: string; plan?: string }`.
- Derivar los valores iniciales de `lead ?? prefill` para: estado inicial de `plan` (`"duo"` si el origen lo pide, si no `"individual"`), `defaultValue` de `name1`/`email1`, y el título (`Inscribir a ${name}` cuando hay nombre).
- En el `onClick` del botón, disparar `buscarCredito(email)` cuando `lead?.email ?? prefill?.email` exista (hoy solo mira `lead?.email`).
- El `<input type="hidden" name="leadId">` se emite **solo** cuando hay `lead` (nunca con `prefill`).
- `phone1`/`phone2` y la segunda persona del dúo no reciben `prefill` (el teléfono lo rellena la búsqueda de ficha por email, como hoy).

Mantener el comportamiento de `lead` idéntico. Enfoque: `const source = lead ?? prefill ?? null;` y usar `source` para los `defaultValue`/título, pero conservar `lead` para el `leadId` y para el disparo en `onClick`.

- [ ] **Step 2: Añadir el disparador por fila en la tabla**

En `TrialsTable.tsx`:
- Convertir a client component si hace falta para montar el diálogo (hoy es server; el diálogo es `"use client"`). Pasar `prices` como prop desde `curso/page.tsx` (`PRECIOS`), ya que el diálogo lo necesita.
- Importar `canEnrollFromTrialCredit` y `NuevoProgramaDialog`.
- En la celda de acciones (junto a `ExtenderCreditoDialog`), cuando `canEnrollFromTrialCredit(state)` sea true, renderizar `<NuevoProgramaDialog prices={prices} prefill={{ name: r.name ?? r.email, email: r.email }} trigger={{ label: "Inscribir", variant: "secondary", size: "sm" }} />`.
- Actualizar `curso/page.tsx` para pasar `prices={PRECIOS}` a `<TrialsTable>`.

- [ ] **Step 3: Verificar tipos, lint y build**

Run: `npx eslint . && npm run build`
Expected: exit 0, sin errores de tipo. (Reiniciar `npm run dev` después del build si estaba corriendo.)

- [ ] **Step 4: Verificación manual en el navegador (local)**

Con `npm run dev`: en `/admin/curso`, en "Sesiones de prueba":
- Una fila vigente y una vencida muestran "Inscribir"; una usada y una anulada **no**.
- "Inscribir" abre el diálogo titulado "Inscribir a {nombre}", con nombre/email puestos; a los ~instantes la ficha completa el WhatsApp y, si el crédito está vigente, aparece "−$…" y el total con descuento. En una vencida, total a precio lleno, sin descuento.
- Cambiar a dúo pide la segunda persona; "Crear programa" crea el programa y redirige/actualiza el listado.

- [ ] **Step 5: Commit**

```bash
git add app/admin/\(panel\)/curso/_components/NuevoProgramaDialog.tsx app/admin/\(panel\)/curso/_components/TrialsTable.tsx "app/admin/(panel)/curso/page.tsx"
git commit -m "feat(curso): inscribir al curso desde una fila de la tabla de pruebas"
```
