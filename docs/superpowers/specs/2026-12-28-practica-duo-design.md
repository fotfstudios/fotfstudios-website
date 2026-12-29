# Práctica libre del dúo: juntos o por separado — diseño

Fecha: 2026-12-28 · Estado: aprobado por el dueño.

## Intención

En dúo, las clases guiadas son **siempre** en conjunto; la práctica libre puede ser en
conjunto o de uno solo. Hoy el admin solo agenda práctica de a una persona, el saldo del
compañero vive en otra ficha sin enlace, y los términos publicados dicen que las horas
"se agendan en pareja por defecto".

## Qué se construye

- **Una sola ficha del dúo**: ambos nombres, contactos y saldos, sea cual sea la inscripción
  por la que se entre.
- **Clases guiadas**: sin selector; los dos nombres fijos y visibles al agendar y editar.
- **Práctica libre**: selector "Juntos / Solo A / Solo B", "Juntos" por defecto, con el saldo
  resultante de cada uno antes de confirmar. Cada práctica lleva su etiqueta.
- **Juntos** = una reserva de sala que descuenta las horas a **cada uno**. El máximo lo pone
  quien tenga menos saldo. Mover o cancelar afecta a los dos.
- **Avisos a ambos**: confirmación, cambio, cancelación, recordatorio y PIN. También el
  recordatorio de la clase guiada, que hoy solo recibe el primer cupo.

## Enfoques

- **A (elegido): una reserva, dos redenciones.** `course_practice_redemptions` pasa de una
  fila por reserva a una por (reserva, inscripción). El saldo sigue siendo por persona.
- B: dos reservas a la misma hora. Descartado: el EXCLUDE de la sala no lo permite.
- C: agendar a nombre de uno y descontar a mano al otro. Descartado: el segundo queda sin
  avisos ni PIN, y cancelar no le devuelve la hora.

## Mis decisiones

- La reserva conjunta se llama "Ana y Benja" (agenda, calendario); email y ficha de cliente
  son los del primer cupo. Los avisos leen a las personas de las redenciones.
- La práctica individual sigue usando `redeem_practice_hours`; lo conjunto usa un RPC nuevo.
  Así, mientras la migración espera aprobación en producción, lo de hoy no se rompe.
- Recordatorio y PIN: se reintenta solo si no le llegó a nadie; repetirle a uno para alcanzar
  al otro mandaría el mismo código dos veces.

## Fuera de alcance

Convertir una práctica conjunta en individual (se cancela y se agenda de nuevo), autoagenda
del alumno y cambios a los términos.
