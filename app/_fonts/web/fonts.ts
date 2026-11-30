import localFont from "next/font/local";

/**
 * Tipografías del sitio (root layout): Big Shoulders (display/titulares), JetBrains
 * Mono (labels/.label) y Fraunces Italic (la línea editorial de cada sección).
 *
 * Autoalojadas (subset latin de Google Fonts, licencia SIL OFL) con next/font/local,
 * NO con el loader de Google de next/font: Google a veces sirve estas familias con
 * URLs sin extensión (`/l/font?kit=…`) y el loader de Next revienta el build en CI
 * ("Cannot read properties of null (reading '1')"). Ya le pasó al design system
 * (#223) y volvió a tumbar el build de `main`. Local = build determinista, sin
 * depender de la red de Google en el build. Las variables se aplican en
 * <html> desde app/layout.tsx; lib/chrome-contract.test.ts fija que sigan locales.
 *
 * Los .ttf hermanos de app/_fonts/ son otra cosa: los usa satori para las tarjetas OG
 * (se leen vía process.cwd()); estos woff2 son para el navegador.
 */
const bigShoulders = localFont({
  src: [
    { path: "./big-shoulders-700.woff2", weight: "700", style: "normal" },
    { path: "./big-shoulders-900.woff2", weight: "900", style: "normal" },
  ],
  variable: "--font-big-shoulders",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["Impact", "Arial Narrow", "sans-serif"],
});

const jetbrainsMono = localFont({
  src: [
    { path: "./jetbrains-mono-400.woff2", weight: "400", style: "normal" },
    { path: "./jetbrains-mono-500.woff2", weight: "500", style: "normal" },
    { path: "./jetbrains-mono-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-jetbrains",
  display: "swap",
  fallback: ["ui-monospace", "SFMono-Regular", "monospace"],
});

const fraunces = localFont({
  src: "./fraunces-italic-400.woff2",
  weight: "400",
  style: "italic",
  variable: "--font-fraunces",
  display: "swap",
  fallback: ["Georgia", "serif"],
});

export const siteFonts = `${bigShoulders.variable} ${jetbrainsMono.variable} ${fraunces.variable}`;
