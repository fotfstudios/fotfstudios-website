import { TRANSFER } from "@/lib/site";
import { describe, expect, it, vi } from "vitest";
import type { NotificationRepository } from "@/src/application/ports/notifications";
import { NotificationService } from "./notification-service";

/** notifyPracticeGranted: el admin SUMA horas de práctica → correo al alumno (sin .ics). */
type Sent = { to: string; template?: string; subject: string; html: string; text: string; attachments?: unknown };

function make() {
  const mailer = { send: vi.fn<(m: Sent) => Promise<void>>(async () => {}) };
  const repo = {} as unknown as NotificationRepository;
  const service = new NotificationService(
    mailer,
    repo,
    {
      ownerEmail: "dueno@fotfstudios.cl",
      siteUrl: "https://www.fotfstudios.cl",
      tz: "America/Santiago",
      address: "Los Chercanes 78a, Viña del Mar",
      mapsUrl: "https://maps",
      whatsappUrl: "https://wa.me/56962803298",
      termsUrl: "https://www.fotfstudios.cl/terminos",
      privacyUrl: "https://www.fotfstudios.cl/privacidad",
      transfer: TRANSFER,
      ownerWhatsapp: null,
    },
    null,
  );
  return { service, mailer };
}

describe("notifyPracticeGranted", () => {
  it("sin email devuelve false y no envía", async () => {
    const { service, mailer } = make();
    expect(await service.notifyPracticeGranted({ name: "Ana", email: null, hours: 3, hoursLeft: 5 })).toBe(false);
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it("plural: 3 horas sumadas, te quedan 5 horas", async () => {
    const { service, mailer } = make();
    expect(await service.notifyPracticeGranted({ name: "Ana", email: "ana@e.cl", hours: 3, hoursLeft: 5 })).toBe(true);
    expect(mailer.send).toHaveBeenCalledTimes(1);
    const m = mailer.send.mock.calls[0][0];
    expect(m.to).toBe("ana@e.cl");
    expect(m.template).toBe("practiceGranted");
    expect(m.subject).toBe("Sumamos 3 horas a tu práctica libre");
    expect(m.text).toContain("Te quedan 5 horas");
    expect(m.html).toContain("Te quedan 5 horas");
    expect(m.attachments).toBeUndefined();
  });

  it("singular: 1 hora sumada, te queda 1 hora", async () => {
    const { service, mailer } = make();
    await service.notifyPracticeGranted({ name: null, email: "ana@e.cl", hours: 1, hoursLeft: 1 });
    const m = mailer.send.mock.calls[0][0];
    expect(m.subject).toBe("Sumamos 1 hora a tu práctica libre");
    expect(m.text).toContain("Te queda 1 hora");
    expect(m.html).toContain("Te queda 1 hora");
  });
});
