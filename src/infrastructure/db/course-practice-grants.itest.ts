/**
 * Horas de práctica otorgadas (migración 20261201120000), contra la DB real:
 * adjust_practice_hours suma (+) o corrige (−) el saldo de una inscripción pagada, deja el
 * rastro en course_practice_grants y deduplica motivos por slug. Requiere Supabase local.
 */
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SupabaseCourseRepository } from "./course-repository";
import { createServiceClient } from "./supabase-client";

const DB_URL = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54422/postgres";
const pg = new Client({ connectionString: DB_URL });
const repo = new SupabaseCourseRepository(
  createServiceClient(process.env.SUPABASE_URL ?? "http://127.0.0.1:54421", process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""),
);
const PRECIOS = { duo: 149990, individual: 249990, prueba: 19990 };

const clean = async () => {
  await pg.query(
    "truncate course_practice_grants, course_credits, course_practice_redemptions, course_enrollments, course_sessions, course_leads, course_generations cascade",
  );
  await pg.query("truncate reservations, orders, order_lines, tax_documents, points_ledger, booking_events, customers cascade");
  // Solo quedan los motivos fijos de la migración; los libres de otros casos se van.
  await pg.query("delete from course_practice_reasons where not builtin");
};
beforeAll(async () => {
  await pg.connect();
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  await pg.end();
});

async function enrollment(opts: { paid?: boolean } = {}): Promise<string> {
  const r = await repo.createProgram({
    plan: "individual",
    students: [{ name: "Alumno", email: "a@correo.cl", phone: "+56912345678" }],
    prices: PRECIOS,
  });
  if (opts.paid !== false) {
    await pg.query("select confirm_course_payment($1, 'offline:transferencia', 'transferencia')", [r.orderId]);
  }
  return r.enrollmentIds[0];
}
const setHours = (id: string, total: number, redeemed = 0) =>
  pg.query("update course_enrollments set practice_hours_total = $2, practice_hours_redeemed = $3 where id = $1", [
    id,
    total,
    redeemed,
  ]);
const adjust = (id: string, delta: number, reason: string, by: string | null = "admin@fotf.cl") =>
  pg.query<{ r: { total: number; delta: number } }>("select adjust_practice_hours($1, $2::int2, $3, $4) r", [
    id,
    delta,
    reason,
    by,
  ]);
const total = async (id: string) =>
  Number((await pg.query("select practice_hours_total t from course_enrollments where id = $1", [id])).rows[0].t);
const reasonCount = async () => Number((await pg.query("select count(*) c from course_practice_reasons")).rows[0].c);

