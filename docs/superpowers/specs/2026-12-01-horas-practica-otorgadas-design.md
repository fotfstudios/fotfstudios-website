# Otorgar horas de práctica libre desde el admin — diseño

Fecha: 2026-12-01 · Enfoque elegido: **A** (catálogo de motivos + registro de otorgamientos).

## Intención y por qué

Hoy la práctica libre de un alumno del curso de iniciación es un saldo fijo
que nace con la inscripción (`course_enrollments.practice_hours_total`, horas
enteras) y solo baja al agendar. El dueño necesita **sumar horas libres a mano**
desde la pantalla del alumno (`/admin/curso/inscripciones/[id]`, tarjeta
**Práctica libre**) por razones operativas: el alumno necesita practicar más,
compensación por un problema, u otras que vayan surgiendo.

Cada otorgamiento lleva un **motivo**. Los motivos son una lista que **crece
sola**: arranca con unos fijos y, cuando el dueño escribe uno libre nuevo, ese
texto queda guardado y reaparece como opción fija la próxima vez que se asignen
horas — a cualquier alumno, no solo a ese.

## Objetivos

- Botón "Sumar horas" en la tarjeta Práctica libre de una inscripción **pagada**.
- Elegir cuántas horas (enteras) y un motivo: de una lista de motivos, o uno
  libre nuevo.
- Un motivo libre nuevo se persiste y pasa a estar en la lista para la próxima vez.
- **Corregir/revertir** un ajuste: el dueño puede también BAJAR el saldo (p. ej.
  deshacer un dedazo), nunca por debajo de las horas ya usadas. Misma tabla, mismo
  motivo, delta negativo.
- Queda registrado quién ajustó, el delta (±horas), el motivo y cuándo.
- El alumno recibe un correo corto cuando se le **suman** horas (los ajustes a la
  baja son correcciones internas y no le avisan — ver "Mi decisión").
- El saldo mostrado (medidor) y lo disponible para agendar reflejan el nuevo total.
- Exige el permiso **`course.billing`** (sumar/quitar horas crea o retira valor,
  como una compensación), no `course.manage`.

## No-objetivos

- No cambiar cómo se **gasta** la práctica (agendar/mover/cancelar siguen igual,
  en medias horas).
- No pantalla de administración de motivos (renombrar/retirar en una UI). La
  tabla queda lista para curarla, pero sin UI por ahora.
- No listar el historial de otorgamientos en la ficha (los datos quedan; la UI
  es un agregado posible más adelante, fuera de alcance).
- No tocar puntos/Beatcoins ni la vigencia publicada en /terminos.

## Anti-objetivos (qué sería un fracaso aunque “funcione”)

- Mutar `practice_hours_total` con un `update` suelto fuera de un RPC atómico:
  rompería el patrón del repo (todo canje/ liberación de saldo es transaccional
  con `FOR UPDATE`) y abriría carreras con `redeem_practice_hours`.
- Duplicar motivos: "Compensación", "compensación " y "Compensación." como tres
  entradas distintas en la lista.
- Reescribir el historial al renombrar/retirar un motivo (por eso el grant
  guarda el texto del motivo como snapshot).

## Restricciones encontradas (en el código de hoy)

1. **Tope duro de 12 h.** `course_enrollments.practice_hours_total int2 ...
   check (practice_hours_total between 0 and 12)` (migración
   `20260824180000_curso_practica.sql`). El curso hoy incluye 6
   (`COURSE_PROGRAM.practiceHours`). Una compensación grande chocaría con 12.
   → **Se sube el tope** (ver "Mi decisión" abajo).
2. **El total es en horas enteras.** `practica_medias_horas`
   (`20261026120000`) pasó `practice_hours_redeemed` y `redemptions.hours` a
   `numeric(3,1)` (medias horas), pero dejó `practice_hours_total` y
   `practice_hours_per_seat` en **int2 a propósito**: “lo que se incluye no
   cambia, solo cómo se gasta”. → **Otorgar es en horas enteras.**
