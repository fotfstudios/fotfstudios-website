/** Las clases guiadas del dúo no se eligen: van los dos, siempre. Se dice, no se pregunta. */
export function ParaElDuo({ names }: { names: string }) {
  return (
    <p className="border-l-2 border-gold pl-3 text-sm text-bone-dim">
      <span className="text-bone">{names}</span>
      <span className="label-sm mt-1 block text-bone-quiet">Clase guiada: siempre en conjunto</span>
    </p>
  );
}
