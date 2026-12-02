# Horas de práctica otorgadas — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un control en la ficha del alumno (`/admin/curso/inscripciones/[id]`) para sumar —y corregir a la baja— horas de práctica libre, con un motivo que se guarda en un catálogo que crece y queda registrado; el alumno recibe un correo solo al sumar.

**Architecture:** Enfoque A del diseño: dos tablas nuevas (`course_practice_reasons` catálogo, `course_practice_grants` registro) y un RPC atómico `adjust_practice_hours` (delta con signo, `FOR UPDATE`) que dedup el motivo por slug y ajusta `course_enrollments.practice_hours_total`. El puerto/repositorio exponen `adjustPracticeHours` y `listPracticeReasons`; una server action en `course.billing` los usa, con aviso por correo best-effort solo al sumar; la UI es un diálogo en la tarjeta "Práctica libre".

**Tech Stack:** Next.js 15 (App Router), React 19, Supabase (Postgres, migraciones en `supabase/migrations/`), Vitest (unit + `*.itest.ts`), TypeScript.

**Spec:** `docs/superpowers/specs/2026-12-01-horas-practica-otorgadas-design.md`

## Global Constraints

- `practice_hours_total` sigue siendo **horas enteras** (int2); se otorga/quita en horas enteras.
- Tope del saldo total subido a **40**; máximo **±12 por operación** (lo impone el RPC).
- Toda mutación del saldo pasa por el **RPC atómico** `adjust_practice_hours` con `FOR UPDATE`; `revoke all ... from public, anon, authenticated`.
- Solo inscripción con `status = 'pagada'` tiene práctica; el RPC y la acción lo exigen.
- Permiso **`course.billing`** para la acción y para mostrar el botón; la página se sigue viendo con `course.manage`.
- Correo al alumno **solo cuando `delta > 0`**; un ajuste a la baja no avisa.
- El correo usa `dsShell` y **debe estar en la suite de `ds-emails.test.ts`**; copy español de Chile, sin efectivo, assets https PNG. El copy **no** promete auto-agendar (coordina por WhatsApp).
- Dedup del motivo por slug: `lower` + `trim` + espacios colapsados.
- Migración con timestamp que ordene **después de `20261109120000`** (usar `20261201120000`).
- `npm ci` antes de `npm run db:types`; `npx eslint .` y `npm run build` deben pasar (exit 0); `npm run db:reset` después de correr itests.
- Despliegue en dos PRs: **PR 1 = solo Task 1 (migración)** → aprobar migración de prod → **PR 2 = Tasks 2–6 (código)**.

## Review Focus

- Delta que dejaría el total por debajo de las horas ya redimidas → `practica_bajo_lo_usado` (Task 1, itest con `redeemed > 0`).
- Motivo "duplicado" por mayúsculas/espacios/tildes → mismo slug, no crea fila nueva (Task 1, itest de dedup).
- Inscripción no pagada (p. ej. `reservada`) → `practica_no_elegible` (Task 1, itest).
- `delta = 0` o `|delta| > 12` o motivo vacío → `practica_horas_invalidas` / `practica_motivo_vacio` (Task 1 itest + Task 2 unit).
- Correo: singular/plural de "hora/horas" en `hoursLeft` y que solo se arma al sumar (Task 4, test).

---

### Task 1: Migración — tablas, RPC y tope

**Files:**
- Create: `supabase/migrations/20261201120000_horas_practica_otorgadas.sql`
- Modify: `src/infrastructure/db/database.types.ts` (regenerado por `npm run db:types`)
- Test: `src/infrastructure/db/course-practice-grants.itest.ts`

**Interfaces:**
- Consumes: tablas `course_enrollments`, `course_practice_redemptions` existentes.
- Produces: tablas `course_practice_reasons(id, label, slug unique, builtin, archived_at, created_at)`, `course_practice_grants(id, enrollment_id, reason_id, reason_label, hours int2 [signed], created_by, created_at)`; función `adjust_practice_hours(p_enrollment uuid, p_delta int2, p_reason text, p_created_by text) returns jsonb` (`{ total, delta }`), que lanza `practica_horas_invalidas | practica_motivo_vacio | practica_no_elegible | practica_tope | practica_bajo_lo_usado`.

- [ ] **Step 1: Escribir la migración** en el archivo nuevo. Seguir el DDL + RPC del spec (sección "El cómo → Datos" y "RPC `adjust_practice_hours`"): subir el check de `practice_hours_total` a `between 0 and 40` (obtener el nombre real del check con `\d course_enrollments`), crear ambas tablas con RLS + grant a `service_role`, sembrar los dos motivos builtin, y crear `adjust_practice_hours` con `FOR UPDATE`, upsert del motivo por slug y las cinco guardas. `revoke all ... from public, anon, authenticated`.

