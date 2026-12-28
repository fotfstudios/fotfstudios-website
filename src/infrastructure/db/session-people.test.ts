import { expect, it } from "vitest";
import { practicePeople } from "./session-people";

const red = (id: string, seat_no: number, released_at: string | null = null) => ({
  released_at,
  course_enrollments: {
    id,
    seat_no,
    student_name: id,
    student_email: `${id}@e.cl`,
    student_phone: "+56911111111",
    customers: { phone: null, whatsapp_opt_in: true },
  },
});

it("los de la práctica, por cupo, sin las redenciones liberadas", () => {
  expect(practicePeople([red("b", 2), red("a", 1), red("c", 3, "2027-01-01")]).map((p) => p.enrollmentId)).toEqual(["a", "b"]);
  expect(practicePeople(null)).toEqual([]);
});

it("lee también la forma anterior a la migración: un objeto en vez de una lista", () => {
  expect(practicePeople(red("a", 1))).toEqual([
    { enrollmentId: "a", name: "a", email: "a@e.cl", phone: "+56911111111", whatsappOptIn: true },
  ]);
});
