import { readFileSync } from "node:fs";
import { EMPTY_ATTRIBUTION } from "@/src/domain/course/attribution";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TRANSFER } from "@/lib/site";
import type { EmailContent } from "@/src/application/ports/mailer";
import {
  authEmailChange,
  authLoginCode,
  authRecovery,
  authVerificationCode,
  bookingHeldPending,
  bookingPaymentPending,
  bookingPaymentReminder,
  customerAccessCode,
  customerCancellation,
  customerConfirmation,
  customerCourtesyConfirmation,
  customerHoldExpired,
  customerPaymentNoSlot,
  customerReminder,
  customerReschedule,
  customerRescheduleFailed,
  customerReschedulePaymentLink,
  ownerDuplicatePayment,
  ownerNeedsReview,
  ownerNotification,
  ownerTransferDeclared,
  trialConfirmation,
  customerCourtesyCancelled,
  newsletterWelcome,
  courseEnrollmentCancelled,
  customerCourtesyRescheduled,
  courseSessionsScheduled,
  courseSessionMoved,
  courseSessionCancelled,
  courseSessionReminder,
  practiceBooked,
  practiceMoved,
  practiceReleased,
  practiceGranted,
  ownerPracticeMoved,
  trialReminder,
  trialFollowUp,
  trialCreditExpiring,
  trialRescheduled,
  ownerTrialRescheduled,
  applicantConfirmation,
  courseEnrollmentPaid,
  courseEnrollmentPending,
  giftCertificate,
  ownerCoursePaid,
  courseEnrollmentRefunded,
  courseLeadConfirmation,
  ownerNewCourseLead,
  ownerNewGiftLead,
  courseReviewRequest,
  customerPointsBalance,
  beatcoinsExpiring,
  beatcoinsLaunch,
  beatcoinsDigest,
  beatcoinsExpired,
  ownerNewApplication,
  nurtureTip,
  nurtureTrial,
  nurtureCourse,
  nurtureCheckIn,
} from "./templates";

/**
 * Los correos del flujo público de reserva (y sus hermanos de forma) usan el design system
 * de la superficie de reservas — CLAUDE.md → Brand guardrails. El resto sigue en el shell
 * clásico hasta migrarlo; este test fija la frontera en las dos direcciones.
 */
const wa = "https://wa.me/56962803298";
const MAPS = "https://www.google.com/maps/search/?api=1&query=Los+Chercanes+78a";
const place = { address: "Los Chercanes 78a, Viña del Mar", mapsUrl: MAPS };
const links = { statusUrl: "https://www.fotfstudios.cl/reserva/estado", calendarUrl: "https://calendar.google.com/x", accountUrl: "https://www.fotfstudios.cl/cuenta" };
const parts = { date: "Viernes 16 de octubre", time: "18:00–20:00", duration: "2 h" };
const when = "viernes 16 de octubre, 18:00–20:00 h";
const view = { name: "Ana", when, parts, total: "$24.000", lines: [{ description: "Sala de ensayo DJ · 2 h", amount: "$24.000" }] };
const pending = { termsUrl: "https://www.fotfstudios.cl/terminos", whatsappUrl: wa, transfer: TRANSFER, ...place };

