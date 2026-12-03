# Regala el Curso de DJ — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vender el Curso de DJ como regalo de Navidad: una landing pública `/regala-dj` que capta al comprador, un certificado de regalo por correo, y soporte mínimo en el admin para emitir y canjear el regalo reusando el sistema de `course_credits`.

**Architecture:** El regalo es un `course_credits` nacido de una compra (no de una prueba), identificado por un **código** canjeable (`REGALO-XXXX`) en vez de por email. El dueño cierra el pago a mano (transferencia/link MP) y emite el regalo desde el admin, lo que dispara el certificado. Al canjear, se busca el crédito por código y se inscribe al alumno aplicando el crédito con el flujo de inscripción que ya existe. No hay checkout público ni webhook nuevos.

**Tech Stack:** Next.js 15 App Router, React 19, Tailwind v4, Supabase (Postgres RPCs), Resend (`dsShell`), vitest (unit + `*.itest.ts`).

**Spec:** `docs/superpowers/specs/2026-12-02-regala-curso-dj-design.md`

## Global Constraints

- **Migración:** nombre `20261202120000_regala_curso.sql` — DEBE ordenar después de `20261201120001_review_request.sql` (guard `scripts/check-migration-order.mjs`). Tras crearla: `npm run db:reset` → `npm run db:types`.
- **Oferta (valores exactos):** plan `individual`, `amount_clp = 249990`, vencimiento `2027-03-31` (fin del día, zona America/Santiago), **sin descuento, sin bonus**.
- **Código de regalo:** formato `REGALO-XXXX-XXXX-XXXX` (12 chars en 3 grupos de 4, alfabeto sin ambigüedad `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, sin `0/O/1/I` → ~59 bits). Generado con **CSPRNG** (`node:crypto` `randomInt`), nunca `Math.random` — es una credencial que da acceso a $249.990. Único en DB.
- **Email:** el certificado se renderiza con `dsShell` (`src/application/notifications/ds-email.ts`); TODO template exportado debe estar en la suite de `src/application/notifications/ds-emails.test.ts` (fuentes DS, assets https/PNG, ≤1 CTA naranja, sin efectivo).
- **Marca:** la landing usa el **Claude Design DS del curso** (Anton / Space Grotesk / Space Mono, Sirena solo como acento de acción). Esto requiere incluir `/regala-dj` en el allow-list de `lib/chrome-contract.test.ts` (mirror de cómo figura `/curso-dj`), si no el test falla por "DS spreading".
- **Curso IVA-exento:** usar `courseOrderAmounts` (net = total, tax = 0) para la orden del curso al canjear — igual que una inscripción normal.
- **Voz:** español de Chile. **Nunca ofrecer efectivo** en la copy.
- **Permisos admin:** **emitir** exige `course.billing` (acuña un crédito de $249.990); **canjear** exige `course.manage` — es el paso de resolución del código dentro del flujo de inscripción (que usa `course.manage`) y al canjear no se mueve dinero (ya se pagó en la compra). Vía `requirePermission`.
- **Verificación local-first:** probar todo contra Supabase local + Mailpit antes de PR.

## Review Focus

- **Código duplicado / colisión:** dos emisiones no pueden generar el mismo `code` → índice único + reintento en la generación. (Test en Task 2 y Task 3.)
- **Canje de un regalo ya usado o vencido:** canjear por un `code` con `consumed_order_id` o `expires_at` pasado debe fallar limpio, no inscribir gratis dos veces. (Test en Task 3.)
- **Código inexistente/mal formado al canjear:** lookup por un code basura devuelve "no encontrado", no 500. (Test en Task 3/5.)
- **Curso en pausa / flag:** `/api/regala/solicitudes` debe respetar el estado del producto igual que `/api/curso/solicitudes` (410 si no corresponde). (Test en Task 6.)
- **Honeypot/rate-limit del formulario público:** spam devuelve 200 idéntico al éxito; exceso devuelve 429. (Test en Task 6.)

---

### Task 1: Migración — columnas de regalo + RPC de emisión

**Files:**
- Create: `supabase/migrations/20261202120000_regala_curso.sql`
- Modify (generado): `src/infrastructure/db/database.types.ts` (vía `npm run db:types`)
- Test: `src/infrastructure/db/gift-credit.itest.ts`

**Interfaces:**
- Produces (SQL): columnas `course_credits.code text unique` (nullable) y `course_credits.gift jsonb` (nullable; `{ buyerEmail, buyerName, recipientName, message }`). RPC `issue_course_gift(p_code text, p_amount int, p_expires_at timestamptz, p_gift jsonb) returns course_credits` (inserta y devuelve la fila; `email` = `p_gift->>'buyerEmail'`, `source_reservation_id` null). Índice único parcial `course_credits_code_key on (code) where code is not null`.
- Un `code` presente marca el crédito como regalo; `source_reservation_id` presente lo marca como crédito de prueba (mutuamente excluyentes en la práctica).

- [ ] **Step 1: Write the failing itest** — en `gift-credit.itest.ts`: `issue_course_gift` inserta una fila con `amount_clp=249990`, `code` seteado, `gift` con los 4 campos, `consumed_order_id null`, `expires_at` = la fecha dada; y una segunda inserción con el MISMO `code` viola el único. (Mirror del estilo de `src/infrastructure/db/trial-credit.itest.ts`.)
- [ ] **Step 2: Run → fail** `npm run db:start` activo; `npx vitest run gift-credit.itest` → FAIL (función/columnas inexistentes).
- [ ] **Step 3: Escribir la migración** — `alter table course_credits add column code text, add column gift jsonb;` + índice único parcial + `create function issue_course_gift(...)` (mirror del `insert into course_credits (...)` de `20261007130000_trial_reservation_kind.sql`). `grant execute ... to service_role`.
- [ ] **Step 4: Aplicar + regenerar tipos** `npm run db:reset && npm run db:types`.
- [ ] **Step 5: Run → pass** `npx vitest run gift-credit.itest` → PASS; luego `npm run db:reset` (restaurar seed).
- [ ] **Step 6: Commit** `feat(regala): migración de regalo del curso (code + gift + issue_course_gift)`

---

### Task 2: Dominio — código y reglas del regalo

**Files:**
- Create: `src/domain/course/gift.ts`
- Test: `src/domain/course/gift.test.ts`

**Interfaces:**
- Produces: `generateGiftCode(randInt?: (max: number) => number): string` → `REGALO-XXXX-XXXX-XXXX` (CSPRNG `node:crypto` por defecto; `randInt` inyectable para tests deterministas). `GIFT_CODE_RE: RegExp` y `isGiftCode(s: string): boolean`. `GIFT_COURSE_AMOUNT_CLP = 249990`. `giftExpiry(): Date` → `2027-03-31T23:59:59-03:00` (constante de la oferta de Navidad 2026; documentar que es fija, no relativa).

- [ ] **Step 1: Write the failing test** — `generateGiftCode` cumple `GIFT_CODE_RE`, nunca usa `0O1I`, y con un `rand` fijo es determinista; `isGiftCode("REGALO-7K2M")===true`, `isGiftCode("regalo-x")===false`; `giftExpiry()` cae en 2027-03-31.
- [ ] **Step 2: Run → fail** `npx vitest run gift.test` → FAIL.
- [ ] **Step 3: Implementar `src/domain/course/gift.ts`** (funciones puras, sin IO).
- [ ] **Step 4: Run → pass** `npx vitest run gift.test` → PASS.
- [ ] **Step 5: Commit** `feat(regala): dominio del código de regalo`

---

### Task 3: Repo — emitir y buscar el regalo

**Files:**
- Modify: `src/infrastructure/db/course-repository.ts`
- Test: `src/infrastructure/db/gift-credit.itest.ts` (extiende Task 1)

**Interfaces:**
- Consumes: RPC `issue_course_gift` (Task 1); `generateGiftCode` (Task 2); `creditById` existente (mismo repo).
- Produces: `issueGift(input: { code: string; amountClp: number; expiresAt: Date; buyerEmail: string; buyerName: string; recipientName: string; message?: string }): Promise<CourseCredit & { code: string }>` (llama la RPC). `creditByCode(code: string): Promise<CourseCredit & { code: string; gift: GiftMeta } | null>`.

- [ ] **Step 1: Write the failing itest** — `issueGift(...)` devuelve la fila con su `code`; `creditByCode(code)` la encuentra; `creditByCode("REGALO-ZZZZ")` → null; un crédito con `consumed_order_id` seteado se refleja (para que la capa de canje lo rechace).
- [ ] **Step 2: Run → fail** `npx vitest run gift-credit.itest` → FAIL (métodos inexistentes).
- [ ] **Step 3: Implementar `issueGift` y `creditByCode`** en `course-repository.ts` (mirror de `issueTrialCredit`/`creditById`, ~líneas 550 y 823).
- [ ] **Step 4: Run → pass** `npx vitest run gift-credit.itest` → PASS; `npm run db:reset`.
- [ ] **Step 5: Commit** `feat(regala): repo issueGift + creditByCode`

---

### Task 4: Email — certificado de regalo

**Files:**
- Modify: `src/application/notifications/templates.ts`, `src/application/notifications/notification-service.ts`, `src/application/notifications/ds-emails.test.ts`
- Test: `ds-emails.test.ts` (contrato) + un test de contenido en `templates.test.ts`

**Interfaces:**
- Produces: `giftCertificate(input: { code: string; recipientName: string; buyerName: string; message?: string; expiresAt: Date; whatsappUrl: string }): { template: "giftCertificate"; subject: string; html: string; text: string }` (usa `dsShell`). `NotificationService.notifyGiftCertificate(input, toEmail): Promise<void>` (envía al comprador por defecto).

- [ ] **Step 1: Write the failing test** — en `ds-emails.test.ts` agregar `giftCertificate` a la suite de templates (debe pasar las reglas DS). En `templates.test.ts`: el `html` contiene el `code`, el `recipientName`, el `buyerName`, el mensaje, "31 de marzo de 2027" y exactamente un CTA (WhatsApp). Subject tipo "🎁 Te regalaron el Curso de DJ".
- [ ] **Step 2: Run → fail** `npx vitest run ds-emails templates` → FAIL (template faltante).
- [ ] **Step 3: Implementar `giftCertificate` + `notifyGiftCertificate`** (mirror de `courseEnrollmentPending` ~:1568 y `notifyCoursePaymentLink` ~:912). Copy del certificado = la del mock aprobado.
- [ ] **Step 4: Run → pass** `npx vitest run ds-emails templates` → PASS. Vista en Mailpit: `EMAIL_PREVIEW=1 npx vitest run email-preview`.
- [ ] **Step 5: Commit** `feat(regala): certificado de regalo por correo`

---

### Task 5: Admin — emitir y canjear el regalo

**Files:**
- Modify: `app/admin/(panel)/curso/actions.ts`, `app/admin/(panel)/curso/page.tsx`, `_components/` (nuevo `EmitirRegaloDialog.tsx`), y el lookup del `NuevoProgramaDialog.tsx` para aceptar código.
- Test: `app/admin/(panel)/curso/gift-actions.test.ts` (o itest del repo si la lógica vive ahí)

**Interfaces:**
- Consumes: `courseRepository().issueGift` + `creditByCode` (Task 3); `notifyGiftCertificate` (Task 4); `generateGiftCode`/`GIFT_COURSE_AMOUNT_CLP`/`giftExpiry` (Task 2); `lookupTrialCreditAction`/`createProgramAction` existentes (reuso del canje).
- Produces: `issueGiftAction(form)` (`"use server"`, `requirePermission("course.billing")`): genera código, `issueGift(...)`, dispara el certificado, devuelve el `code`. El **canje** reusa el flujo existente: `redeemGiftByCodeAction(code)` resuelve el crédito por código (vía `creditByCode`, rechazando usado/vencido) y devuelve `{ creditId, applicableAmount }` para que `NuevoProgramaDialog` lo pase como `creditId` a `createProgramAction`.

- [ ] **Step 1: Write the failing test** — `redeemGiftByCodeAction` rechaza un código inexistente, uno ya consumido y uno vencido (devuelve error tipado), y acepta uno vigente devolviendo su `creditId`. `issueGiftAction` exige `course.billing`.
- [ ] **Step 2: Run → fail** `npx vitest run gift-actions` → FAIL.
- [ ] **Step 3: Implementar las acciones + UI** — `EmitirRegaloDialog` (comprador, quien recibe, mensaje) llama `issueGiftAction`; el `NuevoProgramaDialog` acepta "canjear por código" (reusa la ruta de crédito existente). Mirror de `issueTrialCreditAction` (:496) y `lookupTrialCreditAction` (:559).
- [ ] **Step 4: Run → pass** `npx vitest run gift-actions` → PASS. Prueba manual local: emitir → ver certificado en Mailpit → canjear → inscripción con crédito aplicado.
- [ ] **Step 5: Commit** `feat(regala): admin emitir + canjear regalo`

---

### Task 6: Landing `/regala-dj` + API de solicitud

**Files:**
- Create: `app/(marketing)/regala-dj/page.tsx`, `app/(marketing)/regala-dj/_components/RegaloForm.tsx`, `app/(marketing)/regala-dj/opengraph-image.tsx` (+ twitter), `app/api/regala/solicitudes/route.ts`, `src/domain/gift/lead.ts` (parser, mirror de `src/domain/course/lead.ts`)
- Modify: `lib/chrome-contract.test.ts` (añadir `/regala-dj` al allow-list del DS), `app/sitemap.ts`
- Test: `src/domain/gift/lead.test.ts`, `app/api/regala/solicitudes/route.test.ts`

**Interfaces:**
- Consumes: `leadService().capture` + `notificationService().notifyOwner...` (patrón de `/api/curso/solicitudes`); `rateLimiter`.
- Produces: `POST /api/regala/solicitudes` → crea un lead `source: "regalo"` + aviso al dueño; 200 en honeypot, 429 en exceso. `parseGiftLead(body)` con `{ buyerName, buyerEmail, buyerPhone, recipientName?, message? }`.

- [ ] **Step 1: Write the failing tests** — `parseGiftLead` valida/normaliza y detecta honeypot; `route.test.ts`: body válido → 200 + capture llamado; honeypot → 200 sin capture; sobre el límite → 429. (Mirror de la lógica de `app/api/curso/solicitudes/route.ts`.)
- [ ] **Step 2: Run → fail** `npx vitest run gift/lead route` → FAIL.
- [ ] **Step 3: Implementar parser, route, página y formulario** — la página con el **DS del curso** (secciones: hero, qué es, 3 pasos, precio $249.990, vigencia, FAQ corta), metadata/OG propia; añadir `/regala-dj` al allow-list de `lib/chrome-contract.test.ts` y a `sitemap.ts`.
- [ ] **Step 4: Run → pass** `npx vitest run gift route` → PASS; `npx eslint .` y `npm run build` en verde. Revisar la página en `npm run dev`.
- [ ] **Step 5: Commit** `feat(regala): landing /regala-dj + solicitud de regalo`

---

## Cierre

- [ ] `npx eslint .` y `npm run build` pasan (exit 0).
- [ ] Verificación local completa: emitir regalo → certificado en Mailpit → canjear por código → inscripción con crédito aplicado y boleta correcta.
- [ ] PR en una rama `feat/regala-curso-dj`; la migración gatilla el gate de migración de prod (aprobación del dueño al mergear).

## Self-review notes
- Cobertura spec: landing (T6), certificado (T4), emitir/canjear (T5/T3/T1), código+vigencia (T2), reuso de course_credits (T1/T3). ✔
- Tipos: `code`/`creditByCode`/`issueGift`/`giftCertificate` consistentes entre T1–T5. ✔
- Review Focus: colisión de código (T1/T2/T3), doble canje/vencido (T3/T5), code basura (T3/T5), pausa del producto (T6), honeypot/rate-limit (T6). ✔
