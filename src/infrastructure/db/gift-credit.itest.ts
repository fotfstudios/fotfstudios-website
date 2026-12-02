/**
 * Regala el Curso de DJ: course_credits.code + gift y el RPC issue_course_gift
 * (migración 20261202120000), contra la DB real. Requiere Supabase local.
 */
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const DB_URL = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54422/postgres";
const pg = new Client({ connectionString: DB_URL });

const GIFT = { buyerEmail: "Comprador@E.cl", buyerName: "Ana", recipientName: "Luis", message: "Feliz cumple" };
const EXPIRES = "2027-12-02T12:00:00.000Z";

const issue = (code: string) =>
  pg.query(
    "select * from issue_course_gift($1::text, $2::int, $3::timestamptz, $4::jsonb)",
    [code, 249990, EXPIRES, JSON.stringify(GIFT)],
  );

beforeAll(() => pg.connect());
beforeEach(() => pg.query("truncate course_credits cascade"));
afterAll(async () => {
  await pg.query("truncate course_credits cascade");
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
