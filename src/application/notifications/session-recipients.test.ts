import { describe, expect, it, vi } from "vitest";
import { sendToEach, sessionRecipients } from "./session-recipients";

const base = { customerName: "Ana y Benja", customerEmail: "ana@e.cl", phone: null, whatsappOptIn: false };
const ana = { enrollmentId: "a", name: "Ana", email: "ana@e.cl" };
const benja = { enrollmentId: "b", name: "Benja", email: "benja@e.cl" };

describe("sessionRecipients", () => {
  it("sin personas, el contacto de la reserva", () => {
    expect(sessionRecipients(base)).toEqual([{ name: "Ana y Benja", email: "ana@e.cl", phone: null, whatsappOptIn: false }]);
    expect(sessionRecipients({ ...base, customerEmail: null })).toEqual([]);
  });

  it("dúo: cada uno con su nombre; solo el segundo lleva sufijo de WhatsApp", () => {
    expect(sessionRecipients({ ...base, people: [ana, benja] })).toEqual([ana, { ...benja, dedupeSuffix: ":b" }]);
  });
});

describe("sendToEach", () => {
  const people = sessionRecipients({ ...base, people: [ana, benja] });

  it("si falla uno, el otro igual recibe y no lanza (reintentar le repetiría el aviso)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn(async (p: { email: string }) => {
      if (p.email === "ana@e.cl") throw new Error("down");
    });
    await expect(sendToEach(people, "[t]", "r1", send)).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });

  it("si no le llegó a nadie, lanza para que se reintente", async () => {
    await expect(sendToEach(people, "[t]", "r1", async () => Promise.reject(new Error("down")))).rejects.toThrow("down");
  });
});