3. **Solo inscripción `pagada` tiene práctica.** `redeem_practice_hours` exige
   `status = 'pagada'`. El botón y el RPC de otorgar hacen lo mismo. (La tarjeta
   Práctica libre ya se renderiza solo si `status === "pagada"`.)
4. **Vigencia por generación.** Las horas no tienen vencimiento propio; heredan
   `course_practice_valid_until(generation_id)` (hoy NULL = sin vencimiento).
   Las horas otorgadas **heredan la misma ventana** — no se les inventa una.
5. **Patrón de mutación.** RPC plpgsql `set search_path`, guardas que lanzan
   excepciones con nombre en clave (`practica_*`), `revoke ... from public, anon,
   authenticated`. Precedentes: `set_course_credit_expiry`, `redeem_practice_hours`.
6. **No hay dónde guardar un motivo de ajuste de práctica.** `booking_events` es
   por-reserva; un otorgamiento no es una reserva. Por eso el registro vive en su
   propia tabla (ella misma es la auditoría).
7. **Correos.** Todas las plantillas usan `dsShell` y `ds-emails.test.ts` exige
   que **toda** plantilla exportada esté en su suite. `notifyPractice` actual es
   "booked"/"released" atado a una reserva + `.ics`; otorgar no es una reserva, así
   que es **una plantilla nueva** + método nuevo de notificación.

## Enfoques considerados

- **A (elegido) — catálogo + registro.** Tabla `course_practice_reasons` (los
  motivos; sembrada con los fijos; cada motivo libre nuevo se inserta, dedup por
  slug normalizado) y tabla `course_practice_grants` (cada otorgamiento:
  inscripción, horas, motivo, snapshot del texto, quién, cuándo). El combo se
  arma leyendo el catálogo. Modela literal el pedido (“el motivo libre pasa a ser
  uno fijo”) y encaja con el estilo del repo (tablas explícitas + RPC + auditoría).
- **B — una sola tabla; el combo sale de `DISTINCT` de motivos usados.** Más
  simple (una tabla), pero los fijos viven en código, no se pueden curar motivos,
  y el `DISTINCT` corre sobre un log que crece. Descartada por el dueño.
- **Ledger puro (rechazada).** Convertir total/redeemed en un libro mayor de
  asientos. La migración original dice explícito que esto es una *entitlement* con
  contadores, no un ledger; refactor grande y riesgoso sin beneficio para el pedido.

## El cómo (decidido)

### Datos (migración nueva, `supabase/migrations/<ts>_horas_practica_otorgadas.sql`)

```sql
-- Sube el tope del saldo total (ver "Mi decisión" para el número).
alter table course_enrollments
  drop constraint course_enrollments_practice_bounds,              -- redeemed ≤ total
  drop constraint ...practice_hours_total_check,                    -- nombre real vía \d
  add  constraint course_enrollments_practice_total_bounds
       check (practice_hours_total between 0 and 40),
  add  constraint course_enrollments_practice_bounds
       check (practice_hours_redeemed between 0 and practice_hours_total);

-- Catálogo de motivos (crece solo).
create table course_practice_reasons (
  id          uuid primary key default gen_random_uuid(),
  label       text not null,
  slug        text not null unique,          -- normalizado: lower, trim, espacios colapsados
  builtin     boolean not null default false,
  archived_at timestamptz,                   -- para retirar sin borrar (sin UI por ahora)
  created_at  timestamptz not null default now()
);
-- Semillas (builtin = true): los fijos iniciales.
insert into course_practice_reasons (label, slug, builtin) values
  ('Necesita más práctica', 'necesita mas practica', true),
  ('Compensación por un problema', 'compensacion por un problema', true);

-- Registro de ajustes (auditoría). `hours` es un DELTA con signo: positivo suma,
-- negativo corrige/quita. El check es ancho (-40..40, ≠0) a prueba de dedazos; el
-- tope real por operación (±12) y los límites del saldo los impone el RPC.
create table course_practice_grants (
  id            uuid primary key default gen_random_uuid(),
  enrollment_id uuid not null references course_enrollments (id) on delete cascade,
  reason_id     uuid not null references course_practice_reasons (id),
  reason_label  text not null,               -- snapshot: renombrar/retirar no reescribe historia
  hours         int2 not null check (hours between -40 and 40 and hours <> 0),
  created_by    text,                         -- subject/email del admin
  created_at    timestamptz not null default now()
);
create index course_practice_grants_enrollment_idx
  on course_practice_grants (enrollment_id, created_at desc);

alter table course_practice_reasons enable row level security;  -- sin policies: solo service-role
alter table course_practice_grants  enable row level security;
grant all privileges on course_practice_reasons to service_role;
grant all privileges on course_practice_grants  to service_role;
```