- [ ] **Step 2: Aplicar y regenerar tipos**

Run: `npm run db:reset && npm ci && npm run db:types`
Expected: aplica sin error; `database.types.ts` incluye `course_practice_reasons` y `course_practice_grants`.

- [ ] **Step 3: Escribir el itest** `course-practice-grants.itest.ts` llamando al RPC directo por el cliente supabase (patrón de los otros itests de RPC). Casos:

```
adjust_practice_hours
  - delta +3 sobre una inscripción pagada → total sube 3, inserta grant con hours=3 y reason_label snapshot
  - delta -2 → total baja 2 (nunca por debajo de redeemed)
  - motivo "Compensación " (con espacios/мayúsc) reutiliza el builtin: course_practice_reasons no gana fila
  - motivo libre nuevo → inserta una fila en course_practice_reasons y aparece en un segundo adjust
  - inscripción 'reservada' → error practica_no_elegible
  - delta 0 y delta 13 → error practica_horas_invalidas
  - motivo "" → error practica_motivo_vacio
  - con redeemed=2 y total=3, delta -2 (quedaría 1 < 2) → error practica_bajo_lo_usado
  - total 39, delta +12 (quedaría 51 > 40) → error practica_tope
```

- [ ] **Step 4: Correr el itest** — falla primero si la migración no estaba aplicada, luego pasa.

