import { beforeEach, describe, expect, it, vi } from "vitest";

const requirePermission = vi.fn();
const issueGift = vi.fn();
const creditByCode = vi.fn();
const notifyGiftCertificate = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/src/infrastructure/auth/require-admin", () => ({
  requirePermission: (...a: unknown[]) => requirePermission(...a),
  currentClaims: vi.fn(),
  can: vi.fn(),
}));
vi.mock("@/src/composition", () => ({
  courseRepository: () => ({ issueGift, creditByCode }),
  notificationService: () => ({ notifyGiftCertificate }),
  adminRepository: vi.fn(),
  customerDirectory: vi.fn(),
  db: vi.fn(),
  paymentService: vi.fn(),
  refundService: vi.fn(),
}));

import { decideGiftRedeem } from "./gift-redeem";
import { issueGiftAction, redeemGiftByCodeAction } from "./actions";

const NOW = new Date("2026-12-10T12:00:00Z");
const gift = { buyerEmail: "b@x.cl", buyerName: "Beto", recipientName: "Rita" };
const base = {
  id: "c1",
  amountClp: 249990,
  expiresAt: "2027-04-01T02:59:59Z",
  consumedOrderId: null,
  voidedAt: null,
  gift,
};

describe("decideGiftRedeem", () => {
  it("código inexistente -> no_encontrado", () => {
    expect(decideGiftRedeem(null, NOW)).toMatchObject({ ok: false, reason: "no_encontrado" });
  });
  it("consumido -> usado", () => {
    expect(decideGiftRedeem({ ...base, consumedOrderId: "o1" }, NOW)).toMatchObject({ ok: false, reason: "usado" });
  });
  it("anulado -> anulado", () => {
    expect(decideGiftRedeem({ ...base, voidedAt: "2026-12-05T00:00:00Z" }, NOW)).toMatchObject({
      ok: false,
      reason: "anulado",
    });
  });
  it("vencido -> vencido", () => {
    expect(decideGiftRedeem({ ...base, expiresAt: "2026-12-01T00:00:00Z" }, NOW)).toMatchObject({
      ok: false,
      reason: "vencido",
    });
  });
  it("vigente -> creditId + monto + gift", () => {
    expect(decideGiftRedeem(base, NOW)).toEqual({ ok: true, creditId: "c1", applicableAmount: 249990, gift });
  });
});

describe("issueGiftAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requirePermission.mockResolvedValue(undefined);
    issueGift.mockImplementation(async (i: { code: string }) => ({ id: "c1", code: i.code }));
    notifyGiftCertificate.mockResolvedValue(undefined);
  });
  const form = () => {
    const fd = new FormData();
    fd.set("buyerName", "Beto");
    fd.set("buyerEmail", "B@X.cl");
    fd.set("recipientName", "Rita");
    fd.set("message", "Feliz Navidad");
    return fd;
  };

  it("exige course.billing y no emite si el permiso falla", async () => {
    requirePermission.mockRejectedValue(new Error("forbidden"));
    const r = await issueGiftAction(null, form());
    expect(requirePermission).toHaveBeenCalledWith("course.billing");
    expect(r.ok).toBe(false);
    expect(issueGift).not.toHaveBeenCalled();
  });

  it("emite, notifica al comprador y devuelve el código", async () => {
    const r = await issueGiftAction(null, form());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.code).toMatch(/^REGALO-/);
    expect(issueGift).toHaveBeenCalledWith(
      expect.objectContaining({ amountClp: 249990, buyerEmail: "b@x.cl", recipientName: "Rita", message: "Feliz Navidad" }),
    );
    expect(notifyGiftCertificate).toHaveBeenCalledWith(
      expect.objectContaining({ code: r.data.code, recipientName: "Rita", buyerName: "Beto" }),
      "b@x.cl",
    );
  });

  it("un fallo de correo no pierde el regalo emitido", async () => {
    notifyGiftCertificate.mockRejectedValue(new Error("smtp"));
    const r = await issueGiftAction(null, form());
    expect(r).toEqual({ ok: true, data: expect.objectContaining({ emailSent: false }) });
  });
});

describe("redeemGiftByCodeAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requirePermission.mockResolvedValue(undefined);
  });
  it("exige course.manage (paso de resolución de la inscripción, no mueve dinero)", async () => {
    creditByCode.mockResolvedValue(null);
    await redeemGiftByCodeAction("REGALO-AAAA-BBBB-CCCC");
    expect(requirePermission).toHaveBeenCalledWith("course.manage");
  });
  it("no encontrado", async () => {
    creditByCode.mockResolvedValue(null);
    const r = await redeemGiftByCodeAction("regalo-aaaa-bbbb-cccc");
    expect(creditByCode).toHaveBeenCalledWith("REGALO-AAAA-BBBB-CCCC");
    expect(r).toEqual({ ok: true, data: expect.objectContaining({ ok: false, reason: "no_encontrado" }) });
  });
  it("código malformado no consulta la DB", async () => {
    const r = await redeemGiftByCodeAction("hola");
    expect(creditByCode).not.toHaveBeenCalled();
    expect(r).toEqual({ ok: true, data: expect.objectContaining({ ok: false, reason: "no_encontrado" }) });
  });
  it("vigente devuelve creditId", async () => {
    creditByCode.mockResolvedValue({ ...base, expiresAt: "2099-01-01T00:00:00Z" });
    const r = await redeemGiftByCodeAction("REGALO-AAAA-BBBB-CCCC");
    expect(r).toEqual({ ok: true, data: expect.objectContaining({ ok: true, creditId: "c1", applicableAmount: 249990 }) });
  });
});
