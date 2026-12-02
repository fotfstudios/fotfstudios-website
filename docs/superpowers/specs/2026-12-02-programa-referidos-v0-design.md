# Programa de referidos — v0 (liviano, manual)

**Fecha:** 2026-12-02 · **Estado:** diseño aprobado, v0 en implementación.

## Intención y porqué

El boca a boca es el único canal que convierte para la sala de ensayo: de los 8
clientes que han arrendado sala en producción, **los 8 llegaron por fuera (0 del
curso, 0 de la prueba)** — recomendación / escena local / WhatsApp. El curso y la
sala son públicos distintos (el principiante del curso no tiene qué hacer en una
sala todavía), así que la vía para crecer la sala es **formalizar e incentivar el
referido**, no cross-sell desde el curso ni ads fríos (la búsqueda local de
arriendo de sala es delgada).

v0 es la versión **liviana y manual**: valida que la gente refiere y mide el
costo de adquisición real antes de invertir en un sistema automático. Con 8
clientes, el dueño sabe de memoria quién trajo a quién; no hace falta software
para rastrearlo.

## Decisión de diseño: el 20% pasa a ser el gancho (no universal)

La promo "20% en tu primera reserva" era **universal** (cualquier primera reserva
por checkout público). Problema: si el referido obtiene el 20% igual entrando
solo, el link no le regala nada y el que refiere no tiene qué ofrecer — se cae la
mitad "give" del give-get.

Se eligió **hacer el 20% exclusivo del referido/invitado** (en vez de dejarlo
universal y sumar un extra al referido). Razón: la promo universal hoy **no mueve
nada** (0 reservas públicas la han usado), así que quitarla del tráfico frío no
cuesta clientes y además protege margen con quien no te conoce.

## El reparto

| Quién | Gana | Cuándo se gatilla |
|---|---|---|
| **Referido** (llega con el dato de un amigo) | 20% en su primera hora | al agendar (descuento manual del admin) |
| **Referidor** | 30 min de descuento en su próxima reserva | cuando el referido **paga** (sobre compra real, no registro) |
| **Tráfico frío** (nadie lo trajo) | precio normal | — |

Magnitudes de partida (ajustables): referido 20% de la sala; referidor ~30 min
(~$5.000, media hora a tarifa valle). El premio del referidor es a propósito
mayor que el del referido: te trajo un cliente que pagó (es tu CAC), y hoy cuesta
~$0 marginal porque la sala está subutilizada.

## Atribución (cómo se identifica al referido)

El diseño **canaliza** al referido hacia el dueño: como el 20% ya no es
automático en `/reservar`, el pitch del referidor es "escríbele por WhatsApp y
dile que vas de mi parte, te hace 20%". El descuento solo se obtiene pasando por
el dueño, donde identificarlo es trivial: **se le pregunta** ("¿Alguien te
recomendó FOTF?"). Hoy el 100% de las reservas entra por ese camino
(WhatsApp → reserva manual), así que no hay atribución que resolver en el flujo
público todavía.

## Alcance de v0

**Cambio de código (único):** apagar la promo universal —
`FIRST_BOOKING_PROMO.enabled = false` en
`src/domain/pricing/first-booking-promo.ts`. Con eso, el checkout público deja de
aplicar el 20% y el copy "−20% primera reserva" desaparece de `/reservar`, la
calculadora de precios y la sección de precios (todos gatean en `enabled`). El
mecanismo de la promo queda vivo en el código para la v1; este flag es el único
interruptor. Los tests que asumían la promo encendida pasan a configurar
`{ enabled: true }` explícito (siguen cubriendo la lógica); un test "tripwire"
fija el valor global en `false`.

**Operación (con herramientas que ya existen):**
1. Cada cliente tiene un "código" informal = su nombre; lo comparte por
   WhatsApp/IG.
2. El referido escribe por WhatsApp → el dueño lo agenda en la consola de Nueva
   reserva con **descuento manual 20%** (ya existe en `CobroCard`).
3. Cuando esa reserva queda pagada → al referidor se le da **30 min de descuento
   en su próxima** (otro descuento manual la próxima vez que reserve).
4. El dueño anota en una planilla simple: quién trajo a quién, premio dado.

**Lanzamiento:** avisar a los 8 clientes (priorizar los 6 con opt-in de WhatsApp).

## Goals / No-goals

- **Goal:** empezar ya, con ~0 código, reusando el descuento manual del admin;
  validar comportamiento de referidos y CAC real.
- **No-goal:** sistema automático, códigos únicos, captura de `?ref`,
  acreditación automática de Beatcoins, pantalla en `/cuenta`. Todo eso es v1.
- **Anti-goal:** construir atribución para el flujo self-serve que hoy nadie usa.

## Gatillo para la v1 (automática)

Cuando el self-serve empiece a tener pulso (gente agendando sola en `/reservar`),
ese es el momento de construir: código único auto-generado por cliente, captura
de `?ref=` en el checkout (igual que utm/gclid), acreditación automática de
Beatcoins al confirmarse el pago (`payment_confirmed`), avisos automáticos a
ambos, y la pantalla "Invita a un DJ" en `/cuenta`. Guards: premio solo sobre
pago real, bloqueo de auto-referido, código único por persona.

## Análisis de adquisición (resumen)

Ticket promedio $26.701 (mediana $19.990), 1,5 reservas/cliente (cohorte joven,
sube). Costo marginal de una reserva ≈ $0 (activo de costo fijo). CAC nominal del
referido ≈ $9.000 (20% + 30 min), en caja ≈ $0 (se paga en tiempo de sala
ocioso), y solo cuando el referido paga. **LTV/CAC ≈ 3,5–4×**, y es el único canal
que le habla al DJ que ya mezcla. Límite honesto: es **amplificador**, no motor de
arranque — topado por la base (8); hay que combinarlo con comunidad/IG/GBP para
ensanchar la base.
