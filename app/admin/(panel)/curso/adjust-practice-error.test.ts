import { describe, expect, it } from "vitest";
import { adjustPracticeErrorMessage } from "./adjust-practice-error";

describe("adjustPracticeErrorMessage", () => {
  it("practica_tope menciona el tope de 40", () => {
    expect(adjustPracticeErrorMessage("practica_tope")).toContain("40");
  });
  it("practica_bajo_lo_usado menciona 'ya usó'", () => {
    expect(adjustPracticeErrorMessage("xx practica_bajo_lo_usado")).toContain("ya usó");
  });
  it("practica_no_elegible menciona 'pagada'", () => {
    expect(adjustPracticeErrorMessage("practica_no_elegible")).toContain("pagada");
  });
  it("practica_horas_invalidas", () => {
    expect(adjustPracticeErrorMessage("practica_horas_invalidas")).toBe("Las horas del ajuste no son válidas.");
  });
  it("practica_motivo_vacio", () => {
    expect(adjustPracticeErrorMessage("practica_motivo_vacio")).toBe("Escribe un motivo.");
  });
  it("desconocido: genérico y sin filtrar el raw", () => {
    const msg = adjustPracticeErrorMessage("secret db failure XYZ123");
    expect(msg).toBe("No se pudo ajustar la práctica.");
    expect(msg).not.toContain("XYZ123");
  });
});