Run: `npm run db:reset && npm run test:integration -- course-practice-grants`
Expected: PASS. Después `npm run db:reset` para restaurar el seed.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261201120000_horas_practica_otorgadas.sql src/infrastructure/db/database.types.ts src/infrastructure/db/course-practice-grants.itest.ts
git commit -m "feat(curso): migración de horas de práctica otorgadas (tablas + RPC adjust_practice_hours)"
```

> **PR 1 termina acá.** Mergear, que el dueño apruebe la migración de prod, y recién entonces seguir con Task 2.

---

### Task 2: Helpers de dominio (delta y validación)

**Files:**
- Modify: `src/domain/course/practice.ts`
- Test: `src/domain/course/practice.test.ts`

**Interfaces:**
- Produces: `isPracticeAdjustHours(n: number): boolean` (entero 1..12); `signedDelta(direction: "sumar" | "quitar", hours: number): number` (negativo si "quitar"); `PRACTICE_GRANT_MAX = 12`.

- [ ] **Step 1: Escribir los tests** en `practice.test.ts`:

```
isPracticeAdjustHours: 1 y 12 true; 0, 13, 1.5, NaN false
signedDelta: ("sumar",3)=3; ("quitar",3)=-3
```

- [ ] **Step 2: Correr y ver fallar** — `npx vitest run src/domain/course/practice.test.ts` → FAIL (no definidos).

- [ ] **Step 3: Implementar** `isPracticeAdjustHours`, `signedDelta` y `PRACTICE_GRANT_MAX` en `practice.ts` (puro, sin UI).

- [ ] **Step 4: Correr y ver pasar** — mismo comando → PASS.

- [ ] **Step 5: Commit**

```bash
git add src/domain/course/practice.ts src/domain/course/practice.test.ts
git commit -m "feat(curso): helpers de ajuste de horas de práctica (delta con signo + validación)"
```

---

### Task 3: Puerto + repositorio

**Files:**
- Modify: `src/application/ports/course.ts` (interfaz `CourseRepository`)
- Modify: `src/infrastructure/db/course-repository.ts`
- Test: `src/infrastructure/db/course-practice-grants.itest.ts` (ampliar el de Task 1)

**Interfaces:**
- Consumes: RPC `adjust_practice_hours` (Task 1).
- Produces: `adjustPracticeHours(enrollmentId: string, input: { delta: number; reason: string; createdBy: string | null }): Promise<{ total: number }>`; `listPracticeReasons(): Promise<{ id: string; label: string }[]>` (no archivados; builtin primero, luego por `created_at`).

- [ ] **Step 1: Escribir el test** (ampliar el itest): a través del repo, `adjustPracticeHours(enroll, { delta: 3, reason: "Compensación", createdBy: null })` sube el total a +3; `listPracticeReasons()` incluye los dos builtin y cualquiera agregado.

- [ ] **Step 2: Correr y ver fallar** — `npm run db:reset && npm run test:integration -- course-practice-grants` → FAIL (métodos no existen).

- [ ] **Step 3: Implementar** ambos métodos en `course-repository.ts` (RPC + `select` sobre `course_practice_reasons`), y declararlos en el puerto `CourseRepository`. Mapear el jsonb `{ total }`.

- [ ] **Step 4: Correr y ver pasar** — mismo comando → PASS. Luego `npm run db:reset`.

- [ ] **Step 5: Commit**

```bash
git add src/application/ports/course.ts src/infrastructure/db/course-repository.ts src/infrastructure/db/course-practice-grants.itest.ts
git commit -m "feat(curso): repo adjustPracticeHours + listPracticeReasons"
```

---

### Task 4: Correo — plantilla y notificación

**Files:**
- Modify: `src/application/notifications/templates.ts` (nuevo `practiceGranted`)
- Modify: `src/application/notifications/notification-service.ts` (nuevo `notifyPracticeGranted`)
- Modify: `src/application/notifications/ds-emails.test.ts` (agregar a la suite)
- Test: `src/application/notifications/notification-service.*.test.ts` (nuevo caso)

**Interfaces:**
- Consumes: `dsShell`, piezas de `ds-email.ts`, `courseCtx()` del servicio, patrón de `practiceBooked`/`practiceReleased`.
- Produces: `practiceGranted(v: { name: string | null; hours: number; hoursLeft: number }, ctx: CourseCtx): EmailContent` (`template: "practiceGranted"`); `notifyPracticeGranted(input: { name: string | null; email: string | null; hours: number; hoursLeft: number }): Promise<boolean>`.

- [ ] **Step 1: Escribir los tests.**
  - En `ds-emails.test.ts`, agregar al array de casos: `["practiceGranted", () => practiceGranted({ name: "Ana", hours: 3, hoursLeft: 5 }, course)]` (la suite ya valida DS: fuentes, https/PNG, un solo CTA naranja, sin efectivo).
  - Nuevo test de servicio `notifyPracticeGranted`: con `email: null` devuelve `false` y no manda; con email, manda y el asunto/cuerpo dicen "3 horas" y "te quedan 5 horas" (plural), y con `hours: 1`/`hoursLeft: 1` dice "1 hora"/"te queda 1 hora" (singular).

- [ ] **Step 2: Correr y ver fallar** — `npx vitest run ds-emails notification-service` → FAIL.

- [ ] **Step 3: Implementar.**
  - `practiceGranted` en `templates.ts`, espejando `practiceBooked`: `status: ["Sumadas", "ok"]`, `eyebrow: "Curso de DJ · práctica libre"`, título "Sumamos horas a tu práctica", cuerpo con ficha (Sumamos `+N h` accent ok / Disponibles `X h`), callout "Cómo agendarlas" (coordina por WhatsApp, entra solo con código 10 min antes — **no** auto-agendar), cierre con `practiceLeftLine`, `cta("Escríbenos por WhatsApp", ctx.whatsappUrl)`, `ghosts([["Ver mi curso", ctx.courseUrl]])`, `footer: courseFooter(ctx)`. Asunto `Sumamos ${N} ${hora/horas} a tu práctica libre`; preheader `+${N} h de práctica · ${quedan}`.
  - `notifyPracticeGranted` en `notification-service.ts`, espejando `notifyPractice("booked")` pero sin `.ics`: `if (!input.email) return false`, `const ctx = this.courseCtx()`, `this.mailer.send({ to, ...practiceGranted({...}, ctx) })`.

- [ ] **Step 4: Correr y ver pasar** — mismo comando → PASS. Previsualizar opcional: `EMAIL_PREVIEW=1 npx vitest run email-preview` (requiere `db:start`).

- [ ] **Step 5: Commit**

```bash
git add src/application/notifications/templates.ts src/application/notifications/notification-service.ts src/application/notifications/ds-emails.test.ts src/application/notifications/notification-service.practice-granted.test.ts
git commit -m "feat(curso): correo practiceGranted + notifyPracticeGranted"
```

---

### Task 5: Server action

**Files:**
- Modify: `app/admin/(panel)/curso/actions.ts`
- Test: `app/admin/(panel)/curso/adjust-practice-error.test.ts` (helper puro de mensajes)

**Interfaces:**
- Consumes: `courseRepository().adjustPracticeHours` (Task 3), `signedDelta`/`isPracticeAdjustHours` (Task 2), `notificationService().notifyPracticeGranted` (Task 4), `requirePermission`, `str`/`num`, `run`, `practiceLeft`.
- Produces: `adjustPracticeHoursAction(prev: ActionResult | null, fd: FormData): Promise<ActionResult>`; helper puro `adjustPracticeErrorMessage(raw: string): string`.

- [ ] **Step 1: Escribir el test** del helper de mensajes:

```
adjustPracticeErrorMessage:
  practica_tope → incluye "40"
  practica_bajo_lo_usado → menciona "ya usó"
  practica_no_elegible → menciona "pagada"
  por defecto → mensaje genérico seguro (no filtra el raw)
