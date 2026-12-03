-- Regala el Curso de DJ: un regalo es un course_credit identificado por CÓDIGO.
--
-- Reutiliza course_credits (valor en CLP, vencimiento, un solo uso vía consumed_order_id).
-- El crédito de la prueba se identifica por email y source_reservation_id; el regalo, por
-- `code`. Un `code` presente marca el crédito como regalo. El formato del código
-- (REGALO-XXXX-XXXX-XXXX) vive en el dominio: la DB solo garantiza que sea único.
--
-- gift = { buyerEmail, buyerName, recipientName, message? }. `email` queda con el correo
-- del comprador (NOT NULL), así las consultas por email lo siguen viendo como suyo.
alter table course_credits
  add column code text,
  add column gift jsonb;

create unique index course_credits_code_key
  on course_credits (code)
  where code is not null;

create function issue_course_gift(
  p_code       text,
  p_amount     int,
  p_expires_at timestamptz,
  p_gift       jsonb
) returns course_credits
language plpgsql set search_path = public, pg_temp as $$
declare v_row course_credits;
begin
  insert into course_credits (email, amount_clp, source_reservation_id, expires_at, code, gift)
  values (lower(p_gift->>'buyerEmail'), p_amount, null, p_expires_at, p_code, p_gift)
  returning * into v_row;
  return v_row;
end;
$$;

revoke execute on function issue_course_gift(text, int, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function issue_course_gift(text, int, timestamptz, jsonb) to service_role;