const IN_SCOPE: [string, () => EmailContent][] = [
  ["authLoginCode", () => authLoginCode({ token: "48213907", confirmUrl: "https://x/confirm" })],
  ["authRecovery", () => authRecovery({ token: "48213907", confirmUrl: "https://x/confirm" })],
  ["authEmailChange", () => authEmailChange({ token: "48213907", confirmUrl: "https://x/confirm" })],
  ["authVerificationCode", () => authVerificationCode({ token: "48213907" })],
  ["bookingHeldPending", () => bookingHeldPending({ name: "Ana", when, parts, total: "$24.000", payBy: "viernes 16 de octubre, 15:40 h" }, pending)],
  ["bookingPaymentReminder", () => bookingPaymentReminder({ name: "Ana", when, parts, total: "$24.000", payBy: "viernes 16 de octubre, 15:40 h" }, pending)],
  ["bookingPaymentPending", () => bookingPaymentPending({ name: "Ana", when, parts, total: "$24.000", initPoint: "https://mp/x", expiresInHours: 72 }, pending)],
  ["ownerTransferDeclared", () => ownerTransferDeclared({ name: "Ana", email: "ana@e.cl", when, total: "$24.000", holdUntil: "15:40 h", adminUrl: "https://x/admin/reservas/r1" })],
  ["customerConfirmation", () => customerConfirmation(view, { ...place, whatsappUrl: wa, links })],
  ["trialConfirmation", () => trialConfirmation({ ...view, creditDays: 30 }, { ...place, whatsappUrl: wa, links })],
  ["ownerNotification", () => ownerNotification({ ...view, email: "ana@e.cl", method: "Mercado Pago", adminUrl: "https://x/admin/reservas/r1" })],
  ["customerPaymentNoSlot", () => customerPaymentNoSlot({ name: "Ana", when, total: "$24.000" }, { whatsappUrl: wa })],
  ["ownerNeedsReview", () => ownerNeedsReview({ when, total: "$24.000", email: "ana@e.cl", paymentId: "128734551" })],
  ["ownerDuplicatePayment", () => ownerDuplicatePayment({ when, email: "ana@e.cl", paymentId: "128734551", amount: "$24.000", storedMethod: "Transferencia" })],
  ["customerHoldExpired", () => customerHoldExpired({ name: "Ana", when, parts }, { whatsappUrl: wa, bookUrl: "https://x/reservar" })],
  ["customerReminder", () => customerReminder({ name: "Ana", when, parts }, { ...place, whatsappUrl: wa, statusUrl: links.statusUrl })],
  ["customerAccessCode", () => customerAccessCode({ name: "Ana", when, parts, code: "4821#" }, { ...place, whatsappUrl: wa })],
  ["customerReschedulePaymentLink", () => customerReschedulePaymentLink({ name: "Ana", oldWhen: "jueves 15 de octubre, 19:00–21:00 h", newWhen: when, amount: "$4.000", initPoint: "https://mp/x", expiresInHours: 2 }, { whatsappUrl: wa, termsUrl: "https://x/t" })],
  ["customerReschedule", () => customerReschedule({ name: "Ana", when, parts, refunded: null, refundedOffline: false }, { ...place, whatsappUrl: wa, calendarUrl: links.calendarUrl })],
  ["customerRescheduleFailed", () => customerRescheduleFailed({ name: "Ana", when, refunded: "$4.000", kept: true }, { whatsappUrl: wa })],
  ["customerCancellation", () => customerCancellation({ name: "Ana", when, parts, refunded: "$24.000" }, { whatsappUrl: wa, bookUrl: "https://x/reservar" })],
];

// Curso y cortesías (migrados en la segunda tanda).
const course = { ...place, whatsappUrl: wa, courseUrl: "https://x/cuenta/curso" };
const sessions = [{ n: 1, title: "Fundamentos", when, instructor: "Benja" }, { n: 2, title: "Mezcla", when, instructor: null }];
const credit = { name: "Ana", amount: "$15.000", expiresOn: "viernes 13 de noviembre" };
const owner = { name: "Ana", email: "ana@e.cl", phone: "+56912345678", before: "jueves 15 de octubre, 19:00–20:00 h", after: when, adminUrl: "https://x/admin" };
IN_SCOPE.push(
  ["customerCourtesyConfirmation", () => customerCourtesyConfirmation({ name: "Ana", when, parts, addonNames: ["Grabación de audio"] }, { ...place, whatsappUrl: wa, termsUrl: "https://x/t", privacyUrl: "https://x/p", links: { calendarUrl: "https://x/c", accountUrl: "https://x/a" } })],
  ["customerCourtesyCancelled", () => customerCourtesyCancelled({ name: "Ana", when, parts }, { whatsappUrl: wa })],
  ["customerCourtesyRescheduled", () => customerCourtesyRescheduled({ name: "Ana", oldWhen: owner.before, when }, { ...place, whatsappUrl: wa, calendarUrl: "https://x/c" })],
  ["courseSessionsScheduled", () => courseSessionsScheduled({ name: "Ana", sessions }, course)],
  ["courseSessionMoved", () => courseSessionMoved({ name: "Ana", n: 3, title: "Mezcla", before: owner.before, after: when }, course)],
  ["courseSessionCancelled", () => courseSessionCancelled({ name: "Ana", n: 3, title: "Mezcla", when }, course)],
  ["courseSessionReminder", () => courseSessionReminder({ name: "Ana", when, n: 3, title: "Mezcla", instructor: "Benja" }, course)],
  ["practiceBooked", () => practiceBooked({ name: "Ana", when, parts, hoursLeft: 3 }, course)],
  ["practiceMoved", () => practiceMoved({ name: "Ana", before: owner.before, after: when }, course)],
  ["practiceReleased", () => practiceReleased({ name: "Ana", when, parts, hoursLeft: 4 }, course)],
  ["practiceGranted", () => practiceGranted({ name: "Ana", hours: 3, hoursLeft: 5 }, course)],
  ["ownerPracticeMoved", () => ownerPracticeMoved({ ...owner, accessLoaded: false })],
  ["trialReminder", () => trialReminder({ name: "Ana", when, parts }, { ...place, whatsappUrl: wa })],
  ["trialFollowUp", () => trialFollowUp(credit, { courseUrl: "https://x/curso-dj", whatsappUrl: wa })],
  ["trialCreditExpiring", () => trialCreditExpiring(credit, { courseUrl: "https://x/curso-dj", whatsappUrl: wa })],
  ["trialRescheduled", () => trialRescheduled({ name: "Ana", before: owner.before, after: when }, { ...place, whatsappUrl: wa, calendarUrl: "https://x/c" })],
  ["ownerTrialRescheduled", () => ownerTrialRescheduled(owner)],
);

