# Inscribir al curso desde una sesión de prueba — diseño

**Fecha:** 2026-11-30 · **Tamaño:** cambio chico · **Rama:** `feat/inscribir-desde-prueba`

## Intención y por qué

En `/admin/curso` el dueño ve, en "Sesiones de prueba", a cada persona que hizo
una prueba del curso y el estado de su crédito. Cuando esa persona decide
inscribirse, hoy no hay forma de inscribirla desde ahí: hay que abrir el botón
genérico **Nuevo programa** y volver a tipear datos del cliente que ya existen.

El objetivo es cerrar ese atajo: inscribir al curso en un clic desde la fila de
la prueba, con los datos ya puestos y el crédito de la prueba ya aplicado.

## Hallazgo clave

El diálogo **Nuevo programa** (`NuevoProgramaDialog`) ya hace casi todo:

- Al tipear/pegar el email busca la ficha del cliente y rellena nombre y WhatsApp
  (sin renombrar la ficha), y avisa "Ya es cliente…".
- También busca el crédito de prueba vigente del email y aplica el descuento.
- Ya soporta abrirse pre-llenado: así funciona "Inscribir" desde *Solicitudes*,
  vía la prop `lead`.

Falta solo el **punto de entrada**: la tabla de pruebas (`TrialsTable`) no tiene
un botón que abra ese diálogo para la persona de la fila.

## Objetivos

- Botón **"Inscribir al curso"** en las filas elegibles de "Sesiones de prueba".
- Al abrir: diálogo pre-llenado con nombre + email de esa persona, formato
  Individual por defecto (cambiable a dúo adentro), disparando la misma búsqueda
  por email al abrir, de modo que la ficha se complete y el crédito se aplique
  solo. Título "Inscribir a {nombre}".
- Reusar `createProgramAction` y `lookupTrialCreditAction` tal cual: sin acción
  de servidor nueva, sin cambios de DB.

## No-objetivos / anti-objetivos

- No tocar el camino del dinero ni la emisión del crédito.
- No crear una nueva acción de servidor ni migraciones.
- No cambiar el flujo de inscripción desde *Solicitudes* (la prop `lead` sigue
  funcionando igual, con su `leadId`).
- No inscribir automáticamente: el botón solo **abre** el diálogo pre-llenado; el
  dueño confirma con "Crear programa".

## Restricciones

- Marca/tooling del admin: `components/admin/ui/*`, tokens de superficie tool,
  `.label`/`.label-sm`, `bone-quiet`/`ink-edge`. Botón con el patrón existente.
- `eslint .` y `npm run build` en verde; respetar los contract tests del admin.

## Alcance del botón (decisión del dueño: **B**)

El botón aparece cuando el crédito está **vigente** o **vencido**. Se oculta en
**usado** (ya inscrito) y **anulado** (prueba devuelta).

- *Vencido*: el diálogo no aplicará un crédito vencido; el dueño puede extenderlo
  antes (con "Extender", que ya existe) o inscribir a precio lleno.
- La elegibilidad se deriva del `trialCreditState(row)` que la tabla ya calcula.

## Enfoques considerados

1. **Generalizar el `lead` del diálogo a un "prefill" sin `leadId` + botón en la
   fila.** (elegido) El diálogo ya pre-llena y busca crédito por email; se
   extiende su prop para aceptar un pre-llenado que NO es una solicitud (una
   prueba no es un `lead`, así que no viaja `leadId`). Mínimo, reusa todo.
2. **Reusar la prop `lead` tal cual, pasando el crédito como si fuera un lead.**
   Descartado: `leadId` se manda a `createProgramAction` como id de *solicitud*;
   pasar algo que no es una solicitud ensucia esa semántica.
3. **Diálogo nuevo dedicado a "inscribir desde prueba".** Descartado: duplicaría
   la lógica de búsqueda de ficha/crédito y el formato dúo; más superficie que
   mantener por cero beneficio.

## El cómo que queda decidido

- `NuevoProgramaDialog`: aceptar un pre-llenado opcional `{ name, email, plan? }`
  (nombre para el título, nombre/email para los campos) además de `lead`. Cuando
  venga pre-llenado, dispara `buscarCredito(email)` al abrir (igual que hoy con
  `lead.email`) y **no** emite `leadId`.
- `TrialsTable`: por fila elegible (estado vigente/vencido), renderizar el
  disparador del diálogo con `trigger` secundario tamaño `sm` ("Inscribir"),
  pre-llenado con `name ?? email` y `email` de la fila. La tabla pasa a ser
  client component si hace falta para montar el diálogo (hoy es server; el
  diálogo ya es `"use client"`).

## Lo que queda a criterio del constructor

- Etiqueta exacta del botón ("Inscribir" vs "Inscribir al curso") y su ubicación
  en la celda de acciones junto a "Extender".
- Si la tabla se vuelve client component entera o se extrae una celda client.
