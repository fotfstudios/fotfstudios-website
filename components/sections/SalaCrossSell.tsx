import { BookingCta } from "@/components/BookingCta";

/**
 * Cruce hacia la reserva de sala al pie de los artículos y el blog: el lector ya
 * está en modo "aprender a mezclar", así que el paso natural es practicar en la
 * cabina. Reutiliza BookingCta — hereda el gate bookingOnline(), la caída a
 * WhatsApp cuando la reserva en línea está apagada, y emite booking_cta_click con
 * `placement`, de modo que el cruce quede medible en el embudo.
 */
export default function SalaCrossSell({ placement = "articulo" }: { placement?: string }) {
  return (
    <section aria-labelledby="sala-cta-h" className="border-t hairline bg-ink-soft/40">
      <div className="mx-auto max-w-3xl px-6 py-16 text-center md:py-20">
        <p className="label-sm text-gold">¿Listo para practicar?</p>
        <h2 id="sala-cta-h" className="font-display mt-4 text-bone text-[clamp(2rem,6vw,3.5rem)]">
          Reserva una hora de sala
        </h2>
        <p className="mx-auto mt-4 max-w-md leading-relaxed text-bone-dim">
          2× Pioneer XDJ-1000MK2, Pioneer DJM-450 y monitores Pioneer DJ VM-50, en una sala aislada
          acústicamente. Eliges día y hora, pagas en línea y queda reservada.
        </p>
        <div className="mt-8 flex justify-center">
          <BookingCta
            placement={placement}
            waMessage="Hola, quiero reservar una hora de sala."
            className="group inline-flex items-center gap-3 bg-gold px-8 py-4 label text-ink transition-transform"
          >
            Reservar una hora
            <span aria-hidden className="transition-transform group-hover:translate-x-1">
              →
            </span>
          </BookingCta>
        </div>
      </div>
    </section>
  );
}