// Inscripción del curso (tercera tanda).
const lead = { name: "Ana", email: "ana@e.cl", phone: "+56912345678", plan: "individual", experience: "controlador", availability: "tardes", message: "Hola\nquiero partir", attribution: EMPTY_ATTRIBUTION } as const;
IN_SCOPE.push(
  ["courseEnrollmentPaid", () => courseEnrollmentPaid({ name: "Ana", generation: "P0001", total: "$249.990", sessions: [] }, { ...place, whatsappUrl: wa })],
  ["courseEnrollmentPending", () => courseEnrollmentPending({ name: "Ana", generation: "P0001", total: "$249.990", initPoint: "https://mp/x", expiresInHours: 72 }, { termsUrl: "https://x/t", whatsappUrl: wa })],
  ["giftCertificate", () => giftCertificate({ code: "FOTF-ABCD-2345-WXYZ", recipientName: "Ana", buyerName: "Luis", message: "¡Feliz cumple!", expiresAt: new Date("2027-04-01T02:59:59Z"), whatsappUrl: wa })],
  ["ownerCoursePaid", () => ownerCoursePaid({ name: "Ana", generation: "P0001", total: "$249.990", method: "Transferencia" })],
  ["courseEnrollmentCancelled", () => courseEnrollmentCancelled({ name: "Ana", generation: "P0001" }, { whatsappUrl: wa })],
  ["courseEnrollmentRefunded", () => courseEnrollmentRefunded({ name: "Ana", generation: "P0001", refunded: "$249.990" }, { whatsappUrl: wa })],
  ["courseLeadConfirmation", () => courseLeadConfirmation({ name: "Ana" }, { whatsappUrl: wa })],
  ["ownerNewCourseLead", () => ownerNewCourseLead({ ...lead })],
  ["ownerNewGiftLead", () => ownerNewGiftLead({ buyerName: "Luis", buyerEmail: "luis@e.cl", buyerPhone: "+56912345678", recipientName: "Ana", message: "¡Feliz Navidad!\nUn abrazo" })],
  ["courseReviewRequest", () => courseReviewRequest({ name: "Ana" }, { reviewUrl: "https://g.page/r/x", whatsappUrl: wa })],
);

