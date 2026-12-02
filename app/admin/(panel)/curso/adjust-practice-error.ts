/**
 * Mensaje para el admin cuando el RPC `adjust_practice_hours` rechaza un ajuste.
 * Vive aparte de `actions.ts`: un módulo "use server" solo puede exportar funciones async.
 * Nunca devuelve el texto crudo del error.
 */
export function adjustPracticeErrorMessage(raw: string): string {
  if (/practica_tope/.test(raw)) return "El saldo de práctica no puede pasar de 40 horas.";
  if (/practica_bajo_lo_usado/.test(raw)) return "No se puede dejar el saldo bajo las horas que el alumno ya usó.";
  if (/practica_no_elegible/.test(raw)) return "Solo una inscripción pagada tiene horas de práctica.";
  if (/practica_horas_invalidas/.test(raw)) return "Las horas del ajuste no son válidas.";
  if (/practica_motivo_vacio/.test(raw)) return "Escribe un motivo.";
  return "No se pudo ajustar la práctica.";
}
