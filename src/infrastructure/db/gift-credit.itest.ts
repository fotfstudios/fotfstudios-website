/**
 * Regala el Curso de DJ: course_credits.code + gift y el RPC issue_course_gift
 * (migración 20261202120000), contra la DB real. Requiere Supabase local.
 */
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SupabaseCourseRepository } from "./course-repository";
import { SupabaseTrialCreditRepository } from "./trial-credit-repository";
import { createServiceClient } from "./supabase-client";

const DB_URL = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54422/postgres";
const pg = new Client({ connectionString: DB_URL });
const repo = new SupabaseCourseRepository(
  createServiceClient(process.env.SUPABASE_URL ?? "http://127.0.0.1:54421", process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""),
);

const trialRepo = new SupabaseTrialCreditRepository(
  createServiceClient(process.env.SUPABASE_URL ?? "http://127.0.0.1:54421", process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""),
);

const GIFT = { buyerEmail: "Comprador@E.cl", buyerName: "Ana", recipientName: "Luis", message: "Feliz cumple" };
const EXPIRES = "2027-12-02T12:00:00.000Z";

const issue = (code: string) =>
  pg.query(
    "select * from issue_course_gift($1::text, $2::int, $3::timestamptz, $4::jsonb)",
    [code, 249990, EXPIRES, JSON.stringify(GIFT)],
  );

beforeAll(() => pg.connect());
beforeEach(() => pg.query("truncate course_credits, orders cascade"));
afterAll(async () => {
  await pg.query("truncate course_credits, orders cascade");
  await pg.end();
});

describe("issue_course_gift", () => {
  it("inserta un crédito-regalo identificado por código", async () => {
    const { rows } = await issue("REGALO-AAAA-BBBB-CCCC");
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.amount_clp).toBe(249990);
    expect(row.code).toBe("REGALO-AAAA-BBBB-CCCC");
    expect(row.email).toBe("comprador@e.cl");
    expect(row.gift).toEqual(GIFT);
    expect(row.consumed_order_id).toBeNull();
    expect(row.source_reservation_id).toBeNull();
    expect(new Date(row.expires_at).toISOString()).toBe(EXPIRES);
  });

  it("rechaza un código repetido (índice único)", async () => {
    await issue("REGALO-AAAA-BBBB-CCCC");
    await expect(issue("REGALO-AAAA-BBBB-CCCC")).rejects.toThrow(/duplicate|unique/i);
  });
});

describe("SupabaseCourseRepository.issueGift / creditByCode", () => {
  const INPUT = {
    code: "REGALO-AAAA-BBBB-CCCC",
    amountClp: 249990,
    expiresAt: new Date(EXPIRES),
    buyerEmail: "Comprador@E.cl",
    buyerName: "Ana",
    recipientName: "Luis",
    message: "Feliz cumple",
  };

  it("issueGift devuelve el crédito con su código, monto, email en minúsculas y meta", async () => {
    const credit = await repo.issueGift(INPUT);
    expect(credit.code).toBe(INPUT.code);
    expect(credit.amountClp).toBe(249990);
    expect(credit.email).toBe("comprador@e.cl");
    expect(credit.expiresAt).toBeTruthy();
    expect(credit.consumedOrderId).toBeNull();
    const { rows } = await pg.query("select gift from course_credits where code = $1", [INPUT.code]);
    expect(rows[0].gift).toEqual(GIFT);
  });

  it("creditByCode encuentra el regalo con su meta; un código inexistente da null", async () => {
    const issued = await repo.issueGift(INPUT);
    const found = await repo.creditByCode(INPUT.code);
    expect(found).not.toBeNull();
    expect(found?.id).toBe(issued.id);
    expect(found?.code).toBe(INPUT.code);
    expect(found?.gift).toEqual({
      buyerEmail: "Comprador@E.cl",
      buyerName: "Ana",
      recipientName: "Luis",
      message: "Feliz cumple",
    });
    expect(await repo.creditByCode("REGALO-ZZZZ-ZZZZ-ZZZZ")).toBeNull();
  });

  it("creditByCode refleja consumo, anulación y vencimiento para que el canje lo rechace", async () => {
    const issued = await repo.issueGift(INPUT);
    const order = await pg.query<{ id: string }>(
      "insert into orders (kind, amount_clp, net_clp, tax_clp) values ('course', 1, 1, 0) returning id",
    );
    await pg.query("update course_credits set consumed_order_id = $1, consumed_at = now() where id = $2", [order.rows[0].id, issued.id]);
    const used = await repo.creditByCode(INPUT.code);
    expect(used?.consumedOrderId).toBe(order.rows[0].id);
    expect(used?.consumedAt).not.toBeNull();
    await pg.query("update course_credits set voided_at = now(), expires_at = now() - interval '1 day' where id = $1", [issued.id]);
    const voided = await repo.creditByCode(INPUT.code);
    expect(voided?.voidedAt).not.toBeNull();
    expect(new Date(voided!.expiresAt).getTime()).toBeLessThan(Date.now());
  });
});

describe("un regalo no es un crédito de prueba (lecturas por email)", () => {
  const BUYER = "comprador@e.cl";
  const gift = () =>
    repo.issueGift({
      code: "REGALO-ZZZZ-YYYY-XXXX",
      amountClp: 249990,
      expiresAt: new Date(EXPIRES),
      buyerEmail: "Comprador@E.cl",
      buyerName: "Ana",
      recipientName: "Luis",
      message: "Feliz cumple",
    });
  /** Crédito de prueba real: sin código, mismo email. */
  const trialCredit = () =>
    pg.query(
      "insert into course_credits (email, amount_clp, expires_at) values ($1, 19990, $2::timestamptz)",
      [BUYER, EXPIRES],
    );

  it("applicableCredit(email del comprador) ignora el regalo y sigue devolviendo una prueba real", async () => {
    await gift();
    expect(await repo.applicableCredit(BUYER)).toBeNull();
    await trialCredit();
    const credit = await repo.applicableCredit(BUYER);
    expect(credit).not.toBeNull();
    expect(credit?.amountClp).toBe(19990);
  });

  it("listTrialCredits no lista el regalo pero sí la prueba", async () => {
    await gift();
    await trialCredit();
    const rows = await repo.listTrialCredits();
    expect(rows).toHaveLength(1);
    expect(rows[0].amountClp).toBe(19990);
  });

  it("liveCandidates no incluye el regalo pero sí la prueba", async () => {
    await gift();
    await trialCredit();
    const rows = await trialRepo.liveCandidates();
    expect(rows).toHaveLength(1);
    expect(rows[0].amount).toBe(19990);
  });
});