// Beatcoins y marketing (cuarta tanda).
const acct = { whatsappUrl: wa, bookUrl: "https://www.fotfstudios.cl/reservar", accountUrl: "https://www.fotfstudios.cl/cuenta" };
IN_SCOPE.push(
  ["customerPointsBalance", () => customerPointsBalance({ name: "Ana", points: "1.200", value: "$1.200" }, acct)],
  ["beatcoinsExpiring", () => beatcoinsExpiring({ name: "Ana", expiring: "800", value: "$800", expiresOn: "10 de noviembre", permanent: "400" }, acct)],
  ["beatcoinsLaunch", () => beatcoinsLaunch({ name: "Ana", balance: "1.200", value: "$1.200", from: "10 de noviembre de 2026" }, { ...acct, termsUrl: "https://www.fotfstudios.cl/terminos" })],
  ["beatcoinsDigest", () => beatcoinsDigest({ name: "Ana", month: "octubre 2026", balance: "1.200", value: "$1.200", expiry: "800 vencen el 10 de noviembre." }, { ...acct, unsubscribeUrl: "https://www.fotfstudios.cl/baja-resumen/t" })],
  ["beatcoinsExpired", () => beatcoinsExpired({ name: "Ana", expired: "800", remaining: "400" }, acct)],
  ["newsletterWelcome", () => newsletterWelcome({ unsubscribeUrl: "https://www.fotfstudios.cl/baja/t", blogUrl: "https://www.fotfstudios.cl/blog" })],
  ["ownerNewApplication", () => ownerNewApplication({ name: "Ana", email: "ana@e.cl", phone: "+56912345678", format: "clases", availability: "tardes", mixUrl: "https://soundcloud.com/x", instagram: "@ana", genres: "house", pitch: "Toco hace 3 años" } as Parameters<typeof ownerNewApplication>[0])],
  ["applicantConfirmation", () => applicantConfirmation({ name: "Ana" }, { whatsappUrl: wa })],
);

// Nurture del lead magnet (/guia-dj): correos de marketing, cada uno con baja.
const nurt = { unsubscribeUrl: "https://www.fotfstudios.cl/baja/t", whatsappUrl: wa };
IN_SCOPE.push(
  ["nurtureTip", () => nurtureTip({ name: "Ana" }, { ...nurt, guideUrl: "https://www.fotfstudios.cl/guia-pendrive-dj" })],
  ["nurtureTrial", () => nurtureTrial({ name: "Ana" }, { ...nurt, trialUrl: "https://www.fotfstudios.cl/reservar" })],
  ["nurtureCourse", () => nurtureCourse({ name: "Ana" }, { ...nurt, courseUrl: "https://www.fotfstudios.cl/curso-dj", testimonial: { quote: "Increíble experiencia", name: "Martín" } })],
  ["nurtureCheckIn", () => nurtureCheckIn({ name: "Ana" }, nurt)],
);

describe("correos del flujo de reserva — design system", () => {
  it.each(IN_SCOPE)("%s usa el shell del design system (fuentes, logo PNG, sin Arial de cuerpo)", (name, make) => {
    const m = make();
    expect(m.template).toBe(name);
    expect(m.html).toContain("'Space Grotesk',Arial");
    expect(m.html).toContain("@font-face{font-family:'Anton'");
    expect(m.html).toContain('src="https://www.fotfstudios.cl/email/fotf-mini-cream.png"');
    expect(m.html).not.toContain("font-family:Arial,Helvetica,sans-serif;font-size:16px");
    expect(m.html).not.toContain("FOTF STUDIOS</p>");
  });

  it.each(IN_SCOPE)("%s: imágenes y fuentes absolutas https, nunca SVG (Gmail no lo renderiza)", (_name, make) => {
    const html = make().html;
    for (const [, src] of html.matchAll(/<img[^>]+src="([^"]+)"/g)) {
      expect(src).toMatch(/^https:\/\//);
      expect(src).not.toMatch(/\.svg$/i);
    }
    for (const [, url] of html.matchAll(/url\(([^)]+)\)/g)) expect(url).toMatch(/^https:\/\//);
  });

  it.each(IN_SCOPE)("%s: un solo CTA naranja como máximo", (_name, make) => {
    const ctas = make().html.match(/<td align="center" bgcolor="#ff4d1d"/gi) ?? [];
    expect(ctas.length).toBeLessThanOrEqual(1);
  });

  it.each(IN_SCOPE)("%s: nunca ofrece efectivo", (_name, make) => {
    const m = make();
    for (const body of [m.subject, m.html, m.text]) expect(body).not.toMatch(/efectivo/i);
  });

  it("el PIN de la puerta nunca va en el asunto (se ve en la notificación del bloqueo)", () => {
    const m = customerAccessCode({ name: "Ana", when, parts, code: "4821#" }, { ...place, whatsappUrl: wa });
    expect(m.subject).not.toContain("4821");
    expect(m.html).toContain("4821#");
    expect(m.text).toContain("4821#");
  });

  it("los avisos al dueño se marcan internos y no llevan el pie del cliente", () => {
    for (const [, make] of IN_SCOPE.filter(([name]) => name.startsWith("owner"))) {
      const html = make().html;
      expect(html).toContain("AVISO INTERNO · SOLO EQUIPO FOTF");
      expect(html).not.toContain("Recibes este correo porque reservaste");
    }
  });

  it("el pie del cliente trae dirección, WhatsApp e Instagram cuando el servicio los pasa", () => {
    const m = customerConfirmation(view, { ...place, whatsappUrl: wa, links, instagramUrl: "https://instagram.com/fotfstudios" });
    expect(m.html).toContain("Recibes este correo porque reservaste en fotfstudios.cl.");
    expect(m.html).toContain('href="https://instagram.com/fotfstudios"');
    expect(m.html).toContain(`href="${MAPS.replace(/&/g, "&amp;")}"`);
  });

  it("la ficha parte el horario cuando hay `parts`; sin ellas, una sola fila con `when`", () => {
    const con = customerReminder({ name: "Ana", when, parts }, { ...place, whatsappUrl: wa, statusUrl: links.statusUrl }).html;
    expect(con).toContain("Viernes 16 de octubre");
    expect(con).toMatch(/>Fecha</);
    const sin = customerReminder({ name: "Ana", when }, { ...place, whatsappUrl: wa, statusUrl: links.statusUrl }).html;
    expect(sin).toMatch(/>Cuándo</);
    expect(sin).not.toMatch(/>Fecha</);
  });

  it("escapa nombre, código y email en las piezas nuevas (anti-XSS)", () => {
    const x = "<img src=x onerror=alert(1)>";
    expect(customerAccessCode({ name: x, when, parts, code: x }, { ...place, whatsappUrl: wa }).html).not.toContain(x);
    expect(ownerTransferDeclared({ name: x, email: x, when, total: "$1", holdUntil: "x", adminUrl: "https://x" }).html).not.toContain(x);
    expect(ownerNotification({ ...view, name: x, email: x, lines: [{ description: x, amount: "$1" }] }).html).not.toContain(x);
  });
});