El slug lo calcula el RPC (no la app), para que el dedup sea una sola
definición. Normalización: `lower(trim(...))` + colapsar espacios internos.
(Decisión del builder: si además conviene sacar tildes para dedup, hacerlo en
el slug y documentarlo; el `label` conserva el texto tal cual lo escribió el dueño.)

### RPC `adjust_practice_hours`

Un solo RPC para sumar y para corregir: `p_delta` positivo suma, negativo quita.

```sql
create function adjust_practice_hours(
  p_enrollment  uuid,
  p_delta       int2,          -- + suma, − corrige; |p_delta| ≤ 12 por operación
  p_reason      text,          -- el label elegido o el libre nuevo; el RPC dedup por slug
  p_created_by  text default null
) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare v_total int2; v_used numeric; v_slug text; v_reason uuid; v_label text; v_new int2;
begin
  if p_delta is null or p_delta = 0 or abs(p_delta) > 12 then raise exception 'practica_horas_invalidas'; end if;
  v_label := trim(p_reason);
  if v_label = '' then raise exception 'practica_motivo_vacio'; end if;
  v_slug := regexp_replace(lower(v_label), '\s+', ' ', 'g');  -- (+ tildes si se decide)

  -- upsert del motivo (dedup por slug); devuelve el id exista o no.
  insert into course_practice_reasons (label, slug) values (v_label, v_slug)
    on conflict (slug) do update set slug = excluded.slug   -- no-op que fuerza el returning
    returning id into v_reason;

  -- FOR UPDATE serializa "ver saldo y ajustarlo", igual que el canje.
  select practice_hours_total, practice_hours_redeemed into v_total, v_used
    from course_enrollments where id = p_enrollment and status = 'pagada' for update;
  if v_total is null then raise exception 'practica_no_elegible'; end if;
  v_new := v_total + p_delta;
  if v_new > 40 then raise exception 'practica_tope'; end if;                 -- mismo número que el check
  if v_new < v_used then raise exception 'practica_bajo_lo_usado'; end if;    -- no quitar lo ya usado (ni bajar de 0)

  update course_enrollments set practice_hours_total = v_new where id = p_enrollment;
  insert into course_practice_grants (enrollment_id, reason_id, reason_label, hours, created_by)
    values (p_enrollment, v_reason, v_label, p_delta, p_created_by);

  return jsonb_build_object('total', v_new, 'delta', p_delta);
end;
$$;
revoke all on function adjust_practice_hours(uuid, int2, text, text) from public, anon, authenticated;
```

`practica_bajo_lo_usado` cubre dos casos de una: no bajar por debajo de las horas
ya redimidas, y por lo tanto nunca por debajo de 0 (`redeemed ≥ 0`). `v_used` es
`numeric(3,1)` (medias horas) y `v_new` entero: la comparación es válida.

Nota: `on conflict do update set slug = excluded.slug` es un no-op deliberado
para que un motivo ya existente también devuelva su `id` por `returning` (un
`do nothing` no devuelve fila en conflicto). El builder puede preferir
`insert ... on conflict do nothing` + `select id ... where slug = v_slug`; ambos
valen, elegir el más legible.