describe("adjust_practice_hours", () => {
  it("delta +3 sobre una inscripción pagada sube el total y registra el grant con snapshot del motivo", async () => {
    const id = await enrollment();
    await setHours(id, 6);
    const { rows } = await adjust(id, 3, "Necesita más práctica");
    expect(rows[0].r).toEqual({ total: 9, delta: 3 });
    expect(await total(id)).toBe(9);
    const g = await pg.query("select hours, reason_label, created_by from course_practice_grants where enrollment_id = $1", [id]);
    expect(g.rows).toEqual([{ hours: 3, reason_label: "Necesita más práctica", created_by: "admin@fotf.cl" }]);
  });

  it("delta -2 baja el total", async () => {
    const id = await enrollment();
    await setHours(id, 6);
    await adjust(id, -2, "Necesita más práctica");
    expect(await total(id)).toBe(4);
    const g = await pg.query("select hours from course_practice_grants where enrollment_id = $1", [id]);
    expect(g.rows[0].hours).toBe(-2);
  });

  it("un motivo con otra capitalización, espacios y sin tildes reutiliza el fijo (no crea fila)", async () => {
    const id = await enrollment();
    const before = await reasonCount();
    await adjust(id, 1, "  COMPENSACION  por un   problema ");
    await adjust(id, 1, "Compensación por un problema");
    expect(await reasonCount()).toBe(before);
    const g = await pg.query("select count(distinct reason_id) c from course_practice_grants where enrollment_id = $1", [id]);
    expect(Number(g.rows[0].c)).toBe(1);
  });

  it("un motivo libre nuevo crea una fila y se reutiliza en un segundo ajuste", async () => {
    const id = await enrollment();
    const before = await reasonCount();
    await adjust(id, 1, "Premio por constancia");
    expect(await reasonCount()).toBe(before + 1);
    await adjust(id, 1, "premio por constancia");
    expect(await reasonCount()).toBe(before + 1);
  });

  it("una inscripción 'reservada' falla con practica_no_elegible", async () => {
    const id = await enrollment({ paid: false });
    await expect(adjust(id, 1, "Necesita más práctica")).rejects.toThrow("practica_no_elegible");
  });

  it("delta 0 y delta 13 fallan con practica_horas_invalidas", async () => {
    const id = await enrollment();
    await expect(adjust(id, 0, "x")).rejects.toThrow("practica_horas_invalidas");
    await expect(adjust(id, 13, "x")).rejects.toThrow("practica_horas_invalidas");
    await expect(adjust(id, -13, "x")).rejects.toThrow("practica_horas_invalidas");
  });

  it("motivo vacío falla con practica_motivo_vacio", async () => {
    const id = await enrollment();
    await expect(adjust(id, 1, "")).rejects.toThrow("practica_motivo_vacio");
    await expect(adjust(id, 1, "   ")).rejects.toThrow("practica_motivo_vacio");
  });

  it("no baja por debajo de lo ya usado: practica_bajo_lo_usado", async () => {
    const id = await enrollment();
    await setHours(id, 3, 2);
    await expect(adjust(id, -2, "Corrección")).rejects.toThrow("practica_bajo_lo_usado");
    expect(await total(id)).toBe(3);
  });

  it("no supera 40 h: practica_tope", async () => {
    const id = await enrollment();
    await setHours(id, 39);
    await expect(adjust(id, 12, "Bono")).rejects.toThrow("practica_tope");
    expect(await total(id)).toBe(39);
  });

  it("repo.adjustPracticeHours sube el total en +3 a través del repo", async () => {
    const id = await enrollment();
    await setHours(id, 6);
    const r = await repo.adjustPracticeHours(id, { delta: 3, reason: "Compensación", createdBy: null });
    expect(r).toEqual({ total: 9 });
    expect(await total(id)).toBe(9);
  });

  it("repo.adjustPracticeHours deja subir el error crudo del RPC", async () => {
    const id = await enrollment();
    await setHours(id, 39);
    await expect(repo.adjustPracticeHours(id, { delta: 12, reason: "Bono", createdBy: "admin@fotf.cl" })).rejects.toThrow(
      "practica_tope",
    );
  });

  it("repo.listPracticeReasons: fijos primero, luego libres, sin archivados", async () => {
    const id = await enrollment();
    await repo.adjustPracticeHours(id, { delta: 1, reason: "Premio por constancia", createdBy: null });
    await pg.query("update course_practice_reasons set archived_at = now() where not builtin");
    await repo.adjustPracticeHours(id, { delta: 1, reason: "Otro motivo libre", createdBy: null });
    const labels = (await repo.listPracticeReasons()).map((x) => x.label);
    const builtin = (
      await pg.query("select label from course_practice_reasons where builtin order by created_at asc")
    ).rows.map((x) => x.label);
    expect(builtin).toHaveLength(2);
    expect(labels.slice(0, 2)).toEqual(builtin);
    expect(labels).toContain("Otro motivo libre");
    expect(labels).not.toContain("Premio por constancia");
  });

  it("un ajuste rechazado no deja ni grant ni motivo huérfano", async () => {
    const id = await enrollment();
    await setHours(id, 39);
    const before = await reasonCount();
    await expect(adjust(id, 12, "Motivo que no debe quedar")).rejects.toThrow("practica_tope");
    expect(await reasonCount()).toBe(before);
    const g = await pg.query("select count(*) c from course_practice_grants where enrollment_id = $1", [id]);
    expect(Number(g.rows[0].c)).toBe(0);
  });
});
