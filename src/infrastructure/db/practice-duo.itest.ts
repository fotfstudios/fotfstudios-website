/**
 * Práctica libre en dúo (migración 20261228120000), contra la DB real: practicar juntos es UNA
 * reserva que descuenta del saldo de cada uno; mover y cancelar afectan a los dos, y todo es
 * todo o nada. También: los barridos (PIN, recordatorio) y el contacto ven a las dos personas.
 * Requiere Supabase local.
 */
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { futureDate } from "@/tests/dates";
import { SupabaseAdminRepository } from "./admin-repository";
import { SupabaseCourseRepository } from "./course-repository";
import { SupabaseNotificationRepository } from "./notification-repository";
import { SupabaseReminderRepository } from "./reminder-repository";
import { createServiceClient } from "./supabase-client";

const DB_URL = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54422/postgres";
const pg = new Client({ connectionString: DB_URL });
const db = createServiceClient(process.env.SUPABASE_URL ?? "http://127.0.0.1:54421", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "");
const repo = new SupabaseCourseRepository(db);
const PRECIOS = { duo: 149990, individual: 249990, prueba: 19990 };
const DAY = futureDate(4, 2);
const at = (hhmm: string) => `${DAY}T${hhmm}:00-03:00`;
const slot = (from: string, to: string, hours: number) => ({ startsAt: at(from), endsAt: at(to), hours });

const clean = async () => {
  await pg.query(
    "truncate course_credits, course_practice_redemptions, course_enrollments, course_sessions, course_leads, course_generations cascade",
  );
  await pg.query("truncate reservations, orders, order_lines, tax_documents, points_ledger, booking_events, customers cascade");
};
beforeAll(async () => {
  await pg.connect();
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  await pg.end();
});

/** Dúo pagado (6 h cada uno), por cupo: [Ana, Benja]. */
async function duo(suffix = ""): Promise<[string, string]> {
  const r = await repo.createProgram({
    plan: "duo",
    students: [
      { name: "Ana Uno", email: `ana${suffix}@correo.cl`, phone: "+56912345678" },
      { name: "Benja Dos", email: `benja${suffix}@correo.cl`, phone: "+56987654321" },
    ],
    prices: PRECIOS,
  });
  await pg.query("select confirm_course_payment($1, 'offline:transferencia', 'transferencia')", [r.orderId]);
  const { rows } = await pg.query<{ id: string }>("select id from course_enrollments where order_id = $1 order by seat_no", [r.orderId]);
  return [rows[0].id, rows[1].id];
}

const used = async (ids: string[]) =>
  Promise.all(
    ids.map(
      async (id) =>
        (await pg.query<{ n: number }>("select practice_hours_redeemed::float8 n from course_enrollments where id = $1", [id])).rows[0].n,
    ),
  );
const reservations = async () => (await pg.query("select 1 from reservations where status = 'confirmed'")).rowCount;

describe("agendar juntos", () => {
  it("una sola reserva, a nombre de los dos, que descuenta a cada uno", async () => {
    const ids = await duo();
    const res = await repo.redeemPracticeTogether([ids[1], ids[0]], slot("16:00", "18:00", 2));
    expect(await reservations()).toBe(1);
    expect(await used(ids)).toEqual([2, 2]);
    const { rows } = await pg.query("select customer_name, customer_email from reservations where id = $1", [res]);
    expect(rows[0]).toEqual({ customer_name: "Ana Uno y Benja Dos", customer_email: "ana@correo.cl" });
    expect((await repo.practiceSeats(res)).map((s) => [s.name, s.hours, s.left])).toEqual([
      ["Ana Uno", 2, 4],
      ["Benja Dos", 2, 4],
    ]);
    expect((await repo.practiceRedemptions(ids[0]))[0].sharedWith).toEqual(["Benja Dos"]);
  });

  it("solo uno: descuenta solo a ese y la reserva es suya", async () => {
    const ids = await duo();
    const res = await repo.redeemPracticeHours(ids[1], slot("16:00", "17:30", 1.5));
    expect(await used(ids)).toEqual([0, 1.5]);
    const { rows } = await pg.query("select customer_name, customer_email from reservations where id = $1", [res]);
    expect(rows[0]).toEqual({ customer_name: "Benja Dos", customer_email: "benja@correo.cl" });
    expect((await repo.practiceRedemptions(ids[1]))[0].sharedWith).toEqual([]);
  });

  it("si a uno no le alcanza, no se agenda ni se descuenta a nadie", async () => {
    const ids = await duo();
    await repo.redeemPracticeHours(ids[1], slot("10:00", "15:00", 5));
    await expect(repo.redeemPracticeTogether(ids, slot("16:00", "18:00", 2))).rejects.toThrow("practica_sin_saldo");
    expect(await used(ids)).toEqual([0, 5]);
    expect(await reservations()).toBe(1);
  });

  it("horario tomado: no descuenta a nadie", async () => {
    const ids = await duo();
    await repo.redeemPracticeHours(ids[0], slot("16:00", "17:00", 1));
    await expect(repo.redeemPracticeTogether(ids, slot("16:00", "18:00", 2))).rejects.toThrow();
    expect(await used(ids)).toEqual([1, 0]);
  });

  it("no mezcla alumnos de programas distintos, ni acepta una lista vacía", async () => {
    const [a] = await duo();
    const [, b] = await duo("2");
    await expect(repo.redeemPracticeTogether([a, b], slot("16:00", "17:00", 1))).rejects.toThrow("practica_no_elegible");
    await expect(repo.redeemPracticeTogether([], slot("16:00", "17:00", 1))).rejects.toThrow("practica_no_elegible");
    expect(await used([a, b])).toEqual([0, 0]);
  });

  it("dos a la vez, en orden cruzado: se esperan y nadie queda en negativo", async () => {
    const ids = await duo();
    const out = await Promise.allSettled([
      repo.redeemPracticeTogether(ids, slot("10:00", "14:00", 4)),
      repo.redeemPracticeTogether([ids[1], ids[0]], slot("16:00", "20:00", 4)),
    ]);
    expect(out.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await used(ids)).toEqual([4, 4]);
  });
});