### Puertos y repositorio

- `src/application/ports/course.ts`: agregar al puerto `CourseRepository`
  - `adjustPracticeHours(enrollmentId, { delta, reason, createdBy }): Promise<{ total: number }>`
  - `listPracticeReasons(): Promise<{ id: string; label: string }[]>`  (no archivados, builtin primero / luego alfabético o por uso — ver builder).
- `src/infrastructure/db/course-repository.ts`: implementarlos (RPC + select).
  `createdBy` = subject/email del admin (ver cómo lo obtienen otras acciones;
  `currentClaims()`).

### Server action

`app/admin/(panel)/curso/actions.ts`: `adjustPracticeHoursAction(prev, fd)`.
- `requirePermission("course.billing")` — sumar/quitar horas crea o retira valor,
  como el resto de las acciones de plata del curso (`markCoursePaidAction`,
  `refundEnrollmentAction`, `issueTrialCreditAction`, `setCreditExpiryAction`,
  `shareCoursePaymentLinkAction`), no como agendar/mover (que usan `course.manage`).
- Parsear `enrollmentId`, `delta` (entero con signo, 1..12 o −12..−1 — el form manda
  una dirección Sumar/Quitar + un número 1..12, se combinan acá), `reason` (el
  label; si el dueño eligió "Otro…", viene el texto libre; si eligió uno de la
  lista, viene su label).
- Validar en el server (no confiar en el cliente): `delta` entero, `abs ≤ 12`, `≠ 0`;
  reason no vacío.
- `await courseRepository().adjustPracticeHours(...)`.
- Mapear errores del RPC a mensajes (`practica_tope` → “Supera el máximo de
  horas de práctica (40).”, `practica_bajo_lo_usado` → “No se puede bajar de las
  horas que el alumno ya usó.”, `practica_horas_invalidas`, `practica_motivo_vacio`,
  `practica_no_elegible`).
- Best-effort, **después** del RPC y **solo si `delta > 0`**:
  `notificationService().notifyPracticeGranted(...)` (no romper la acción si el
  correo falla; `console.error` como los otros). Un ajuste a la baja no avisa.
- `revalidatePath` de la ficha (ver cómo revalidan las otras acciones del curso).

### Correo

- Solo al **sumar** (`delta > 0`). Un ajuste a la baja es una corrección interna y
  no avisa al alumno.
- Nueva plantilla en `src/application/notifications/templates.ts`:
  `practiceGranted({ name, hours, hoursLeft }, ctx)` con `dsShell` (sin CTA naranja
  o a lo sumo uno; sin efectivo; fuentes/assets https PNG). Copy en español Chile:
  avisa que se sumaron N horas de práctica libre y cuántas quedan disponibles.
