"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { DateTime } from "luxon";
import { Card } from "@/components/admin/ui/Card";
import { Field, Input, Textarea } from "@/components/admin/ui/Field";
import { CustomerPicker } from "@/components/admin/customers/CustomerPicker";
import { CustomerSummary } from "@/components/admin/customers/CustomerSummary";
import { NuevoClienteForm } from "@/components/admin/customers/NuevoClienteForm";
import type { CustomerProfile } from "@/src/application/ports/customers";
import { Skeleton } from "@/components/admin/ui/Skeleton";
import { btn } from "@/components/admin/ui/styles";
import { useToast } from "@/components/admin/ui/Toaster";
import { hhmm } from "@/components/booking/format";
import { fmtHours } from "@/components/admin/format";
import { durationStepFor, type ManualBookingType } from "@/lib/manual-booking";
import { Choice } from "@/components/admin/ui/Choice";
import { PAYMENT_METHOD_LABEL, type OfflineMethod, type PaymentMethod } from "@/src/domain/money/payment-method";
import { manualBookingWhatsAppMessage, waLink } from "@/lib/whatsapp";
import { formatCLP } from "@/src/domain/money/money";
import {
  applyManualDiscount,
  type DiscountMode,
  type ManualDiscountInput,
} from "@/src/domain/pricing/manual-discount";
import { overlaps } from "@/src/domain/scheduling/availability";
import type { DayStatus } from "@/src/domain/scheduling/month-availability";
import { nowMinuteInTz } from "@/src/domain/scheduling/time";
import { createManualBookingAction, getDayConsoleAction } from "../actions";
import { createCustomerAction, lookupCustomerPhoneAction, searchCustomersAction } from "../../_actions/customers";
import type { DayConsoleData, ManualBookingResult } from "../types";
import { AddonPicker, type CatalogAddon } from "./AddonPicker";
import { AdminCalendar } from "./AdminCalendar";
import { CobroCard, type DiscountState, type QuoteView } from "./CobroCard";
import type { DiscountOption } from "./DiscountPicker";
import { DayStrip } from "./DayStrip";
import { occupancyTag } from "@/components/admin/occupancy-tag";
import { DurationStepper } from "./DurationStepper";
import { SlotGrid, type SlotView } from "./SlotGrid";
import { SuccessPanel } from "./SuccessPanel";

/** Ventana "fuera de horario" ofrecida solo a cortesía: 08:00–24:00. */
const OOH_START = 8 * 60;
const OOH_END = 24 * 60;

const TYPE_LABEL: Record<ManualBookingType, string> = { ensayo: "Ensayo", cortesia: "Cortesía", prueba: "Prueba del curso" };
const TYPE_OPTIONS = (Object.keys(TYPE_LABEL) as ManualBookingType[]).map((value) => ({ value, label: TYPE_LABEL[value] }));

interface SuccessState {
  result: ManualBookingResult;
  /** Lo enviado, congelado: el refresh del día invalida la selección derivada. */
  snapshot: {
    date: string;
    startMinute: number;
    durationHours: number;
    type: ManualBookingType;
    name?: string;
    phone?: string;
    addonNames: string[];
  };
}

