import Link from "next/link";
import { dsButtonClass } from "@/components/ds/Button";

/** Cruce compacto hacia /regala-dj: el curso también se puede regalar. */
export default function DsRegalo() {
  return (
    <section aria-labelledby="regalo-h" className="border-y border-[var(--border-subtle)] bg-[var(--surface-card)]">
      <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-6 px-5 py-12">
        <div className="flex max-w-[640px] flex-col gap-2">
          <p className="ds-eyebrow m-0 text-[var(--accent)]">Para regalar</p>
          <h2 id="regalo-h" className="m-0 text-[17px] leading-relaxed font-normal text-pretty text-[var(--grey-200)]">
            ¿Es para alguien más? Regálale el Curso de DJ: tú lo compras y lo canjea cuando quiera.
          </h2>
        </div>
        <Link href="/regala-dj" className={dsButtonClass({ variant: "primary", size: "lg" })}>
          Regalar el curso →
        </Link>
      </div>
    </section>
  );
}