- **El copy NO debe prometer auto-agendar**: hoy `/cuenta/curso` es solo lectura
  para la práctica (no existe self-service); la agenda el estudio. El horario se
  **coordina por WhatsApp** (igual que las sesiones: "las fijamos contigo por
  WhatsApp"); el alumno entra solo con su código 10 min antes. CTA primaria
  "Escríbenos por WhatsApp", secundaria "Ver mi curso" (vista de saldo).
- Nuevo método `notifyPracticeGranted({ name, email, hours, hoursLeft })` en
  `notification-service.ts` (best-effort; sin `.ics`, no es una reserva).
- **Agregar la plantilla a la suite de `ds-emails.test.ts`** (si no, el test rojo).

### UI

- `app/admin/(panel)/curso/inscripciones/[id]/_components/AjustarPracticaDialog.tsx`
  (client), espejando `ExtenderCreditoDialog`: botón "Ajustar horas" → `Dialog` con
  `ActionForm action={adjustPracticeHoursAction}`:
  - hidden `enrollmentId`.
  - **Dirección**: toggle/radio **Sumar** (default) / **Quitar**. El action combina
    dirección + número en el `delta` con signo.
  - `Field "Horas"`: `<Input type="number" min=1 max=12 step=1 required>`.
  - `Field "Motivo"`: `<select>` con los motivos del catálogo + opción
    **"Otro…"** que revela un `<Input>` de texto libre (`maxLength` ~80). El form
    envía un único `reason` (el label de la opción, o el texto libre).
  - SubmitButton "Guardar".
- `Practica.tsx`: recibir `reasons` y `canGrant`, y renderizar el botón/diálogo
  **fijo en el pie de la tarjeta, no dentro de la rama `libres >= 1`** — el dueño
  justo necesita sumar horas cuando el saldo está en 0 (todo usado, o un programa
  sembrado con `practice_hours_per_seat = 0`). Mostrarlo solo si `canGrant`.
- `page.tsx`: hace `repo.listPracticeReasons()` en el `Promise.all` y calcula
  `canGrant = await can("course.billing")`, y se los pasa a `Practica`. (La página
  sigue bajo la compuerta de ver `course.manage`; solo el botón exige billing.)
- Voz y tokens de marca del admin (bone-quiet, etc.), igual que el resto.

### Tests

- Unit (domain o helper): normalización/slug y validación de horas.
- itest (`*.itest.ts`, Supabase en contenedor): `adjust_practice_hours` sube el
  total con delta positivo y lo baja con delta negativo; dedup de motivo (mismo
  slug no duplica); guarda el grant con snapshot y el delta con signo; guardas
  `practica_tope`, `practica_bajo_lo_usado` (con horas ya redimidas),
  `practica_no_elegible`, `practica_horas_invalidas` (delta 0 o |delta|>12).
  `db:reset` después (regla del repo).
- `notification-service` test para `notifyPracticeGranted`.
- `ds-emails.test.ts`: incluye `practiceGranted`.

## Decidido con el dueño

- **Reversible**: un solo RPC `adjust_practice_hours` suma (δ>0) y corrige (δ<0);
  nunca baja de lo ya usado.
- **Permiso `course.billing`** para la acción y la visibilidad del botón.

## Mi decisión (ajustable por el dueño)

- **Ajustar en horas enteras** (el total es int2; medias horas solo al gastar).
- **Tope nuevo = 40 h** por inscripción (guarda anti-dedazo; 12 era muy bajo
  para compensar). **Máximo por operación = ±12 h** (una generación completa).
- **Semillas de motivos**: “Necesita más práctica” y “Compensación por un
  problema”.
- **Aviso al alumno por correo solo al sumar** (best-effort). Los ajustes a la
  baja no avisan.
- **Botón "Ajustar horas" siempre visible** en la tarjeta (con permiso), no solo
  cuando hay saldo.
- **Dedup** por `lower` + trim + espacios colapsados (y, si el builder lo ve
  necesario, sin tildes).

## Despliegue (orden, por el modelo de migraciones con compuerta)

`listPracticeReasons()` corre en cada carga de ficha de alumno pagado, y las
migraciones de prod esperan aprobación mientras Vercel publica `main` al instante
(MEMORY "Migration approval window": un caso así tiró 500 en prod el 2026-09-15).
Para no romper la ficha en la ventana de aprobación:

1. **PR 1 — solo migración** (tablas + RPC + subir el tope). Mergear y que el
   dueño apruebe la migración de prod *antes* de la PR 2.
2. **PR 2 — código** (puerto/repo, acción, UI, correo, tests).

(Alternativa si no se puede coordinar la aprobación: que `listPracticeReasons()`
tolere la ausencia de la tabla devolviendo las semillas. Preferible la PR split.)

## Lo que queda al builder

- Nombre exacto del check a dropear (`\d course_enrollments` para el nombre real
  del `..._check` del rango de `practice_hours_total`).
- Forma final del upsert del motivo (do-update no-op vs do-nothing + select).
- Orden del combo de motivos (builtin primero, luego alfabético o por uso).
- De dónde sale `created_by` (claims del admin) siguiendo acciones existentes.
- Copy final del correo dentro de los límites de `ds-emails.test.ts`.