export default function BookingConsole({
  resourceId,
  tz,
  today,
  maxDate,
  initialDate,
  initialStartMinute,
  initialMonth,
  initialMonthStatus,
  initialDay,
  addons,
  volumeDiscounts,
  canManageCustomers,
  initialCustomer = null,
  trialPrice,
  initialType = "ensayo",
  leadId = null,
  initialCreating = null,
}: {
  resourceId: string;
  tz: string;
  today: string;
  maxDate: string;
  /** Prefill desde la agenda (?d=&h=), ya validado por la página. */
  initialDate: string;
  initialStartMinute: number | null;
  initialMonth: string;
  initialMonthStatus: Record<string, DayStatus>;
  initialDay: DayConsoleData;
  addons: CatalogAddon[];
  volumeDiscounts: { minHours: number; pct: number }[];
  /** `customers.manage`: decide si se ofrece "Ver ficha →" (si no, el destino da 403). */
  canManageCustomers: boolean;
  /** Ficha preseleccionada (?c= desde /admin/clientes). null = empezar por el buscador. */
  initialCustomer?: CustomerProfile | null;
  /** Precio fijo de la prueba del curso (PRECIOS.prueba, IVA incluido). */
  trialPrice: number;
  /** Tipo preseleccionado (?tipo=prueba desde una solicitud del curso). */
  initialType?: ManualBookingType;
  /** Solicitud del curso desde la que se agenda la prueba (?lead=): se enlaza al crearla. */
  leadId?: string | null;
  /** Prefill del alta rápida (la solicitud sin ficha todavía). */
  initialCreating?: { name?: string; email?: string; phone?: string } | null;
}) {
  const toast = useToast();

  const [month, setMonth] = useState(initialMonth);
  const [dayStatus, setDayStatus] = useState<Record<string, DayStatus>>(initialMonthStatus);
  const [loadingMonth, setLoadingMonth] = useState(false);

  const [date, setDate] = useState(initialDate);
  const [dayData, setDayData] = useState<DayConsoleData | null>(initialDay);
  const [loadingDay, setLoadingDay] = useState(false);
  const [dayError, setDayError] = useState(false);

  const [start, setStart] = useState<number | null>(initialStartMinute);
  const [duration, setDuration] = useState(1);
  const [rec, setRec] = useState("none");
  const [extras, setExtras] = useState<string[]>([]);
  /** Tipo de reserva (qué se cobra). Cortesía = sin cobro: oculta todo lo de pago. */
  const [type, setType] = useState<ManualBookingType>(initialType);
  /** ¿Ya pagó? No = nace pendiente y se liquida después desde la ficha. */
  const [paid, setPaid] = useState(false);
  /** Cómo pagó (solo con `paid`). Sin valor por defecto: el registro nunca se adivina. */
  const [payMethod, setPayMethod] = useState<OfflineMethod | null>(null);
  /** Ficha elegida en el picker. null = todavía sin cliente. */
  const [customer, setCustomer] = useState<CustomerProfile | null>(initialCustomer);
  /** Prefill del alta rápida; null = no se está creando. */
  const [creating, setCreating] = useState<{ name?: string; email?: string; phone?: string } | null>(initialCreating);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [walkInName, setWalkInName] = useState("");
  /** Puntos tipeados por el staff. Solo dígitos; el tope real lo pone el saldo. */
  const [pointsValue, setPointsValue] = useState("");
  const [notes, setNotes] = useState("");
  const [termsAttested, setTermsAttested] = useState(false);
  const [whatsappAsked, setWhatsappAsked] = useState(false);

  // Descuento manual: se guarda la intención ("sobre qué", %, o pesos). El monto
  // definitivo lo recalcula el servidor con su propio quote al crear la reserva.
  const [discountOn, setDiscountOn] = useState(false);
  const [discountTarget, setDiscountTarget] = useState("room");
  const [discountMode, setDiscountMode] = useState<DiscountMode>("pct");
  const [discountValue, setDiscountValue] = useState("");
  const [discountReason, setDiscountReason] = useState("");

  /** Última cotización recibida, con la clave de sus parámetros: si la clave ya
   *  no calza con la selección actual, simplemente no se muestra (sin limpiar). */
  const [quoteRes, setQuoteRes] = useState<{ key: string; quote: QuoteView | null; error: boolean } | null>(null);

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [success, setSuccess] = useState<SuccessState | null>(null);
  const [pending, startTransition] = useTransition();

  // Disponibilidad del mes visible (el inicial viene precargado del server).
  // Dirigido por evento (no effect): gana la última respuesta.
  const monthReq = useRef(0);
  const changeMonth = (m: string) => {
    setMonth(m);
    const id = ++monthReq.current;
    setLoadingMonth(true);
    void (async () => {
      try {
        const d = await (await fetch(`/api/availability/month?resource=${resourceId}&month=${m}`)).json();
        if (monthReq.current === id) setDayStatus((d?.days ?? {}) as Record<string, DayStatus>);
      } catch {
        if (monthReq.current === id) setDayStatus({});
      } finally {
        if (monthReq.current === id) setLoadingMonth(false);
      }
    })();
  };

  // Día seleccionado: server action (la ocupación con nombres es solo-admin).
  // Contador monotónico → gana la última respuesta.
  const dayReq = useRef(0);
  const loadDay = useCallback((d: string) => {
    const id = ++dayReq.current;
    setLoadingDay(true);
    setDayError(false);
    void getDayConsoleAction(d)
      .then((res) => {
        if (dayReq.current !== id) return;
        if (res.ok) setDayData(res.data);
        else {
          setDayData(null);
          setDayError(true);
        }
      })
      .catch(() => {
        if (dayReq.current === id) {
          setDayData(null);
          setDayError(true);
        }
      })
      .finally(() => {
        if (dayReq.current === id) setLoadingDay(false);
      });
  }, []);

  const selectDate = (d: string) => {
    if (d === date) return;
    setDate(d);
    setStart(null);
    loadDay(d);
  };

  // ── derivados (la invalidación es gratis: nada de estado duplicado)
  const nowMin = nowMinuteInTz(tz);
  const avail = dayData?.avail ?? null;
  const occupancy = dayData?.occupancy ?? [];
  const isCortesia = type === "cortesia";
  /** Prueba del curso: 1 h guiada a precio fijo, sin extras, descuento ni puntos. */
  const isPrueba = type === "prueba";
  const open = avail && !avail.closed ? avail.openMinute : 0;
  const close = avail && !avail.closed ? avail.closeMinute : 0;

  const buildSlot = (m: number, outOfHours: boolean, windowEnd: number): SlotView => {
    const hour = { start: m, end: m + 60 };
    const full = { start: m, end: m + duration * 60 };
    const hourHits = occupancy.filter((o) => overlaps(hour, o));
    if (hourHits.length > 0) {
      return { minute: m, tag: occupancyTag(hourHits), disabled: true, warn: false };
    }
    if (full.end > windowEnd || occupancy.some((o) => overlaps(full, o))) {
      return { minute: m, tag: "no alcanza", disabled: true, warn: false };
    }
    const isPast = date < today || (date === today && m <= nowMin);
    if (isPast) return { minute: m, tag: "pasado", disabled: !isCortesia, warn: isCortesia };
    return { minute: m, tag: null, disabled: false, warn: outOfHours && isCortesia };
  };

  // La prueba (1 h fija) admite inicios a la media hora: la hora se coordina con el
  // alumno por WhatsApp y puede no calzar en punto (p. ej. 17:30–18:30). El resto de
  // los tipos siguen en la hora, porque la tarifa de sala se cobra por hora entera.
  // El dominio y la DB ya aceptan cualquier minuto; esto solo abre el inicio en la UI.
  const startStep = isPrueba ? 30 : 60;
  const mainSlots: SlotView[] = [];
  for (let m = open; m + 60 <= close; m += startStep) mainSlots.push(buildSlot(m, false, close));

  const oohSlots: SlotView[] = [];
  if (isCortesia && avail) {
    for (let m = OOH_START; m + 60 <= OOH_END; m += 60) {
      if (m >= open && m < close) continue; // ya listado en el horario normal
      oohSlots.push(buildSlot(m, true, OOH_END));
    }
  }

  const selectedSlot =
    start !== null
      ? ([...mainSlots, ...oohSlots].find((s) => s.minute === start && !s.disabled) ?? null)
      : null;
  const selectedStart = selectedSlot?.minute ?? null;
  const selectedOoh = selectedStart !== null && (selectedStart < open || selectedStart >= close);

  const maxDuration = Math.min(
    16,
    selectedStart !== null
      ? ((selectedOoh ? OOH_END : close) - selectedStart) / 60
      : close > open
        ? (close - open) / 60
        : 8,
  );

  const warning =
    isCortesia && selectedSlot
      ? selectedSlot.tag === "pasado"
        ? "Horario en el pasado. Se registrará igual como cortesía."
        : selectedSlot.warn
          ? "Fuera del horario de apertura. Se registrará igual como cortesía."
          : null
      : null;

  // Cotización en vivo (también para cortesía: valor de referencia). Debounce + abort.
  // Solo en horas enteras: el motor no cotiza fracciones (una cortesía de 1,5 h va sin valor).
  // La prueba tiene precio fijo: no se cotiza con el motor.
  const quoteKey =
    !isPrueba && selectedStart !== null && Number.isInteger(duration)
      ? `${date}|${selectedStart}|${duration}|${rec}|${extras.join(",")}`
      : null;
  useEffect(() => {
    if (quoteKey === null || selectedStart === null) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      const keys = [...(rec !== "none" ? [rec] : []), ...extras];
      const qs = new URLSearchParams({
        resource: resourceId,
        date,
        start: String(selectedStart),
        duration: String(duration),
        addons: keys.join(","),
      });
      void (async () => {
        try {
          const r = await fetch(`/api/pricing/quote?${qs}`, { signal: ctrl.signal });
          const d = await r.json();
          if (!r.ok || d?.error) setQuoteRes({ key: quoteKey, quote: null, error: true });
          else setQuoteRes({ key: quoteKey, quote: d as QuoteView, error: false });
        } catch {
          if (!ctrl.signal.aborted) setQuoteRes({ key: quoteKey, quote: null, error: true });
        }
      })();
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [quoteKey, resourceId, date, selectedStart, duration, rec, extras]);

  const engineQuote = quoteKey !== null && quoteRes?.key === quoteKey ? quoteRes.quote : null;
  const quote: QuoteView | null =
    isPrueba && selectedStart !== null
      ? { total: trialPrice, net: 0, roomSubtotal: trialPrice, tierLines: [], addonLines: [], adjust: null }
      : engineQuote;
  const quoteError = quoteKey !== null && quoteRes?.key === quoteKey ? quoteRes.error : false;
  const quoting = quoteKey !== null && quoteRes?.key !== quoteKey;

  // ── descuento manual (oculto en cortesía: no crea pedido, no hay qué descontar)
  const discountOptions: DiscountOption[] = quote
    ? [
        { key: "room", label: "Sala", amount: quote.roomSubtotal },
        ...quote.addonLines.map((a) => ({ key: `addon:${a.key}`, label: a.name, amount: a.amount })),
        { key: "total", label: "Total", amount: quote.total },
      ]
    : [];
  // Si el add-on elegido se quitó de la reserva, el objetivo cae de vuelta a la sala.
  const targetKey = discountOptions.some((o) => o.key === discountTarget) ? discountTarget : "room";
  const parsedTarget: ManualDiscountInput["target"] = targetKey.startsWith("addon:")
    ? { kind: "addon", key: targetKey.slice("addon:".length) }
    : { kind: targetKey === "total" ? "total" : "room" };

  const discountValueNum = Number(discountValue);
  const discountInput: ManualDiscountInput | null =
    discountOn && discountValue !== "" && Number.isInteger(discountValueNum) && discountValueNum > 0
      ? { target: parsedTarget, mode: discountMode, value: discountValueNum, reason: discountReason }
      : null;
  // Misma función pura que corre el servidor → lo que se ve es lo que se cobra.
  const discountPreview = discountInput && quote ? applyManualDiscount(quote, discountInput) : null;
  const appliedDiscount = discountInput && !isCortesia && !isPrueba ? discountInput : null;

  const discountState: DiscountState | null = isCortesia || isPrueba
    ? null
    : {
        on: discountOn,
        options: discountOptions,
        target: targetKey,
        mode: discountMode,
        value: discountValue,
        reason: discountReason,
        amount: discountPreview?.ok ? discountPreview.value.amount : null,
        description: discountPreview?.ok ? discountPreview.value.description : null,
        cashTotal: discountPreview?.ok ? discountPreview.value.cashTotal : null,
        error: discountPreview && !discountPreview.ok ? discountPreview.error : null,
        onToggle: setDiscountOn,
        onTarget: setDiscountTarget,
        // El número significa cosas distintas en cada modo (20 → 20% vs $20):
        // arrastrarlo al cambiar de modo convierte un descuento en otro sin aviso.
        onMode: (m: DiscountMode) => {
          setDiscountMode(m);
          setDiscountValue("");
        },
        onValue: setDiscountValue,
        onReason: setDiscountReason,
      };

  const discountBroken = discountState?.error != null;
  const displayTotal = discountState?.cashTotal ?? quote?.total ?? null;

  // Canje: solo con ficha, saldo > 0 y un método que cobra — una cortesía no
  // cobra nada, así que no hay contra qué canjear. El tope es el mínimo entre el
  // saldo y el total YA con descuento, que es el mismo orden que aplica el
  // servidor: así lo que se ve en pantalla es lo que se termina cobrando.
  const canRedeem = !isCortesia && !isPrueba && !!customer && customer.pointsBalance > 0;
  const pointsMax = canRedeem ? Math.max(0, Math.min(customer.pointsBalance, displayTotal ?? 0)) : 0;
  const pointsApplied = Math.min(Math.max(0, Number.parseInt(pointsValue || "0", 10) || 0), pointsMax);

  // Los puntos cubren todo: create_checkout la deja pagada sola (método "puntos"),
  // así que no hay "¿ya pagó?" ni método que elegir.
  const coversAll = canRedeem && displayTotal !== null && displayTotal > 0 && pointsApplied >= displayTotal;
  const effectivePaid = !isCortesia && (paid || coversAll);
  const needsMethod = !isCortesia && paid && !coversAll;

  const canSubmit =
    selectedStart !== null &&
    !pending &&
    !loadingDay &&
    !discountBroken &&
    (isCortesia ? true : quote !== null) &&
    (!needsMethod || payMethod !== null) &&
    // El crédito de la prueba va al email de la ficha.
    (!isPrueba || !!customer?.email);

  const submit = () => {
    if (selectedStart === null) return;
    setSubmitError(null);
    const addonKeys = [...(rec !== "none" ? [rec] : []), ...extras];
    const input = {
      date,
      startMinute: selectedStart,
      durationHours: duration,
      addonKeys,
      type,
      paid: effectivePaid,
      method: needsMethod ? payMethod : null,
      customerId: customer?.id ?? null,
      // Con ficha el nombre suelto no se manda: el servidor lo ignoraría, pero
      // un payload que se contradice a sí mismo es una trampa para el que lea esto.
      walkInName: customer ? "" : walkInName.trim(),
      pointsToRedeem: canRedeem ? pointsApplied : 0,
      notes,
      ...(appliedDiscount ? { discount: appliedDiscount } : {}),
      termsAccepted: termsAttested,
      ...(isPrueba && leadId ? { leadId } : {}),
      ...(customer && whatsappAsked ? { whatsappOptIn: true } : {}),
    };
    startTransition(async () => {
      const res = await createManualBookingAction(input);
      if (res.ok) {
        toast({ tone: "ok", message: "Reserva creada." });
        setSuccess({
          result: res.data,
          snapshot: {
            date,
            startMinute: selectedStart,
            durationHours: duration,
            type,
            name: res.data.customer.name ?? undefined,
            phone: res.data.customer.phone ?? undefined,
            addonNames: addons.filter((a) => addonKeys.includes(a.key)).map((a) => a.name),
          },
        });
        loadDay(date); // la reserva recién creada aparece en la cinta al volver
      } else {
        setSubmitError(res.error);
        toast({ tone: "error", message: res.error });
      }
    });
  };

  const resetForAnother = () => {
    setSuccess(null);
    setStart(null);
    setRec("none");
    setExtras([]);
    setCustomer(null);
    setCreating(null);
    setWalkInOpen(false);
    setWalkInName("");
    setPointsValue("");
    setPaid(false);
    setPayMethod(null);
    setNotes("");
    setTermsAttested(false);
    setDiscountOn(false);
    setDiscountTarget("room");
    setDiscountValue("");
    setDiscountReason("");
    setSubmitError(null);
  };

  const dayLabel = DateTime.fromISO(date).setLocale("es").toFormat("ccc d LLL");
  const selectionLabel =
    selectedStart !== null
      ? `${dayLabel} · ${hhmm(selectedStart)}–${hhmm(selectedStart + duration * 60)} · ${fmtHours(duration)}`
      : null;
  const hourlyKeys = new Set(addons.filter((a) => a.kind === "per_hour").map((a) => a.key));

  // ── éxito: panel de confirmación en lugar de la consola
  if (success) {
    const { result, snapshot } = success;
    const message = manualBookingWhatsAppMessage({
      name: snapshot.name,
      date: snapshot.date,
      startMinute: snapshot.startMinute,
      durationHours: snapshot.durationHours,
      total: result.amount,
      type: snapshot.type,
      paymentMethod: result.paymentMethod,
      addonNames: snapshot.addonNames,
    });
    const waHref = snapshot.phone ? waLink(snapshot.phone, message) : null;
    const isPendiente = snapshot.type !== "cortesia" && result.paymentMethod === null;
    return (
      <SuccessPanel
        heading={isPendiente ? "Reserva creada, pendiente de pago" : "Reserva creada"}
        rows={[
          {
            label: "Día y hora",
            value: `${DateTime.fromISO(snapshot.date).setLocale("es").toFormat("ccc d LLL")} · ${hhmm(snapshot.startMinute)}–${hhmm(snapshot.startMinute + snapshot.durationHours * 60)}`,
          },
          { label: "Duración", value: fmtHours(snapshot.durationHours) },
          { label: "Cliente", value: snapshot.name ?? "Sin nombre" },
          { label: "Tipo", value: TYPE_LABEL[snapshot.type] },
          {
            label: "Pago",
            value:
              snapshot.type === "cortesia"
                ? "Sin cobro"
                : result.paymentMethod
                  ? `Pagada · ${PAYMENT_METHOD_LABEL[result.paymentMethod as PaymentMethod]}`
                  : "Pendiente",
          },
          { label: result.amount !== null ? "Total" : "Valor", value: result.amount !== null ? formatCLP(result.amount) : "Sin cobro" },
        ]}
        waHref={waHref}
        reservationId={result.reservationId}
        noPhone={!waHref}
        onReset={resetForAnother}
      />
    );
  }

  const retryDay = (
    <div className="flex flex-col items-start gap-3">
      <p className="label-sm text-sirena">No se pudo cargar la disponibilidad.</p>
      <button type="button" onClick={() => loadDay(date)} className={btn("secondary", "sm")}>
        Reintentar
      </button>
    </div>
  );

  return (
    <div className="mt-8 grid gap-6 pb-24 lg:grid-cols-[1fr_22rem] lg:items-start lg:pb-0">
      {/* IZQUIERDA: tipo → día y hora → cinta del día → extras → cliente */}
      <div className="flex flex-col gap-6">
        <Card title="Tipo de reserva">
          <Choice
            name="booking-type"
            legend="Tipo de reserva"
            hideLegend
            options={TYPE_OPTIONS}
            value={type}
            onChange={(t) => {
              setType(t);
              if (t === "prueba") {
                // Definición de la prueba: 1 hora, precio fijo, sin extras ni puntos.
                setDuration(1);
                setRec("none");
                setExtras([]);
                setPointsValue("");
                setDiscountOn(false);
                setWalkInOpen(false);
              }
              // Lo que cobra va en horas enteras: al salir de cortesía, 1,5 h vuelve a 1 h.
              if (durationStepFor(t) === 1 && !Number.isInteger(duration)) setDuration(Math.floor(duration));
            }}
          />
          <p className="mt-2.5 label-sm text-bone-quiet">
            {isCortesia
              ? "Sin cobro ni boleta. Admite medias horas y horarios fuera de apertura."
              : isPrueba
                ? `Sesión guiada de 1 h a ${formatCLP(trialPrice)}. Sin PIN: la recibes tú. Al pagarse deja un crédito de 7 días para inscribirse.`
                : "Se cobra la tarifa de la sala. El pago se registra en la caja."}
          </p>
        </Card>

        <Card title="Día y hora">
          <div className="grid gap-6 md:grid-cols-2 md:items-start">
            <AdminCalendar
              month={month}
              today={today}
              maxDate={maxDate}
              selected={date}
              dayStatus={dayStatus}
              loading={loadingMonth}
              onSelect={selectDate}
              onMonth={changeMonth}
            />
            <div className="flex flex-col gap-5">
              <div>
                <span className="label-sm text-bone-quiet">Duración</span>
                <div className="mt-2">
                  {isPrueba ? (
                    <p className="font-display text-2xl text-bone">1 h <span className="label-sm text-bone-quiet">· fija</span></p>
                  ) : (
                    <DurationStepper
                      duration={duration}
                      maxDuration={maxDuration}
                      volumeDiscounts={volumeDiscounts}
                      onChange={setDuration}
                      step={durationStepFor(type)}
                    />
                  )}
                </div>
              </div>
              <div>
                <span className="label-sm text-bone-quiet">Horarios</span>
                <div className="mt-2">
                  {loadingDay ? (
                    <div className="grid grid-cols-2 gap-1.5">
                      {Array.from({ length: 8 }).map((_, i) => (
                        <Skeleton key={i} className="h-10" />
                      ))}
                    </div>
                  ) : dayError ? (
                    retryDay
                  ) : avail?.closed && !isCortesia ? (
                    <p className="label-sm py-6 text-bone-quiet">
                      Cerrado ese día. Solo una cortesía puede registrarse fuera de horario.
                    </p>
                  ) : (
                    <SlotGrid slots={mainSlots} outOfHours={oohSlots} selected={selectedStart} onSelect={setStart} />
                  )}
                </div>
              </div>
            </div>
          </div>
        </Card>

        <Card title={`Día en cabina — ${dayLabel}`}>
          {loadingDay ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ) : dayError ? (
            retryDay
          ) : (
            <>
              {avail?.closed && <p className="label-sm mb-3 text-bone-quiet">Cerrado ese día.</p>}
              <DayStrip
                open={open}
                close={close}
                occupancy={occupancy}
                selection={
                  selectedStart !== null ? { start: selectedStart, end: selectedStart + duration * 60 } : null
                }
              />
            </>
          )}
        </Card>

        {addons.length > 0 && !isPrueba && (
          <Card title="Extras">
            <AddonPicker
              addons={addons}
              rec={rec}
              extras={extras}
              onRec={setRec}
              onToggleExtra={(key) =>
                setExtras((xs) => (xs.includes(key) ? xs.filter((k) => k !== key) : [...xs, key]))
              }
            />
          </Card>
        )}

        <Card title="Cliente">
          <div className="flex flex-col gap-4">
            {/* Tres estados excluyentes: ficha elegida, alta rápida, o buscar.
                El contacto ya NO se tipea acá — sale de la ficha, en el servidor. */}
            {customer ? (
              <CustomerSummary
                customer={customer}
                canManageCustomers={canManageCustomers}
                onChange={() => {
                  setCustomer(null);
                  setPointsValue("");
                }}
                onClear={() => {
                  setCustomer(null);
                  setWalkInName("");
                  setPointsValue("");
                }}
              />
            ) : creating ? (
              <NuevoClienteForm
                create={createCustomerAction}
                lookupPhone={lookupCustomerPhoneAction}
                prefill={creating}
                onCreated={(c) => {
                  setCustomer(c);
                  setCreating(null);
                  setWalkInName("");
                  toast({ tone: "ok", message: "Cliente creado." });
                }}
                onCancel={() => setCreating(null)}
              />
            ) : (
              <>
                <CustomerPicker
                  search={searchCustomersAction}
                  // Elegir ficha limpia el walk-in: si sobrevive, "Cambiar" vuelve
                  // al buscador con un nombre viejo listo para bautizar la reserva.
                  onSelect={(c) => {
                    setCustomer(c);
                    setWalkInName("");
                    setWalkInOpen(false);
                    // Lo tipeado era contra el saldo de OTRA persona.
                    setPointsValue("");
                  }}
                  onCreateNew={(prefill) => setCreating(prefill)}
                />
                {/* Walk-in solo-nombre: sigue siendo legal (decisión del dueño).
                    No crea ficha, así que no acumula puntos ni historial. */}
                {walkInOpen ? (
                  <Field label="Solo nombre" hint="Sin ficha: no acumula Beatcoins ni historial.">
                    <Input
                      type="text"
                      value={walkInName}
                      maxLength={80}
                      onChange={(e) => setWalkInName(e.target.value)}
                      autoComplete="off"
                    />
                  </Field>
                ) : (
                  <button
                    type="button"
                    className="self-start label-sm text-bone-quiet underline"
                    onClick={() => setWalkInOpen(true)}
                  >
                    Solo nombre (sin ficha)
                  </button>
                )}
              </>
            )}
            <Field label="Notas internas" hint="Solo para el panel. No se envían al cliente.">
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
            </Field>
            {/* Atestación de consentimiento (staff): confirma que el cliente aceptó los T&C.
                No bloquea el agendado; registra terms_source='staff' en el pedido pagado. */}
            <label className="flex items-start gap-2.5 text-bone-dim">
              <input
                type="checkbox"
                checked={termsAttested}
                onChange={(e) => setTermsAttested(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-gold"
              />
              <span className="label-sm leading-relaxed">
                El cliente aceptó los{" "}
                <a href="/terminos" target="_blank" rel="noreferrer" className="text-gold hover:opacity-80">
                  términos y condiciones
                </a>{" "}
                y la{" "}
                <a href="/privacidad" target="_blank" rel="noreferrer" className="text-gold hover:opacity-80">
                  política de privacidad
                </a>
                .
              </span>
            </label>
            {/* Alta de avisos por WhatsApp a pedido del cliente (solo con ficha y teléfono). Solo
                da de alta: la baja se hace en la ficha del cliente. */}
            {customer?.phone &&
              (customer.whatsapp.optIn ? (
                <p className="label-sm text-bone-quiet">Ya recibe avisos por WhatsApp.</p>
              ) : (
                <label className="flex items-start gap-2.5 text-bone-dim">
                  <input
                    type="checkbox"
                    checked={whatsappAsked}
                    onChange={(e) => setWhatsappAsked(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-gold"
                  />
                  <span className="label-sm leading-relaxed">El cliente quiere avisos por WhatsApp.</span>
                </label>
              ))}
          </div>
        </Card>
      </div>

      {/* DERECHA: la caja */}
      <CobroCard
        isCortesia={isCortesia}
        quote={quote}
        discount={discountState}
        points={
          canRedeem && customer
            ? {
                balance: customer.pointsBalance,
                value: pointsValue,
                applied: pointsApplied,
                max: pointsMax,
                onValue: (v) => setPointsValue(v.replace(/\D/g, "").slice(0, 8)),
                onAll: () => setPointsValue(String(pointsMax)),
              }
            : null
        }
        quoting={quoting}
        quoteError={quoteError}
        hasSelection={selectedStart !== null}
        selectionLabel={selectionLabel}
        duration={duration}
        hourlyKeys={hourlyKeys}
        paid={paid}
        onPaid={(p) => {
          setPaid(p);
          if (!p) setPayMethod(null);
        }}
        method={payMethod}
        onMethod={setPayMethod}
        coversAll={coversAll}
        fixedLabel={isPrueba ? "Sesión de prueba · Curso DJ · 1 h" : null}
        warning={warning}
        error={submitError}
        pending={pending}
        canSubmit={canSubmit}
        onSubmit={submit}
      />

      {/* Barra fija móvil: aparece con horario elegido */}
      {selectedStart !== null && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-between gap-4 border-t hairline bg-ink/95 px-4 py-3 backdrop-blur lg:hidden">
          <div>
            <div className="label-sm text-bone-quiet">{isCortesia ? "Valor cortesía" : "Total"}</div>
            <div className="font-display text-xl text-bone">
              {displayTotal !== null ? formatCLP(displayTotal) : quoting ? <Skeleton className="h-6 w-20" /> : "—"}
            </div>
          </div>
          <button type="button" onClick={submit} disabled={!canSubmit} className={btn("primary")}>
            {pending ? "…" : isCortesia ? "Registrar cortesía" : effectivePaid ? "Crear reserva" : "Crear pendiente"}
          </button>
        </div>
      )}
    </div>
  );
}
