import type { Metadata } from "next";
import Link from "next/link";
import Logo from "@/components/Logo";
import Button from "@/components/ds/Button";
import { dsFonts } from "@/components/ds/fonts";
import "@/components/ds/ds.css";
import { pageMetadata } from "@/lib/seo";
import { jsonLdHtml } from "@/lib/json-ld";
import { SITE_URL } from "@/lib/site";
import { formatCLP } from "@/lib/pricing";
import { PROGRAMA } from "@/lib/curso-content";
import { GIFT_COURSE_AMOUNT_CLP } from "@/src/domain/course/gift";
import RegaloForm from "./_components/RegaloForm";

// ≤155 caracteres: Google corta lo que sobra.
const DESCRIPTION =
  "Regala el Curso de DJ 1:1 de FOTF Studios en Viña del Mar: certificado por correo, $249.990, canjeable por WhatsApp hasta el 31 de marzo de 2027.";

// Declarar openGraph corta la herencia de la imagen: esta ruta trae su propio par OG.
export const metadata: Metadata = pageMetadata({
  title: "Regala el Curso de DJ esta Navidad",
  description: DESCRIPTION,
  path: "/regala-dj",
});

const PRECIO = formatCLP(GIFT_COURSE_AMOUNT_CLP);
const VIGENCIA = "31 de marzo de 2027";

const PASOS = [
  { n: "01", title: "Compras el regalo", line: `Nos dejas tus datos acá, te escribimos por WhatsApp y coordinamos el pago de ${PRECIO}.` },
  { n: "02", title: "Recibes el certificado", line: "Te llega por correo, listo para reenviar o imprimir, con el nombre de quien lo recibe, tu mensaje y un código único." },
  { n: "03", title: "Lo canjea por WhatsApp", line: `Quien recibe el regalo nos escribe con su código, elegimos las fechas juntos y parte su curso. Vale hasta el ${VIGENCIA}.` },
] as const;

const INCLUYE = [
  `${PROGRAMA.sesiones} clases 1:1 con un DJ, en equipos Pioneer de club`,
  `${PROGRAMA.horasPractica} h de práctica libre en la sala`,
  "Set final grabado en audio y video",
] as const;

const FAQ = [
  { q: "¿Cómo le llega el regalo?", a: "Por correo, como un certificado de regalo con un código único. Lo puedes reenviar tú o dejar que te lo mandemos directo a quien lo recibe." },
  { q: "¿Hasta cuándo se puede canjear?", a: `Todos los regalos de esta oferta de Navidad se canjean hasta el ${VIGENCIA}. Pasada esa fecha el código vence.` },
  { q: "¿Y si nunca ha tocado?", a: "Mejor todavía: el curso es 1:1 y parte desde cero. No necesita equipos ni experiencia, solo ganas." },
  { q: "¿Puedo regalarlo si no vive en Viña del Mar?", a: "Sí, pero las clases son presenciales en nuestra sala de Viña del Mar, así que quien lo reciba tendría que venir." },
  { q: "¿Cómo pago?", a: "No se paga en esta página. Después de tu solicitud te escribimos por WhatsApp y coordinamos el pago por un medio seguro; recién ahí emitimos el certificado." },
] as const;

const productLd = {
  "@context": "https://schema.org",
  "@type": "Product",
  name: "Certificado de regalo: Curso de DJ 1:1",
  description: DESCRIPTION,
  url: `${SITE_URL}/regala-dj`,
  brand: { "@type": "Brand", name: "FOTF Studios" },
  offers: {
    "@type": "Offer",
    price: GIFT_COURSE_AMOUNT_CLP,
    priceCurrency: "CLP",
    priceValidUntil: "2027-03-31",
    availability: "https://schema.org/InStock",
    url: `${SITE_URL}/regala-dj`,
  },
};

const faqLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
};

const breadcrumbLd = {
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "Inicio", item: SITE_URL },
    { "@type": "ListItem", position: 2, name: "Curso de DJ", item: `${SITE_URL}/curso-dj` },
    { "@type": "ListItem", position: 3, name: "Regala el Curso de DJ", item: `${SITE_URL}/regala-dj` },
  ],
};

const FOOTER_LINKS = [
  { href: "/", label: "Sala de ensayo" },
  { href: "/curso-dj", label: "Curso de DJ" },
  { href: "/privacidad", label: "Privacidad" },
  { href: "/terminos", label: "Términos" },
] as const;