describe("todos los correos usan dsShell (decisión del dueño, 2026-10-12)", () => {
  const src = readFileSync(join(process.cwd(), "src/application/notifications/templates.ts"), "utf8");
  it("no queda el shell clásico ni sus marcas en templates.ts", () => {
    expect(src).not.toMatch(/\bshell\(/);
    expect(src).not.toContain("FOTF STUDIOS</p>");
    expect(src).not.toContain("font-family:Arial,Helvetica,sans-serif;font-size:16px");
  });
  it("toda plantilla exportada está en la suite de arriba", () => {
    const exported = [...src.matchAll(/^export function (\w+)\(/gm)].map((m) => m[1]);
    const covered = new Set(IN_SCOPE.map(([name]) => name));
    // guideDelivery se identifica con su slug; está cubierta aparte (templates.test.ts).
    expect(exported.filter((n) => !covered.has(n) && n !== "guideDelivery")).toEqual([]);
  });
});

describe("N° de reserva (orderShort) en los correos con pedido", () => {
  const ref = "32c68e1f";
  const withRef: [string, () => EmailContent][] = [
    ["customerConfirmation", () => customerConfirmation({ ...view, ref }, { ...place, whatsappUrl: wa, links })],
    ["trialConfirmation", () => trialConfirmation({ ...view, ref, creditDays: 30 }, { ...place, whatsappUrl: wa, links })],
    ["customerCancellation", () => customerCancellation({ name: "Ana", when, parts, refunded: "$1", ref }, { whatsappUrl: wa })],
    ["customerReschedule", () => customerReschedule({ name: "Ana", when, parts, refunded: null, refundedOffline: false, ref }, { ...place, whatsappUrl: wa, calendarUrl: "c" })],
    ["bookingHeldPending", () => bookingHeldPending({ name: "Ana", when, parts, total: "$1", payBy: "x", ref }, pending)],
    ["bookingPaymentReminder", () => bookingPaymentReminder({ name: "Ana", when, parts, total: "$1", payBy: "x", ref }, pending)],
    ["bookingPaymentPending", () => bookingPaymentPending({ name: "Ana", when, parts, total: "$1", initPoint: "https://mp/x", expiresInHours: 72, ref }, pending)],
  ];

  it.each(withRef)("%s lo muestra en el eyebrow y en el texto, nunca en el asunto", (_n, make) => {
    const m = make();
    expect(m.html).toContain(`N° ${ref}`);
    expect(m.text).toContain(`N° de reserva: ${ref}`);
    expect(m.subject).not.toContain(ref);
  });

  it("al cliente dice 'Reserva N°'; al dueño, 'Para el estudio · N°'", () => {
    expect(customerConfirmation({ ...view, ref }, { ...place, whatsappUrl: wa, links }).html).toContain(`Reserva N° ${ref}`);
    expect(ownerNotification({ ...view, ref, email: "a@e.cl" }).html).toContain(`Para el estudio · N° ${ref}`);
  });

  it("sin ref el eyebrow queda como antes", () => {
    const m = customerConfirmation(view, { ...place, whatsappUrl: wa, links });
    expect(m.html).toContain(">Tu reserva</p>");
    expect(m.text).not.toContain("N° de reserva");
  });
});

describe("reembolso según cómo se pagó", () => {
  const base = { name: "Ana", when, parts, refunded: "$7.990" };
  it("pagado por transferencia: 'te devolvemos por transferencia', fila Devolución (pendiente), sin tarjeta ni efectivo", () => {
    const m = customerCancellation({ ...base, refundOffline: true }, { whatsappUrl: wa });
    expect(m.html).toMatch(/Te devolvemos <strong[^>]*>\$7\.990<\/strong> por transferencia; te escribimos para coordinarla/);
    expect(m.html).toContain(">Devolución<");
    expect(m.text).toContain("Te devolvemos $7.990 por transferencia");
    for (const body of [m.html, m.text]) {
      expect(body).not.toMatch(/tarjeta|efectivo/i);
      expect(body).not.toContain("medio de pago original");
    }
  });

  it("pagado con Mercado Pago: el copy de siempre (medio de pago original)", () => {
    const m = customerCancellation({ ...base, refundOffline: false }, { whatsappUrl: wa });
    expect(m.html).toContain("Te reembolsamos al medio de pago original");
    expect(m.html).toContain(">Reembolso<");
  });

  it("Beatcoins repuestos ganan a refundOffline (no hubo plata)", () => {
    const m = customerCancellation({ ...base, refunded: null, restoredPoints: 7990, refundOffline: true }, { whatsappUrl: wa });
    expect(m.html).toContain("Te repusimos");
    expect(m.html).not.toContain("por transferencia");
  });
});

describe("N° en los avisos al dueño que apuntan a un pedido", () => {
  const ref = "0119b25b";
  it.each([
    ["ownerTransferDeclared", () => ownerTransferDeclared({ name: "Ana", email: "a@e.cl", when, total: "$1", holdUntil: "x", adminUrl: "https://x", ref })],
    ["ownerNeedsReview", () => ownerNeedsReview({ when, total: "$1", email: "a@e.cl", paymentId: "1", ref })],
    ["ownerDuplicatePayment", () => ownerDuplicatePayment({ when, email: "a@e.cl", paymentId: "1", amount: "$1", storedMethod: null, ref })],
  ] as [string, () => EmailContent][])("%s: 'Para el estudio · N°' y el N° en el texto", (_n, make) => {
    const m = make();
    expect(m.html).toContain(`Para el estudio · N° ${ref}`);
    expect(m.text).toContain(`N° ${ref}`);
  });
});

describe("reembolso de la inscripción según cómo se pagó", () => {
  it("transferencia: te devolvemos por transferencia, fila Devolución, sin tarjeta", () => {
    const m = courseEnrollmentRefunded({ name: "Ana", generation: "P0001", refunded: "$249.990", refundOffline: true }, { whatsappUrl: wa });
    expect(m.html).toMatch(/Te devolvemos <strong[^>]*>\$249\.990<\/strong> por transferencia/);
    expect(m.html).toContain(">Devolución<");
    for (const body of [m.html, m.text]) expect(body).not.toMatch(/tarjeta|efectivo|medio de pago original/i);
  });
  it("Mercado Pago: al medio de pago original", () => {
    const m = courseEnrollmentRefunded({ name: "Ana", generation: "P0001", refunded: "$249.990" }, { whatsappUrl: wa });
    expect(m.html).toContain("al medio de pago original");
  });
  it("sin reembolso: ni una palabra de dinero", () => {
    const m = courseEnrollmentRefunded({ name: "Ana", generation: "P0001", refunded: null }, { whatsappUrl: wa });
    expect(m.html).not.toMatch(/\$|reembols|devolvemos/i);
  });
});
