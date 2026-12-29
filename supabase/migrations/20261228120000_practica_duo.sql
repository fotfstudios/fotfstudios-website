-- Práctica libre en dúo: una reserva puede descontar del saldo de los dos alumnos.
-- Spec: docs/superpowers/specs/2026-12-28-practica-duo-design.md
--
-- Hasta acá cada práctica era de UNA inscripción (`reservation_id` único en las redenciones).
-- Practicar juntos no puede ser dos reservas (el EXCLUDE de la sala lo impide), así que es
-- una reserva con una redención por persona, todas con las mismas horas.
--
--  · `redeem_practice_hours_together`: agenda para 1..2 inscripciones pagadas del mismo programa.
--  · `redeem_practice_hours`: misma firma; delega con una sola inscripción.
--  · `release_practice_hours` y `move_practice_reservation`: recorren todas las redenciones.
-- Todo o nada: si a uno no le alcanza el saldo, no cambia nada para ninguno.

alter table course_practice_redemptions
  drop constraint course_practice_redemptions_reservation_id_key,
  add constraint course_practice_redemptions_reservation_enrollment_key unique (reservation_id, enrollment_id);

-- ── Agendar ─────────────────────────────────────────────────────────────────
create function redeem_practice_hours_together(
  p_enrollments uuid[],
  p_starts      timestamptz,
  p_ends        timestamptz,
  p_hours       numeric
) returns uuid language plpgsql set search_path = public, pg_temp as $$
declare
  v_ids uuid[]; v_seen int := 0; v_gen uuid; v_res uuid; v_customer uuid;
  v_first course_enrollments%rowtype; v_name text; v_resource uuid; v_valid date;
  e course_enrollments%rowtype;
begin
  if p_hours is null or p_hours < 1 or p_hours * 2 <> trunc(p_hours * 2) then
    raise exception 'practica_horas_invalidas';
  end if;
  if p_ends <= p_starts then raise exception 'practica_rango_invalido'; end if;
  -- El saldo se descuenta por `p_hours`: el rango tiene que durar exactamente eso.
  if p_ends - p_starts <> make_interval(mins => (p_hours * 60)::int) then
    raise exception 'practica_rango_invalido';
  end if;

  select array_agg(distinct x) into v_ids from unnest(p_enrollments) x where x is not null;
  if coalesce(cardinality(v_ids), 0) not between 1 and 2 then raise exception 'practica_no_elegible'; end if;

  -- FOR UPDATE en orden de id: serializa "ver saldo y descontarlo" sin abrazos mortales.
  for e in select * from course_enrollments where id = any (v_ids) order by id for update loop
    if e.status <> 'pagada' then raise exception 'practica_no_elegible'; end if;
    if v_gen is not null and v_gen <> e.generation_id then raise exception 'practica_no_elegible'; end if;
    if e.practice_hours_redeemed + p_hours > e.practice_hours_total then
      raise exception 'practica_sin_saldo';
    end if;
    v_gen := e.generation_id;
    v_seen := v_seen + 1;
  end loop;
  if v_seen <> cardinality(v_ids) then raise exception 'practica_no_elegible'; end if;

  select g.resource_id, course_practice_valid_until(g.id) into v_resource, v_valid
    from course_generations g where g.id = v_gen;
  if v_valid is not null and p_starts::date > v_valid then raise exception 'practica_vencida'; end if;

  for e in select * from course_enrollments where id = any (v_ids) and customer_id is null order by seat_no loop
    v_customer := ensure_customer(e.student_name, e.student_email, e.student_phone);
    if v_customer is not null then
      update course_enrollments set customer_id = v_customer where id = e.id;
    end if;
  end loop;

  -- La reserva guarda UN contacto: el del primer cupo. El nombre muestra a todos.
  select * into v_first from course_enrollments where id = any (v_ids) order by seat_no limit 1;
  select string_agg(student_name, ' y ' order by seat_no) into v_name
    from course_enrollments where id = any (v_ids);

  insert into reservations (resource_id, kind, status, starts_at, ends_at,
                            customer_name, customer_email, customer_phone, customer_id, notes)
    values (v_resource, 'booking', 'confirmed', p_starts, p_ends,
            v_name, v_first.student_email, v_first.student_phone, v_first.customer_id,
            'Práctica libre — curso DJ')
    returning id into v_res;   -- el EXCLUDE aborta todo si el horario está tomado

  insert into course_practice_redemptions (enrollment_id, reservation_id, hours)
    select x, v_res, p_hours from unnest(v_ids) x;
  update course_enrollments set practice_hours_redeemed = practice_hours_redeemed + p_hours
    where id = any (v_ids);

  perform log_booking_event(v_res, 'courtesy_confirmed');
  return v_res;
end;
$$;
revoke all on function redeem_practice_hours_together(uuid[], timestamptz, timestamptz, numeric) from public, anon, authenticated;
grant execute on function redeem_practice_hours_together(uuid[], timestamptz, timestamptz, numeric) to service_role;

create or replace function redeem_practice_hours(
  p_enrollment uuid,
  p_starts     timestamptz,
  p_ends       timestamptz,
  p_hours      numeric
) returns uuid language sql set search_path = public, pg_temp as $$
  select redeem_practice_hours_together(array[p_enrollment], p_starts, p_ends, p_hours);
$$;

