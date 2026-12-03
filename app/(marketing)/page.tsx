import Nav from "@/components/Nav";
import Hero from "@/components/Hero";
import Sala from "@/components/sections/Sala";
import Equipo from "@/components/sections/Equipo";
import Galeria from "@/components/sections/Galeria";
import Ticker from "@/components/Ticker";
import Como from "@/components/sections/Como";
import Precio from "@/components/sections/Precio";
import Ubicacion from "@/components/sections/Ubicacion";
import Curso from "@/components/sections/Curso";
import RegaloCrossSell from "@/components/sections/RegaloCrossSell";
import { CURSO_ABIERTO } from "@/lib/flags";
import CierreCTA from "@/components/sections/CierreCTA";
import Footer from "@/components/Footer";
import type { Metadata } from "next";
import { SITE, SITE_URL, PRICING } from "@/lib/site";
import { jsonLdHtml } from "@/lib/json-ld";

// Sin `title` a propósito: al vivir bajo (marketing), el `title.template` del root
// ("%s · FOTF Studios") YA aplica a esta página — un `title` aquí saldría con sufijo.
export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "LocalBusiness",
  "@id": `${SITE_URL}/#negocio`,
  name: SITE.name,
  description:
    "Sala de ensayo de DJ por hora en Viña del Mar. Aislada acústicamente, equipo Pioneer y monitores de estudio. Plug & play, acceso autogestionado.",
  image: `${SITE_URL}/photos/hero-booth.JPG`,
  telephone: `+${SITE.whatsapp}`,
  address: {
    "@type": "PostalAddress",
    streetAddress: "Los Chercanes 78a",
    addressLocality: SITE.city,
    addressRegion: SITE.region,
    postalCode: "2520000",
    addressCountry: "CL",
  },
  // Comunas desde las que se llega a la sala: relevancia local para "curso de dj" + comuna.
  areaServed: ["Viña del Mar", "Valparaíso", "Quilpué", "Villa Alemana", "Concón", "Reñaca"].map((name) => ({
    "@type": "City",
    name,
  })),
  // El curso como oferta del negocio; el nodo Course completo vive en /curso-dj (mismo @id).
  ...(CURSO_ABIERTO && {
    makesOffer: {
      "@type": "Offer",
      itemOffered: {
        "@type": "Course",
        "@id": `${SITE_URL}/curso-dj#curso`,
        name: "Curso de DJ en Viña del Mar",
        url: `${SITE_URL}/curso-dj`,
      },
    },
  }),
  priceRange: PRICING.priceRange,
  hasMap: SITE.mapsUrl,
  openingHoursSpecification: [
    {
      "@type": "OpeningHoursSpecification",
      dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Sunday"],
      opens: "09:00",
      closes: "22:00",
    },
    {
      "@type": "OpeningHoursSpecification",
      dayOfWeek: ["Friday", "Saturday"],
      opens: "09:00",
      closes: "23:00",
    },
  ],
  sameAs: [SITE.instagramUrl],
  url: SITE_URL,
};

export default function Home() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml(jsonLd) }}
      />
      <Nav />
      <main>
        <Hero />
        <Ticker />
        <Sala />
        <Equipo />
        <Galeria />
        <Como />
        <Precio />
        <Ubicacion />
        {CURSO_ABIERTO && <Curso />}
        <RegaloCrossSell placement="home" />
        <Ticker reverse />
        <CierreCTA />
      </main>
      <Footer />
    </>
  );
}
