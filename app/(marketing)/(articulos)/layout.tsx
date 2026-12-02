import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import SalaCrossSell from "@/components/sections/SalaCrossSell";
import RegaloCrossSell from "@/components/sections/RegaloCrossSell";
import { CLOSURE } from "@/lib/site";

/**
 * Shared chrome for the article pages (route group — does not affect URLs).
 * Same prose-page idiom as /terminos: Nav + narrow main + Footer.
 */
export default function ArticulosLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Nav />
      <main
        className={`mx-auto max-w-3xl px-6 pb-20 md:pb-28 ${
          CLOSURE.active ? "pt-40 md:pt-36" : "pt-20 md:pt-28"
        }`}
      >
        <Link href="/" className="label-sm text-bone-mute transition-colors hover:text-gold">
          ← FOTF Studios
        </Link>
        {children}
      </main>
      <SalaCrossSell placement="articulo" />
      <RegaloCrossSell placement="articulo" />
      <Footer />
    </>
  );
}
