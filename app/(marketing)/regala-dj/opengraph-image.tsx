import { ogImage, OG_CONTENT_TYPE, OG_SIZE } from "@/lib/og";
import { formatCLP } from "@/lib/pricing";
import { GIFT_COURSE_AMOUNT_CLP } from "@/src/domain/course/gift";

export const alt = "Regala el Curso de DJ — FOTF Studios";
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default async function Image() {
  return ogImage({
    photo: "og/curso-dj.jpg",
    lines: ["Regala el", "Curso de DJ"],
    footLeft: `CERTIFICADO DE REGALO · ${formatCLP(GIFT_COURSE_AMOUNT_CLP)} · CANJEABLE HASTA EL 31 DE MARZO DE 2027`,
  });
}
