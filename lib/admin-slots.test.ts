import { describe, expect, it } from "vitest";
import { adminSlots, type AdminSlotsInput } from "./admin-slots";

const base: AdminSlotsInput = { from: 14 * 60, to: 18 * 60, durationHours: 1.5, occupancy: [], pastUntil: -1 };
const at = (i: Partial<AdminSlotsInput>, minute: number) =>
  adminSlots({ ...base, ...i }).find((s) => s.minute === minute);
const free = (i: Partial<AdminSlotsInput>) =>
  adminSlots({ ...base, ...i }).filter((s) => !s.disabled).map((s) => s.minute);

describe("adminSlots", () => {
  it("ofrece inicios a y media (15:30)", () => {
    expect(free({})).toEqual([840, 870, 900, 930, 960, 990]);
    expect(at({}, 930)).toEqual({ minute: 930, tag: null, disabled: false, warn: false });
  });

  it("la sesión debe terminar antes del cierre: 17:00 + 1,5 h no alcanza", () => {
    expect(at({}, 1020)?.tag).toBe("no alcanza");
    expect(at({}, 1050)).toBeUndefined(); // queda menos de 1 h
  });

  it("después de una reserva 14:00–15:30, el siguiente inicio es 15:30", () => {
    const occupancy = [{ start: 840, end: 930, kind: "booking" }];
    expect(free({ occupancy })).toEqual([930, 960, 990]);
    expect(at({ occupancy }, 900)?.tag).toBe("ocupado");
  });

  it("libre a esa hora pero choca más adelante: no alcanza", () => {
    const occupancy = [{ start: 990, end: 1050, kind: "booking" }];
    expect(at({ occupancy }, 960)?.tag).toBe("no alcanza");
    expect(at({ occupancy }, 900)?.disabled).toBe(false); // 15:00–16:30 calza justo
  });

  it("el pasado se deshabilita, salvo para una cortesía", () => {
    expect(at({ pastUntil: 930 }, 930)).toMatchObject({ tag: "pasado", disabled: true });
    expect(at({ pastUntil: 930 }, 960)?.disabled).toBe(false);
    expect(at({ pastUntil: 1440, allowPast: true }, 930)).toMatchObject({ disabled: false, warn: true });
  });

  it("fuera de horario: omite el tramo ya listado y advierte", () => {
    const s = adminSlots({ ...base, from: 480, to: 1440, durationHours: 1, warn: true, skip: { start: 540, end: 1380 } });
    expect(s.map((x) => x.minute)).toEqual([480, 510, 1380]);
    expect(s.every((x) => x.warn)).toBe(true);
  });
});