describe("mover y cancelar juntos", () => {
  it("mover cambiando la duración ajusta a los dos y devuelve el saldo de cada uno", async () => {
    const ids = await duo();
    await repo.redeemPracticeHours(ids[0], slot("10:00", "11:00", 1));
    const res = await repo.redeemPracticeTogether(ids, slot("16:00", "17:00", 1));
    const moved = await repo.movePractice(res, at("18:00"), null, 2.5);
    expect(await used(ids)).toEqual([3.5, 2.5]);
    expect(moved.seats).toEqual([
      { enrollmentId: ids[0], hoursLeft: 2.5 },
      { enrollmentId: ids[1], hoursLeft: 3.5 },
    ]);
  });

  it("alargar sin saldo de uno: no cambia nada para ninguno", async () => {
    const ids = await duo();
    await repo.redeemPracticeHours(ids[1], slot("09:00", "13:00", 4));
    const res = await repo.redeemPracticeTogether(ids, slot("16:00", "17:00", 1));
    await expect(repo.movePractice(res, at("16:00"), null, 3)).rejects.toThrow("practica_sin_saldo");
    expect(await used(ids)).toEqual([1, 5]);
  });

  it("cancelar devuelve las horas a los dos, una sola vez", async () => {
    const ids = await duo();
    const res = await repo.redeemPracticeTogether(ids, slot("16:00", "18:00", 2));
    await repo.releasePracticeHours(res);
    await repo.releasePracticeHours(res);
    expect(await used(ids)).toEqual([0, 0]);
    expect(await reservations()).toBe(0);
    expect(await repo.practiceSeats(res)).toEqual([]);
  });
});

describe("avisos: las dos personas", () => {
  const emails = (r: { people?: { email: string | null }[] } | null | undefined) => r?.people?.map((p) => p.email);

  it("contacto, PIN y recordatorio de una práctica en conjunto", async () => {
    const ids = await duo();
    const res = await repo.redeemPracticeTogether(ids, slot("16:00", "17:00", 1));
    const both = ["ana@correo.cl", "benja@correo.cl"];
    expect(emails(await new SupabaseNotificationRepository(db).getReservationContact(res))).toEqual(both);

    await pg.query(
      `update reservations set starts_at = now() + interval '10 minutes', ends_at = now() + interval '70 minutes',
              access_code = '482917', access_loaded_at = now(), access_sent_at = null where id = $1`,
      [res],
    );
    const pin = (await new SupabaseAdminRepository(db).accessCodesDue(15)).find((r) => r.id === res);
    expect(emails(pin)).toEqual(both);
  });

  it("recordatorio: la clase guiada también llega a los dos", async () => {
    const ids = await duo();
    const practice = await repo.redeemPracticeTogether(ids, slot("16:00", "17:00", 1));
    const { rows } = await pg.query<{ g: string; r: string }>("select generation_id g, null r from course_enrollments where id = $1", [ids[0]]);
    const soon = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    const session = await pg.query<{ id: string }>(
      `insert into reservations (resource_id, kind, status, starts_at, ends_at)
         select resource_id, 'curso', 'confirmed', $2, $3 from course_generations where id = $1 returning id`,
      [rows[0].g, soon(20), soon(22)],
    );
    await pg.query(
      `insert into course_sessions (generation_id, n, title, reservation_id) values ($1, 1, 'Intro', $2)
         on conflict (generation_id, n) do update set reservation_id = excluded.reservation_id`,
      [rows[0].g, session.rows[0].id],
    );
    await pg.query("update reservations set starts_at = $2, ends_at = $3 where id = $1", [practice, soon(23), soon(24)]);
    await pg.query("update reservations set created_at = now() - interval '3 days'"); // el barrido omite lo recién agendado
    const due = await new SupabaseReminderRepository(db).remindersDue();
    const both = ["ana@correo.cl", "benja@correo.cl"];
    expect(emails(due.find((r) => r.id === practice))).toEqual(both);
    expect(emails(due.find((r) => r.id === session.rows[0].id))).toEqual(both);
  });
});