```

- [ ] **Step 2: Correr y ver fallar** — `npx vitest run adjust-practice-error` → FAIL.

- [ ] **Step 3: Implementar** `adjustPracticeHoursAction` + `adjustPracticeErrorMessage` en `actions.ts`, espejando `redeemPracticeAction`:
  - `run(async () => { await requirePermission("course.billing"); ... })`.
  - `enrollmentId = str(fd,"enrollmentId")`; `direction = str(fd,"direction")` ("sumar"|"quitar"); `hours = num(fd,"hours")`; `reason = required(fd,"reason","motivo")`.
  - validar `isPracticeAdjustHours(hours)`; `const delta = signedDelta(direction, hours)`.
  - `const subject = str(fd,"createdBy")`… en realidad `createdBy` sale de `currentClaims()` (ver cómo lo hace el archivo) — pasar el subject/email del admin.
  - `try { await courseRepository().adjustPracticeHours(enrollmentId, { delta, reason, createdBy }); } catch (e) { throw new Error(adjustPracticeErrorMessage(...)); }`.
  - best-effort y **solo si `delta > 0`**: `practiceLeft(enrollmentId).then((p) => p && notificationService().notifyPracticeGranted({ name, email, hours, hoursLeft: p.left })).catch(console.error)`.
  - `revalidatePath('/admin/curso/inscripciones/' + enrollmentId)` (+ `/admin/curso`).

- [ ] **Step 4: Correr y ver pasar** — mismo comando → PASS.

- [ ] **Step 5: Commit**

```bash
git add app/admin/(panel)/curso/actions.ts app/admin/(panel)/curso/adjust-practice-error.test.ts
git commit -m "feat(curso): action adjustPracticeHours (course.billing, aviso solo al sumar)"
```

---

### Task 6: UI — diálogo en la tarjeta Práctica libre

**Files:**
- Create: `app/admin/(panel)/curso/inscripciones/[id]/_components/AjustarPracticaDialog.tsx`
- Modify: `app/admin/(panel)/curso/inscripciones/[id]/_components/Practica.tsx`
- Modify: `app/admin/(panel)/curso/inscripciones/[id]/page.tsx`

**Interfaces:**
- Consumes: `adjustPracticeHoursAction` (Task 5), `listPracticeReasons` (Task 3), `can` de `require-admin`, patrón de `ExtenderCreditoDialog`.
- Produces: tarjeta con botón "Ajustar horas" que abre el diálogo.

- [ ] **Step 1: Crear `AjustarPracticaDialog.tsx`** (client), espejando `ExtenderCreditoDialog`: botón "Ajustar horas" → `Dialog` + `ActionForm action={adjustPracticeHoursAction}` con hidden `enrollmentId`; radio **Sumar** (default) / **Quitar** → campo `direction`; `Field "Horas"` `<Input type=number min=1 max=12 step=1 required>`; `Field "Motivo"` `<select>` con `reasons` + opción "Otro…" que revela un `<Input name=... maxLength=80>`; el form envía un único `reason` (label elegido o texto libre). SubmitButton "Guardar". Recibe props `enrollmentId`, `reasons`.

- [ ] **Step 2: Cablear en `Practica.tsx`** — recibir `reasons` y `canGrant`; renderizar `<AjustarPracticaDialog>` **fijo en el pie de la tarjeta, fuera de la rama `libres >= 1`**, solo si `canGrant`.

- [ ] **Step 3: Cablear en `page.tsx`** — en el `Promise.all` agregar `repo.listPracticeReasons()`; calcular `canGrant = await can("course.billing")`; pasarlos a `<Practica reasons={...} canGrant={...}>`.

- [ ] **Step 4: Verificar build y lint**

Run: `npx eslint . && npm run build`
Expected: ambos exit 0.

- [ ] **Step 5: Verificación manual (local)** — `npm run db:start` + `npm run dev`, loguear al admin (receta en memoria), abrir una inscripción pagada: el botón "Ajustar horas" aparece con saldo 0; sumar 3 con un motivo libre nuevo sube el medidor y manda el correo a Mailpit (54424); el motivo nuevo reaparece en el `<select>`; quitar 2 baja el saldo y no manda correo; quitar más de lo disponible muestra el mensaje `practica_bajo_lo_usado`. `npm run db:reset` al terminar.

- [ ] **Step 6: Commit**

```bash
git add "app/admin/(panel)/curso/inscripciones/[id]/_components/AjustarPracticaDialog.tsx" "app/admin/(panel)/curso/inscripciones/[id]/_components/Practica.tsx" "app/admin/(panel)/curso/inscripciones/[id]/page.tsx"
git commit -m "feat(curso): botón Ajustar horas de práctica en la ficha del alumno"
```

> **PR 2** = Tasks 2–6.
