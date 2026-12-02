-- Horas de práctica otorgadas / corregidas por el admin (curso 1:1).
-- Spec: docs/superpowers/specs/2026-12-01-horas-practica-otorgadas-design.md
--
--  · Sube el tope de `practice_hours_total` de 12 a 40 (el "extra" se suma al saldo).
--  · `course_practice_reasons`: catálogo de motivos (crece solo, dedup por slug).
--  · `course_practice_grants`: auditoría de cada ajuste (delta con signo + snapshot del motivo).
--  · `adjust_practice_hours`: RPC atómico para sumar (+) o corregir (−) horas.
--
-- Slug: lower + trim + espacios colapsados + sin tildes (áéíóúü), para que "Compensación "
-- y "compensacion" sean el mismo motivo. La ñ se conserva. El `label` guarda el texto tal cual.

alter table course_enrollments
  drop constraint course_enrollments_practice_hours_total_check,
  drop constraint course_enrollments_practice_bounds,
  add  constraint course_enrollments_practice_total_bounds
       check (practice_hours_total between 0 and 40),
  add  constraint course_enrollments_practice_bounds
       check (practice_hours_redeemed between 0 and practice_hours_total);

create table course_practice_reasons (
  id          uuid primary key default gen_random_uuid(),
  label       text not null,
  slug        text not null unique,
  builtin     boolean not null default false,
  archived_at timestamptz,
  created_at  timestamptz not null default now()
);

insert into course_practice_reasons (label, slug, builtin) values
  ('Necesita más práctica', 'necesita mas practica', true),
  ('Compensación por un problema', 'compensacion por un problema', true);

create table course_practice_grants (
  id            uuid primary key default gen_random_uuid(),
  enrollment_id uuid not null references course_enrollments (id) on delete cascade,
  reason_id     uuid not null references course_practice_reasons (id),
  reason_label  text not null,
  hours         int2 not null check (hours between -40 and 40 and hours <> 0),
  created_by    text,
  created_at    timestamptz not null default now()
);
create index course_practice_grants_enrollment_idx
  on course_practice_grants (enrollment_id, created_at desc);

alter table course_practice_reasons enable row level security;   -- sin policies: solo service-role
alter table course_practice_grants  enable row level security;
grant all privileges on course_practice_reasons to service_role;
grant all privileges on course_practice_grants  to service_role;

create function adjust_practice_hours(
  p_enrollment uuid,
  p_delta      int2,
  p_reason     text,
  p_created_by text default null
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_total  int2;
  v_used   numeric;
  v_label  text;
  v_slug   text;
  v_reason uuid;
  v_new    int2;
begin
  if p_delta is null or p_delta = 0 or abs(p_delta) > 12 then
    raise exception 'practica_horas_invalidas';
  end if;
  v_label := trim(coalesce(p_reason, ''));
  if v_label = '' then raise exception 'practica_motivo_vacio'; end if;
  v_slug := regexp_replace(translate(lower(v_label), 'áéíóúü', 'aeiouu'), '\s+', ' ', 'g');

  -- FOR UPDATE serializa "ver saldo y ajustarlo", igual que el canje.
  select practice_hours_total, practice_hours_redeemed into v_total, v_used
    from course_enrollments where id = p_enrollment and status = 'pagada' for update;
  if v_total is null then raise exception 'practica_no_elegible'; end if;
  v_new := v_total + p_delta;
  if v_new > 40 then raise exception 'practica_tope'; end if;
  if v_new < v_used then raise exception 'practica_bajo_lo_usado'; end if;

  -- Upsert del motivo por slug (después de las guardas, así un rechazo no deja motivos huérfanos).
  insert into course_practice_reasons (label, slug) values (v_label, v_slug)
    on conflict (slug) do update set slug = excluded.slug   -- no-op que fuerza el returning
    returning id into v_reason;

  update course_enrollments set practice_hours_total = v_new where id = p_enrollment;
  insert into course_practice_grants (enrollment_id, reason_id, reason_label, hours, created_by)
    values (p_enrollment, v_reason, v_label, p_delta, p_created_by);

  return jsonb_build_object('total', v_new, 'delta', p_delta);
end;
$$;
revoke all on function adjust_practice_hours(uuid, int2, text, text) from public, anon, authenticated;
