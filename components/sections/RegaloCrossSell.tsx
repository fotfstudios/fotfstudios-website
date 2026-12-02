import Link from "next/link";

/**
 * Cruce hacia el regalo del Curso de DJ (/regala-dj) en la home y al pie de los
 * artículos. No es una reserva, así que va con un Link plano (sin BookingCta ni
 * gate bookingOnline()). El precio y la vigencia viven en la landing del regalo.
 */
export default function RegaloCrossSell({ placement = "articulo" }: { placement?: string }) {
  return (
    <section aria-labelledby="regalo-cta-h" data-placement={placement} className="border-t hairline bg-ink-soft/40">
      <div className="mx-auto max-w-3xl px-6 py-16 text-center md:py-20">
        <p className="label-sm text-gold">Para regalar</p>
        <h2 id="regalo-cta-h" className="font-display mt-4 text-bone text-[clamp(2rem,6vw,3.5rem)]">
          Regala el Curso de DJ
        </h2>
        <p className="mx-auto mt-4 max-w-md leading-relaxed text-bone-dim">
          ¿Conoces a alguien que siempre quiso aprender a pinchar? Regálale el curso 1:1 en Viña: tú lo
          compras, le llega un certificado y lo canjea cuando quiera.
        </p>
        <div className="mt-8 flex justify-center">
          <Link
            href="/regala-dj"
            className="group inline-flex items-center gap-3 bg-gold px-8 py-4 label text-ink transition-transform"
          >
            Regalar el curso
            <span aria-hidden className="transition-transform group-hover:translate-x-1">
              →
            </span>
          </Link>
        </div>
      </div>
    </section>
  );
}
