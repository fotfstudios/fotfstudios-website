#!/usr/bin/env node
// ──────────────────────────────────────────────────────────────────────────────
// Guard de orden de migraciones (evita el drift que rompe "migrate staging db").
//
// El problema real no es el orden de los archivos entre sí (siempre están
// ordenados por su prefijo de timestamp), sino el ORDEN DE MERGE: si un PR agrega
// una migración con fecha ANTERIOR a la última que ya está en `main`, al mergear
// queda "en el pasado" respecto de lo ya aplicado en staging/prod, y
// `supabase db push` se niega a insertarla sin --include-all → el canary falla.
//
// Este guard corre en cada PR: toma las migraciones que AGREGA el PR y falla si
// alguna tiene un timestamp <= al de la migración más nueva que ya vive en `main`.
// Es forward-looking: no se queja del drift ya existente, solo evita que entre uno nuevo.
//
// Uso:
//   node scripts/check-migration-order.mjs [baseRef]
//   baseRef por defecto: origin/$BASE_REF (CI) u origin/main (local).
// Sale 0 si está ok o si no puede determinar la base (no bloquea de más);
// sale 1 solo cuando detecta una migración fuera de orden.
// ──────────────────────────────────────────────────────────────────────────────
import { execFileSync } from "node:child_process";

const MIGRATIONS_DIR = "supabase/migrations";
const FILE_RE = /(?:^|\/)(\d{14})_[^/]*\.sql$/;

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}
function gitQuiet(args) {
  try {
    return git(args);
  } catch {
    return null;
  }
}
function tsOf(path) {
  const m = path.match(FILE_RE);
  return m ? m[1] : null;
}
function skip(msg) {
  console.warn(`check-migration-order: ${msg} — se omite el chequeo (no bloquea).`);
  process.exit(0);
}

const baseRef =
  process.argv[2] ||
  (process.env.BASE_REF ? `origin/${process.env.BASE_REF}` : "origin/main");

// Base alcanzable? (checkout shallow local, falta fetch, etc. → no bloquear).
if (!gitQuiet(["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`])) {
  skip(`la ref base '${baseRef}' no está disponible`);
}
const mergeBase = gitQuiet(["merge-base", baseRef, "HEAD"]);
if (!mergeBase) skip(`no hay merge-base con '${baseRef}'`);

// Migraciones que AGREGA este PR (desde que divergió de la base).
const added = git([
  "diff",
  "--diff-filter=A",
  "--name-only",
  mergeBase,
  "HEAD",
  "--",
  MIGRATIONS_DIR,
])
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => FILE_RE.test(l));

if (added.length === 0) {
  console.log("check-migration-order: el PR no agrega migraciones — ok.");
  process.exit(0);
}

// La migración más nueva que YA está en la base.
const baseList = git(["ls-tree", "-r", "--name-only", baseRef, "--", MIGRATIONS_DIR])
  .split("\n")
  .map(tsOf)
  .filter(Boolean)
  .sort();
const newestOnBase = baseList.length ? baseList[baseList.length - 1] : null;

if (!newestOnBase) {
  console.log(`check-migration-order: la base no tiene migraciones — ok (${added.length} nuevas).`);
  process.exit(0);
}

const violations = added
  .map((path) => ({ path, ts: tsOf(path) }))
  .filter(({ ts }) => ts <= newestOnBase)
  .sort((a, b) => a.ts.localeCompare(b.ts));

if (violations.length === 0) {
  console.log(
    `check-migration-order: ok — ${added.length} migración(es) nueva(s), todas posteriores a ${newestOnBase} (última en ${baseRef}).`,
  );
  process.exit(0);
}

const isCI = !!process.env.GITHUB_ACTIONS;
for (const { path, ts } of violations) {
  const rel = ts === newestOnBase ? "igual a" : "anterior a";
  const msg =
    `${path} tiene timestamp ${ts}, ${rel} la última migración ya en ${baseRef} (${newestOnBase}). ` +
    `Al mergear quedaría fuera de orden respecto de staging/prod y rompería 'supabase db push' (pediría --include-all). ` +
    `Renombrala con un timestamp POSTERIOR a ${newestOnBase} (p. ej. '${nextTs(newestOnBase)}_...') y volvé a correr db:reset/db:types.`;
  console.error(isCI ? `::error file=${path}::${msg}` : `ERROR: ${msg}`);
}
console.error(
  `\ncheck-migration-order: ${violations.length} migración(es) fuera de orden ` +
    `(es lo que rompe el job "migrate staging db").`,
);
process.exit(1);

// Sugerencia de timestamp: la base + 1 segundo, en formato YYYYMMDDHHMMSS.
function nextTs(ts) {
  const d = new Date(
    Date.UTC(
      +ts.slice(0, 4),
      +ts.slice(4, 6) - 1,
      +ts.slice(6, 8),
      +ts.slice(8, 10),
      +ts.slice(10, 12),
      +ts.slice(12, 14) + 1,
    ),
  );
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return (
    `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
    `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`
  );
}
