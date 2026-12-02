import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  allowed: true,
  hit: vi.fn(),
  capture: vi.fn(async (_a?: unknown) => undefined),
  notifyGiftLead: vi.fn(async (_a?: unknown) => undefined),
}));

vi.mock("@/src/composition", () => ({
  db: () => ({}),
  rateLimiter: () => ({ hit: state.hit }),
  leadService: () => ({ capture: state.capture }),
  notificationService: () => ({ notifyGiftLead: state.notifyGiftLead }),
}));

import { POST } from "./route";

const VALID = { buyerName: "Luis", buyerEmail: "luis@correo.cl", buyerPhone: "+56 9 1234 5678", recipientName: "Ana", message: "Feliz Navidad" };
const call = (body: unknown) =>
  POST(new Request("http://localhost/api/regala/solicitudes", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

beforeEach(() => {
  state.allowed = true;
  state.hit.mockReset();
  state.hit.mockImplementation(async () => state.allowed);
  state.capture.mockReset();
  state.capture.mockResolvedValue(undefined);
  state.notifyGiftLead.mockReset();
  state.notifyGiftLead.mockResolvedValue(undefined);
});

describe("POST /api/regala/solicitudes", () => {
  it("body válido → 200, ficha CRM con source regalo y aviso al dueño", async () => {
    const res = await call(VALID);
    expect(res.status).toBe(200);
    expect(state.capture).toHaveBeenCalledTimes(1);
    expect(state.capture.mock.calls[0][0]).toMatchObject({ email: "luis@correo.cl", name: "Luis", source: "regalo" });
    expect(state.notifyGiftLead).toHaveBeenCalledTimes(1);
  });

  it("honeypot → 200 idéntico, sin capture ni aviso", async () => {
    const res = await call({ ...VALID, website: "http://spam.example" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(state.capture).not.toHaveBeenCalled();
    expect(state.notifyGiftLead).not.toHaveBeenCalled();
  });

  it("sobre el límite → 429 sin capture", async () => {
    state.allowed = false;
    const res = await call(VALID);
    expect(res.status).toBe(429);
    expect(state.capture).not.toHaveBeenCalled();
  });

  it("inválido → 400 con issues", async () => {
    const res = await call({ ...VALID, buyerEmail: "nope" });
    expect(res.status).toBe(400);
    expect(state.capture).not.toHaveBeenCalled();
  });

  it("cuerpo gigante → 400", async () => {
    const res = await POST(new Request("http://localhost/x", { method: "POST", body: "{}", headers: { "content-length": "99999" } }));
    expect(res.status).toBe(400);
  });

  it("falla el aviso pero la ficha quedó → 200", async () => {
    state.notifyGiftLead.mockRejectedValue(new Error("smtp"));
    expect((await call(VALID)).status).toBe(200);
  });

  it("fallan ficha y aviso → 503", async () => {
    state.capture.mockRejectedValue(new Error("db"));
    state.notifyGiftLead.mockRejectedValue(new Error("smtp"));
    expect((await call(VALID)).status).toBe(503);
  });
});
