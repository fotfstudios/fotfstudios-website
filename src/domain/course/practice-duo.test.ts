import { describe, expect, it } from "vitest";
import { TOGETHER, audienceEnrollments, mergePractices, practiceAudiences, shortNames } from "./practice-duo";

const ana = { enrollmentId: "a", name: "Ana Pérez", left: 6 };
const benja = { enrollmentId: "b", name: "Benja Soto", left: 2.5 };

describe("practiceAudiences", () => {
  it("dúo: Juntos primero, con el tope de quien tiene menos saldo", () => {
    expect(practiceAudiences([ana, benja]).map((a) => [a.value, a.label, a.max, a.disabled])).toEqual([
      [TOGETHER, "Juntos", 2.5, false],
      ["a", "Solo Ana", 6, false],
      ["b", "Solo Benja", 2.5, false],
    ]);
  });

  it("si a uno no le alcanza, Juntos y él quedan deshabilitados; el otro no", () => {
    expect(practiceAudiences([ana, { ...benja, left: 0.5 }]).map((a) => a.disabled)).toEqual([true, false, true]);
  });

  it("individual: una sola opción, sin 'Juntos'", () => {
    expect(practiceAudiences([ana]).map((a) => a.value)).toEqual(["a"]);
    expect(practiceAudiences([])).toEqual([]);
  });
});

it("shortNames: primer nombre, o completo si se repite", () => {
  expect(shortNames(["Ana Pérez", "Benja Soto"])).toEqual(["Ana", "Benja"]);
  expect(shortNames(["Ana Pérez", "ana Soto"])).toEqual(["Ana Pérez", "ana Soto"]);
});

describe("audienceEnrollments", () => {
  it("acepta juntos o un alumno del programa, y rechaza lo ajeno", () => {
    expect(audienceEnrollments(TOGETHER, ["a", "b"])).toEqual(["a", "b"]);
    expect(audienceEnrollments("b", ["a", "b"])).toEqual(["b"]);
    expect(audienceEnrollments("x", ["a", "b"])).toBeNull();
    expect(audienceEnrollments(TOGETHER, ["a"])).toBeNull();
  });
});

it("mergePractices: la conjunta sale una vez, con los dos, y todo por fecha", () => {
  const r = (reservationId: string, startsAt: string) => ({ reservationId, startsAt });
  const out = mergePractices([
    [r("juntos", "2027-01-05"), r("solo-a", "2027-01-07")],
    [r("solo-b", "2027-01-02"), r("juntos", "2027-01-05")],
  ]);
  expect(out.map((p) => [p.reservationId, p.who])).toEqual([
    ["solo-b", [1]],
    ["juntos", [0, 1]],
    ["solo-a", [0]],
  ]);
});
