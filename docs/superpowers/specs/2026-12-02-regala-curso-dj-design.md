# Regala el Curso de DJ — gift del curso (versión rápida, Navidad 2026)

**Estado:** propuesta, pendiente de aprobación del dueño.
**Fecha:** 2026-12-02.

## Intención y por qué

Las ventas del curso (la palanca de ingresos: $230k–$250k c/u vs ~$15k una hora de
sala) están esporádicas: 2 en octubre, 0 en noviembre, 1 pendiente en diciembre. El
diagnóstico de datos mostró dos cosas:

1. El cuello de botella es **cierre**, no tráfico (los leads crecen, las ventas no).
2. **El 33% del tráfico es de Santiago** y ~17% del resto de Chile — gente que hoy no
   puede comprar nada (sala por hora y curso 1:1 son presenciales en Viña).

Un **regalo de Navidad** resuelve las dos cosas a la vez: lo compra cualquiera (incluida
la tía de Santiago), lo usa un local, y le pone urgencia estacional al curso sin reabrir
descuentos. Es la jugada de "Local + Navidad" acordada con el dueño.

## Oferta (decidida con el dueño, 2026-12-02)

- **Qué:** el Curso de DJ **individual** (1:1), tal cual.
- **Precio:** **$249.990** (lista), **sin descuento y sin bonus**.
- **Vigencia del canje:** hasta el **31 de marzo de 2027**.
- **Pago:** el comprador paga por **transferencia** o **link de Mercado Pago** que el
  dueño le envía (igual que el curso hoy). No hay checkout automático.
- **Canje:** quien recibe escribe por **WhatsApp con su código**; el dueño lo inscribe
  aplicando el crédito.

## Objetivos

- Una landing `/regala-dj` que venda el regalo y esté **viva ~12 dic** (ventana de
  regalos 10–24 dic).
- Un **certificado de regalo por correo**, bonito, para imprimir/reenviar y poner bajo
  el árbol. Es el producto emocional.
- Fulfillment **manual** pero con un **código trackeable**, apoyándose en la cañería que
  ya existe (`course_credits` + inscripción con crédito + link de pago MP).

## No-objetivos (explícitos)

- **No** checkout self-serve público (compra + pago + canje automáticos). Eso es la
  fase 2, para enero, si el regalo funciona. Sería la primera venta pública del curso y
  no se construye bien bajo la presión del plazo de Navidad.
- **No** regalo de horas de sala todavía (solo curso; packs de sala quedan para después).
- **No** reabrir descuentos (se acaba de apagar el 20% universal).

## Enfoques considerados

- **A — Rápida, cierre manual (ELEGIDA).** Landing + certificado + soporte mínimo en el
  admin. Vive en días, riesgo casi cero. Adecuada al volumen real (un puñado de regalos).
- **B — Híbrida.** A + mini-página pública de canje por código. Más build; para enero.
- **C — Self-serve completa.** Checkout público nuevo con webhook que emite el crédito.
  El producto "de verdad", pero el más riesgoso de alcanzar testeado para el 24.

## Lo que se construye (alcance A)

### 1. Landing `/regala-dj` (marketing)
- Nueva ruta bajo `app/(marketing)/`, usando el **DS del curso** (Anton / Space Grotesk /
  Space Mono, acento Sirena) — igual que `/curso-dj`.
- Secciones: hero ("Regala el Curso de DJ esta Navidad"), qué es, precio, **cómo
  funciona en 3 pasos** (compras → recibes el certificado → quien recibe lo canjea por
  WhatsApp), vigencia, FAQ corta.
- CTA: un **formulario "Quiero regalar"** (nombre/email del comprador, nombre de quien
  recibe, mensaje opcional) que **notifica al dueño** y captura en el CRM — mismo patrón
  que `/api/curso/solicitudes` (rate-limit incluido). El dueño cierra el pago a mano.
- Metadata/OG propia (tarjeta para compartir), sitemap.

### 2. Certificado de regalo (email)
- Nuevo template en `src/application/notifications/templates.ts` renderizado con
  `dsShell` (como todos los correos): **código** del regalo, nombre de quien recibe,
  **mensaje del comprador**, qué incluye (Curso de DJ 1:1), **cómo canjear** (WhatsApp +
  código), vigencia 31-mar-2027.
- Se envía **al comprador** por defecto (para que lo imprima/reenvíe y lo regale él
  mismo). Opción futura: enviarlo directo a quien recibe.

### 3. Soporte mínimo en el admin
- Reusar `course_credits` como store del valor del regalo. **Migración pequeña:** agregar
  columna `code` (texto, nullable, única) para un código legible tipo `REGALO-XXXX`
  (el crédito de la prueba seguirá sin código; esto es aditivo).
- Acción **"Emitir regalo"** (permiso `course.billing`): crea un `course_credit` con
  `amount_clp = 249990`, `expires_at = 2027-03-31`, un `code` generado, sin email fijo
  (el de quien recibe se setea al canjear) → dispara el certificado. Vía RPC, en una sola
  transacción (consistente con el resto del curso).
- Acción **"Canjear regalo por código"**: busca el crédito por `code`, setea el email de
  quien recibe, e inscribe aplicando el crédito — reusa el flujo de inscripción con
  crédito que ya existe (`createProgram`/`orderAmounts` → `p_credit`).
- Ubicación: segmento `app/admin/(panel)/curso/`, junto a los créditos de prueba.

## Lo que queda a criterio del constructor

- Copy y secciones exactas de la landing (sobre la estructura de arriba).
- Diseño visual del certificado (dentro del DS; con mock para revisar).
- Formato del código (propuesto: `REGALO-XXXX`, legible, no secuencial).
- Dónde exactamente en el admin viven los dos botones.

## Riesgos / notas

- El curso es **IVA-exento** (`courseOrderAmounts`); verificar el tratamiento tributario
  de la *venta* del regalo antes de reusar ese helper para la orden de compra. (En la
  versión A el pago lo cierra el dueño, así que esto se maneja igual que una venta de
  curso normal.)
- `course_credits` hoy se llavea por email; el gift se llavea por **código** (el email de
  quien recibe se conoce recién al canjear). Esa es la única diferencia conceptual.
- Volumen esperado: bajo (un puñado). El fulfillment manual es apropiado; no se
  automatiza de más.