export default function RegalaDjPage() {
  return (
    // Design system del curso, acotado a este wrapper. Sin transform/filter/backdrop-filter
    // aquí: sería el containing block del cursor y del banner (position: fixed).
    <div className={`fotf-ds ${dsFonts} min-h-screen`}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml([productLd, faqLd, breadcrumbLd]) }} />

      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[rgba(10,10,10,0.8)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1120px] items-center justify-between gap-4 px-5 py-2">
          <Link href="/" aria-label="FOTF Studios — volver al inicio" className="rounded-[var(--radius-sm)]">
            <Logo variant="mini" color="cream" height={48} />
          </Link>
          <Button size="sm" href="#regalar">
            Regalar el curso
          </Button>
        </div>
      </header>

      <main>
        <section className="mx-auto flex max-w-[1120px] flex-col gap-6 px-5 pt-12 pb-14 md:pt-20">
          <p className="ds-eyebrow m-0 text-[var(--accent)]">Navidad 2026 · Certificado de regalo</p>
          <h1 className="ds-h1">
            Regala el Curso de DJ <span className="text-[var(--accent)]">esta Navidad</span>
          </h1>
          <p className="m-0 max-w-[640px] text-[clamp(17px,2.2vw,21px)] leading-normal text-pretty text-[var(--grey-200)]">
            Un regalo que no se guarda en un cajón: clases 1:1 con un DJ, en equipos Pioneer de club, en nuestra sala
            en Viña del Mar. Le llega por correo y lo canjea cuando quiera, hasta el {VIGENCIA}.
          </p>
          <div className="flex max-w-[440px] flex-col gap-3">
            <Button size="lg" glow fullWidth href="#regalar">
              Regalar el curso · {PRECIO}
            </Button>
            <p className="m-0 text-sm leading-snug text-[var(--text-muted)]">
              Canjeable por WhatsApp hasta el {VIGENCIA}.
            </p>
          </div>
        </section>

        <section aria-labelledby="que-es-h" className="mx-auto flex max-w-[1120px] flex-col gap-6 px-5 py-18">
          <div className="flex flex-col gap-3">
            <p className="ds-eyebrow m-0 text-[var(--accent)]">Qué es</p>
            <h2 id="que-es-h" className="ds-h2">El curso completo, en un certificado</h2>
          </div>
          <p className="m-0 max-w-[640px] text-[17px] leading-relaxed text-pretty text-[var(--grey-200)]">
            Es el mismo Curso de DJ 1:1 que damos en la sala, para quien parte desde cero. No hace falta tener equipos
            ni saber mezclar. Esto es lo que incluye:
          </p>
          <ul className="m-0 flex max-w-[640px] list-none flex-col gap-2.5 p-0">
            {INCLUYE.map((t) => (
              <li key={t} className="flex gap-3 text-[16px] leading-snug text-[var(--text-secondary)]">
                <span aria-hidden="true" className="mt-[7px] h-[6px] w-[6px] shrink-0 rounded-[1px] bg-[var(--accent)]" />
                {t}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="pasos-h" className="mx-auto flex max-w-[1120px] flex-col gap-8 px-5 py-18">
          <div className="flex flex-col gap-3">
            <p className="ds-eyebrow m-0 text-[var(--accent)]">Cómo funciona</p>
            <h2 id="pasos-h" className="ds-h2">Tres pasos</h2>
          </div>
          <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-7 p-0">
            {PASOS.map((p) => (
              <li key={p.n} className="flex flex-col gap-2.5 border-t-2 border-[var(--accent)] pt-[18px]">
                <span className="ds-mono text-[13px] text-[var(--text-muted)]">{p.n}</span>
                <h3 className="m-0 text-xl font-medium">{p.title}</h3>
                <p className="m-0 text-[15px] leading-normal text-pretty text-[var(--text-secondary)]">{p.line}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="precio-h" className="mx-auto flex max-w-[1120px] flex-col gap-4 px-5 py-18">
          <p className="ds-eyebrow m-0 text-[var(--accent)]">Precio</p>
          <h2 id="precio-h" className="ds-h2">{PRECIO}</h2>
          <p className="m-0 max-w-[560px] text-[17px] leading-relaxed text-pretty text-[var(--grey-200)]">
            Un solo pago por el curso completo. El certificado se puede canjear hasta el {VIGENCIA}; pasada esa fecha
            el código vence.
          </p>
        </section>

        <section id="regalar" aria-labelledby="regalar-h" className="scroll-mt-16 border-y border-[var(--border-subtle)] bg-[var(--surface-card)]">
          <div className="mx-auto flex max-w-[720px] flex-col gap-7 px-5 py-18">
            <div className="flex flex-col gap-3">
              <p className="ds-eyebrow m-0 text-[var(--accent)]">Regalar · {PRECIO}</p>
              <h2 id="regalar-h" className="ds-h2">Cuéntanos a quién se lo regalas</h2>
              <p className="m-0 text-[17px] leading-relaxed text-pretty text-[var(--grey-200)]">
                Déjanos tus datos y, si quieres, el nombre de quien lo recibe y un mensaje para el certificado. Te
                escribimos por WhatsApp para coordinar el pago.
              </p>
            </div>
            <RegaloForm />
          </div>
        </section>

        <section aria-labelledby="faq-h" className="mx-auto flex max-w-[720px] flex-col gap-6 px-5 py-18">
          <div className="flex flex-col gap-3">
            <p className="ds-eyebrow m-0 text-[var(--accent)]">Preguntas frecuentes</p>
            <h2 id="faq-h" className="ds-h2">Antes de regalar</h2>
          </div>
          <div className="flex flex-col border-t border-[var(--border-strong)]">
            {FAQ.map((f, i) => (
              <details key={f.q} className="ds-faq border-b border-[var(--border-strong)]" open={i === 0}>
                <summary className="flex min-h-[60px] items-center justify-between gap-4 py-4 text-[17px] font-medium">
                  <span>{f.q}</span>
                  <span aria-hidden="true" className="ds-faq-sign ds-mono text-xl text-[var(--accent)]" />
                </summary>
                <p className="m-0 pb-5 text-[15px] leading-relaxed text-pretty text-[var(--text-secondary)]">{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-subtle)]">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-8 px-5 pt-10 pb-12">
          <div className="flex flex-wrap items-center justify-between gap-6">
            <Logo variant="lockup" color="cream" height={96} />
            <p className="ds-eyebrow m-0 text-[var(--text-muted)]">Sala de ensayo DJ · Viña del Mar</p>
          </div>
          <nav aria-label="Pie de página">
            <ul className="m-0 flex list-none flex-wrap gap-x-6 gap-y-2 p-0 text-sm text-[var(--text-secondary)]">
              {FOOTER_LINKS.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="rounded-[var(--radius-sm)] transition-colors hover:text-[var(--text-primary)]">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </footer>
    </div>
  );
}