-- ── Liberar: devuelve las horas a cada uno ──────────────────────────────────
create or replace function release_practice_hours(p_reservation uuid) returns void
language plpgsql set search_path = public, pg_temp as $$
declare p record; v_any boolean := false;
begin
  for p in
    select enrollment_id, hours from course_practice_redemptions
     where reservation_id = p_reservation and released_at is null
     order by enrollment_id for update
  loop
    v_any := true;
    update course_enrollments
       set practice_hours_redeemed = greatest(0, practice_hours_redeemed - p.hours)
     where id = p.enrollment_id;
  end loop;
  if not v_any then return; end if;   -- no era práctica, o ya se liberó

  update reservations set status = 'cancelled', cancelled_at = now()
    where id = p_reservation and status in ('held', 'confirmed');
  update course_practice_redemptions set released_at = now()
    where reservation_id = p_reservation and released_at is null;
end;
$$;

-- ── Mover: el saldo de cada uno absorbe la diferencia ───────────────────────
create or replace function move_practice_reservation(
  p_reservation uuid,
  p_starts      timestamptz,
  p_created_by  uuid default null,
  p_hours       numeric default null
) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  r          reservations%rowtype;
  e          course_enrollments%rowtype;
  p          record;
  v_ids      uuid[] := '{}';
  v_old_h    numeric;
  v_new_h    numeric;
  v_gen      uuid;
  v_valid    date;
  v_ends     timestamptz;
  v_resched  uuid;
  v_seats    jsonb;
begin
  for p in
    select enrollment_id, hours from course_practice_redemptions
     where reservation_id = p_reservation and released_at is null
     order by enrollment_id for update
  loop
    v_ids := v_ids || p.enrollment_id;
    v_old_h := p.hours;   -- la misma para todos: se agenda y se mueve en conjunto
  end loop;
  select * into r from reservations where id = p_reservation for update;
  if cardinality(v_ids) = 0 or r.id is null or r.status <> 'confirmed' then
    raise exception 'practica_no_movible';
  end if;

  v_new_h := coalesce(p_hours, v_old_h);
  if v_new_h < 1 or v_new_h * 2 <> trunc(v_new_h * 2) then raise exception 'practica_horas_invalidas'; end if;

  for e in select * from course_enrollments where id = any (v_ids) order by id for update loop
    if e.status is distinct from 'pagada' then raise exception 'practica_no_elegible'; end if;
    if e.practice_hours_redeemed - v_old_h + v_new_h > e.practice_hours_total then
      raise exception 'practica_sin_saldo';
    end if;
    v_gen := e.generation_id;
  end loop;
  if p_starts <= now() then raise exception 'practica_en_pasado'; end if;
  if p_starts = r.starts_at and v_new_h = v_old_h then raise exception 'practica_mismo_horario'; end if;
  -- Misma regla que al agendar.
  v_valid := course_practice_valid_until(v_gen);
  if v_valid is not null and p_starts::date > v_valid then raise exception 'practica_vencida'; end if;

  v_ends := p_starts + make_interval(mins => (v_new_h * 60)::int);
  begin
    -- Si el código ya se QUITÓ de la cerradura (la hora vieja pasó: el alumno no vino), el
    -- ciclo vuelve a empezar: el mismo código queda "por cargar" y el envío espera a que se cargue.
    update reservations
       set starts_at = p_starts, ends_at = v_ends, reminder_sent_at = null, access_sent_at = null,
           access_loaded_at = case when access_removed_at is null then access_loaded_at end,
           access_removed_at = null
     where id = p_reservation;
  exception when exclusion_violation then
    raise exception 'practica_slot_taken';
  end;

  if v_new_h <> v_old_h then
    update course_practice_redemptions set hours = v_new_h
      where reservation_id = p_reservation and released_at is null;
    update course_enrollments
       set practice_hours_redeemed = practice_hours_redeemed - v_old_h + v_new_h
     where id = any (v_ids);
  end if;

  insert into reschedules (reservation_id, original_order_id, kind, status,
      old_starts_at, old_ends_at, new_starts_at, new_ends_at, old_live_clp, new_total_clp, delta_clp,
      created_by, applied_at)
    values (p_reservation, null, 'equal', 'applied', r.starts_at, r.ends_at, p_starts, v_ends, 0, 0, 0,
      p_created_by, now())
    returning id into v_resched;

  perform log_booking_event(p_reservation, 'reschedule_moved', p_reschedule => v_resched,
    p_detail => jsonb_build_object('old_starts_at', r.starts_at, 'new_starts_at', p_starts,
                                   'old_hours', v_old_h, 'new_hours', v_new_h),
    p_created_by => p_created_by);

  -- Cada asiento con su saldo final, por cupo. `enrollment_id`/`hours_left` (el primero) se
  -- mantienen para el código anterior a esta migración.
  select jsonb_agg(jsonb_build_object('enrollment_id', id,
           'hours_left', practice_hours_total - practice_hours_redeemed) order by seat_no)
    into v_seats from course_enrollments where id = any (v_ids);

  return jsonb_build_object(
    'old_starts_at', r.starts_at,
    'old_ends_at', r.ends_at,
    'ends_at', v_ends,
    'enrollment_id', v_seats -> 0 -> 'enrollment_id',
    'old_hours', v_old_h,
    'new_hours', v_new_h,
    'hours_left', v_seats -> 0 -> 'hours_left',
    'seats', v_seats,
    'access_loaded', r.access_code is not null and r.access_loaded_at is not null and r.access_removed_at is null);
end;
$$;
