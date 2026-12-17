/** Pure accounting projection. Never talks to the RT and never repeats a payment. */
type Moment = Date | string;
type Receipt = {
  id: number; orderId: number | null; importo: string; iva: string; createdAt: Moment;
  emissionStatus: string; annullato: boolean; annullatoAt: Moment | null;
  printerSerial?: string | null;
};
type Invoice = {
  id: number; orderId: number | null; totale: string; iva: string; createdAt: Moment;
  issuedAt?: Moment | null; stato: string; tipoDocumento: string;
};
type Payment = { orderId: number; amount: string; change?: string | null; method: string; operationId: string | null; createdAt: Moment };
export type ReportData = { receipts: Receipt[]; invoices: Invoice[]; payments: Payment[] };
export const reportDay = (at: Moment) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome",
  year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const reportHour = (at: Moment) => Number(new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Rome", hour: "2-digit", hourCycle: "h23",
}).format(new Date(at)));
const prevCalendarDay = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};
/** Hospitality business day: 00:00–05:59 Europe/Rome belongs to the previous evening's service. */
export const businessDay = (at: Moment) => {
  const day = reportDay(at);
  return reportHour(at) < 6 ? prevCalendarDay(day) : day;
};
export function reportDayStart(day: string): Date {
  const utc = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== day) {
    throw new Error("Data non valida");
  }
  const offset = new Intl.DateTimeFormat("en", { timeZone: "Europe/Rome", timeZoneName: "longOffset" })
    .formatToParts(utc).find(p => p.type === "timeZoneName")!.value.replace("GMT", "");
  return new Date(`${day}T00:00:00${offset}`);
}
const minor = (value: string) => {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error("Importo contabile non valido");
  return Math.round(n * 100);
};
const money = (value: number) => (value / 100).toFixed(2);
const time = (value: Moment) => new Date(value).getTime();
const proven = (status: string) => status === "confirmed" || status === "issued";
// Cash payments store tendered amount in `amount` and returned change in `change`.
const netPayment = (p: Payment) => Math.max(0, minor(p.amount) - (p.change != null && p.change !== "" ? minor(p.change) : 0));

export function buildReportLedger(data: ReportData) {
  const entries: { at: number; rt: number; invoice: number; overlap: number; revenue: number; iva: number; draft: number }[] = [];
  const events: { at: number; orderId: number | null; rt: number; invoice: number; iva: number; draft: number }[] = [];
  for (const r of data.receipts) {
    if (!proven(r.emissionStatus)) continue;
    events.push({ at: time(r.createdAt), orderId: r.orderId, rt: minor(r.importo), invoice: 0, iva: minor(r.iva), draft: 0 });
    if (r.annullato && r.annullatoAt) events.push({
      at: time(r.annullatoAt), orderId: r.orderId, rt: -minor(r.importo), invoice: 0, iva: -minor(r.iva), draft: 0,
    });
    // Old voids without a timestamp cannot be assigned to a later shift.
    else if (r.annullato) events.pop();
  }
  const invoicePayments = new Map<string, Payment>();
  for (const payment of data.payments) {
    if (payment.operationId?.startsWith("invoice-") && !invoicePayments.has(payment.operationId)) invoicePayments.set(payment.operationId, payment);
  }
  for (const inv of data.invoices) {
    if (inv.stato === "annullata") continue;
    const payment = invoicePayments.get(`invoice-${inv.id}`);
    if (inv.stato !== "emessa" && !payment) continue;
    const sign = inv.tipoDocumento === "TD04" ? -1 : 1;
    const issuedAt = time(inv.issuedAt ?? inv.createdAt);
    // A paid draft is real collected turnover even before XML creation.
    const at = payment ? Math.min(time(payment.createdAt), inv.stato === "emessa" ? issuedAt : Infinity) : issuedAt;
    events.push({ at, orderId: sign < 0 ? null : inv.orderId, rt: 0, invoice: sign * minor(inv.totale),
      iva: sign * minor(inv.iva), draft: inv.stato === "bozza" ? minor(inv.totale) : 0 });
  }
  // Count a sale once even if an invoice is subsequently issued for its receipts.
  // Allocate the overlap when the second document actually appears, not to an
  // arbitrary calendar day; this works across midnight and across Z closures.
  const orders = new Map<number, { rt: number; invoice: number; ivaRt: number; ivaInvoice: number }>();
  for (const event of events.sort((a, b) => a.at - b.at)) {
    let overlap = 0;
    let ivaOverlap = 0;
    if (event.orderId != null) {
      const prev = orders.get(event.orderId) ?? { rt: 0, invoice: 0, ivaRt: 0, ivaInvoice: 0 };
      const next = { rt: prev.rt + event.rt, invoice: prev.invoice + event.invoice,
        ivaRt: prev.ivaRt + (event.rt ? event.iva : 0), ivaInvoice: prev.ivaInvoice + (event.invoice ? event.iva : 0) };
      overlap = Math.min(next.rt, next.invoice) - Math.min(prev.rt, prev.invoice);
      ivaOverlap = Math.min(next.ivaRt, next.ivaInvoice) - Math.min(prev.ivaRt, prev.ivaInvoice);
      orders.set(event.orderId, next);
    }
    entries.push({ at: event.at, rt: event.rt, invoice: event.invoice, overlap,
      revenue: event.rt + event.invoice - overlap, iva: event.iva - ivaOverlap, draft: event.draft });
  }
  return entries;
}

export function summarizeLedger(data: ReportData, from: Date | null, to: Date) {
  const start = from?.getTime() ?? -Infinity;
  const end = to.getTime();
  const inside = (at: Moment) => time(at) >= start && time(at) < end;
  const entries = buildReportLedger(data).filter(e => e.at >= start && e.at < end);
  const sum = (field: "rt" | "invoice" | "overlap" | "revenue" | "iva" | "draft") => money(entries.reduce((s, e) => s + e[field], 0));
  const receipts = data.receipts.filter(r => inside(r.createdAt));
  const payments = data.payments.filter(p => inside(p.createdAt));
  const methods = new Map<string, number>();
  for (const p of payments) {
    const method = ({ contanti: "cash", bancomat: "card", carta: "card" } as Record<string, string>)[p.method] ?? p.method;
    methods.set(method, (methods.get(method) ?? 0) + netPayment(p));
  }
  const uncertain = receipts.filter(r => !proven(r.emissionStatus) && r.emissionStatus !== "legacy" && !r.annullato);
  const legacy = receipts.filter(r => r.emissionStatus === "legacy" && !r.annullato);
  return {
    from: from?.toISOString() ?? null, to: to.toISOString(),
    rtRecorded: sum("rt"), invoices: sum("invoice"), overlap: sum("overlap"),
    total: sum("revenue"), iva: sum("iva"), paidDrafts: sum("draft"),
    receiptsCount: receipts.filter(r => proven(r.emissionStatus) && !r.annullato).length,
    uncertainTotal: money(uncertain.reduce((s, r) => s + minor(r.importo), 0)), uncertainCount: uncertain.length,
    legacyTotal: money(legacy.reduce((s, r) => s + minor(r.importo), 0)),
    paymentsTotal: money(payments.reduce((s, p) => s + netPayment(p), 0)),
    methods: [...methods].map(([method, amount]) => ({ method, amount: money(amount) })),
    historicalInvoiceDates: data.invoices.some(inv => inv.stato === "emessa" && !inv.issuedAt && inside(inv.createdAt)),
  };
}

export function vatLedgerReport(data: ReportData, from: Date, to: Date) {
  const groups = new Map<string, { gross: number; vat: number; count: number }>();
  for (const e of buildReportLedger(data)) {
    if (e.at < from.getTime() || e.at >= to.getTime() || (!e.revenue && !e.iva)) continue;
    const base = e.revenue - e.iva;
    // Effective document-level rate only: original RT receipts don't retain
    // individual VAT buckets. Never advertise this as the official RT VAT split.
    const rate = base ? String(Math.round(e.iva * 100 / base)) : "0";
    const group = groups.get(rate) ?? { gross: 0, vat: 0, count: 0 };
    groups.set(rate, { gross: group.gross + e.revenue, vat: group.vat + e.iva, count: group.count + 1 });
  }
  return [...groups].sort(([a], [b]) => Number(b) - Number(a)).map(([aliquota, group]) => ({
    aliquota, imponibile: money(group.gross - group.vat), iva: money(group.vat),
    totale: money(group.gross), orders: group.count, scontrini: group.count,
  }));
}

/** The period ends at the attempt, never at a delayed reconciliation date. */
export function closureBoundary(report: { createdAt: Moment; response: string | null }): Date {
  let evidence;
  try { evidence = JSON.parse(report.response ?? "{}"); } catch { /* older record */ }
  const value = evidence?.accounting?.to;
  const date = value ? new Date(value) : new Date(report.createdAt);
  return Number.isFinite(date.getTime()) ? date : new Date(report.createdAt);
}

export type ClosureRecord = { createdAt: Moment; response: string | null };

/**
 * Attribute sales and paid orders to real Z-closure business days so sales made
 * after midnight before the Z closure stay on the evening they started, and a
 * closed day after that Z closure shows € 0.00.
 */
export function buildSalesByClosureDay(
  data: ReportData,
  closures: ClosureRecord[],
  orders: { createdAt: Moment }[],
  dayList: string[],
  now: Date = new Date(),
) {
  const nowMs = now.getTime();
  const boundaries = closures
    .map(c => closureBoundary(c).getTime())
    .filter(ms => Number.isFinite(ms) && ms <= nowMs)
    .sort((a, b) => a - b)
    .filter((ms, i, arr) => i === 0 || ms > arr[i - 1]);

  const entries = buildReportLedger(data).filter(e => e.at < nowMs);

  // Bucket index: 0..boundaries.length-1 are closed Z shifts; boundaries.length is the open shift.
  const bucketFor = (ms: number) => {
    let lo = 0;
    let hi = boundaries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ms < boundaries[mid]) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };

  // Determine the business day of each closed Z shift.
  const shiftLastEntry = new Map<number, number>();
  for (const e of entries) {
    const b = bucketFor(e.at);
    if (b < boundaries.length) {
      const prev = shiftLastEntry.get(b);
      if (prev == null || e.at > prev) shiftLastEntry.set(b, e.at);
    }
  }
  const shiftDay = (bucket: number, fallbackMs: number) => {
    if (bucket >= boundaries.length) return businessDay(new Date(fallbackMs));
    const closeMs = boundaries[bucket];
    const closeDay = businessDay(new Date(closeMs));
    // If Z was run late (e.g. next afternoon before opening) while all sales in the
    // shift belonged to an earlier business day, keep them on that earlier business day.
    const lastMs = shiftLastEntry.get(bucket);
    if (lastMs != null) {
      const lastDay = businessDay(new Date(lastMs));
      if (lastDay < closeDay) return lastDay;
    }
    return closeDay;
  };

  const byDay = new Map<string, { revenueCents: number; orders: number }>();
  for (const e of entries) {
    const day = shiftDay(bucketFor(e.at), e.at);
    const cur = byDay.get(day) ?? { revenueCents: 0, orders: 0 };
    cur.revenueCents += e.revenue;
    byDay.set(day, cur);
  }
  for (const o of orders) {
    const ms = time(o.createdAt);
    if (ms >= nowMs) continue;
    const day = shiftDay(bucketFor(ms), ms);
    const cur = byDay.get(day) ?? { revenueCents: 0, orders: 0 };
    cur.orders += 1;
    byDay.set(day, cur);
  }

  return dayList.map(date => {
    const cur = byDay.get(date) ?? { revenueCents: 0, orders: 0 };
    return {
      date,
      revenue: money(cur.revenueCents),
      orders: cur.orders,
    };
  });
}

const normalizeMethod = (method: string) =>
  ({ contanti: "cash", bancomat: "card", carta: "card" } as Record<string, string>)[method] ?? method;

export type InvoiceReportInput = {
  id: number;
  numeroDocumento: string;
  data: string;
  customerName: string | null;
  orderId: number | null;
  tipoDocumento: string;
  stato: string;
  totale: string;
  issuedAt: Moment | null;
  createdAt: Moment;
};

export function buildInvoicesReport(
  invoices: InvoiceReportInput[],
  payments: Payment[],
  from: string,
  to: string,
) {
  const byOp = new Map<string, Payment[]>();
  const byOrder = new Map<number, Payment[]>();
  for (const p of payments) {
    if (p.operationId?.startsWith("invoice-")) {
      const list = byOp.get(p.operationId) ?? [];
      list.push(p);
      byOp.set(p.operationId, list);
    } else {
      const list = byOrder.get(p.orderId) ?? [];
      list.push(p);
      byOrder.set(p.orderId, list);
    }
  }

  const inRange = invoices
    .filter(inv => inv.data >= from && inv.data <= to)
    .sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);

  let emesseCount = 0;
  let bozzeCount = 0;
  let annullateCount = 0;
  let totalCents = 0;
  const methodTotals = new Map<string, { count: number; total: number }>();

  const rows = inRange.map(inv => {
    const linked = byOp.get(`invoice-${inv.id}`)
      ?? (inv.orderId != null ? byOrder.get(inv.orderId) ?? [] : []);
    const methods: string[] = [];
    let paidCents = 0;
    for (const p of linked) {
      const m = normalizeMethod(p.method);
      if (!methods.includes(m)) methods.push(m);
      paidCents += netPayment(p);
    }

    const emessa = inv.stato === "emessa";
    if (inv.stato === "annullata") {
      annullateCount += 1;
    } else {
      if (emessa) emesseCount += 1;
      else bozzeCount += 1;
      const sign = inv.tipoDocumento === "TD04" ? -1 : 1;
      const signedCents = sign * minor(inv.totale);
      totalCents += signedCents;

      if (linked.length === 0) {
        const entry = methodTotals.get("unpaid") ?? { count: 0, total: 0 };
        entry.count += 1;
        entry.total += signedCents;
        methodTotals.set("unpaid", entry);
      } else if (methods.length === 1) {
        const entry = methodTotals.get(methods[0]) ?? { count: 0, total: 0 };
        entry.count += 1;
        entry.total += signedCents;
        methodTotals.set(methods[0], entry);
      } else {
        const seen = new Set<string>();
        for (const p of linked) {
          const m = normalizeMethod(p.method);
          const entry = methodTotals.get(m) ?? { count: 0, total: 0 };
          if (!seen.has(m)) { entry.count += 1; seen.add(m); }
          entry.total += sign * netPayment(p);
          methodTotals.set(m, entry);
        }
      }
    }

    return {
      id: inv.id,
      numeroDocumento: inv.numeroDocumento,
      data: inv.data,
      customerName: inv.customerName ?? null,
      tipoDocumento: inv.tipoDocumento,
      stato: inv.stato,
      emessa,
      totale: money(minor(inv.totale)),
      paymentMethods: methods,
      paidAmount: money(paidCents),
      issuedAt: inv.issuedAt ? new Date(inv.issuedAt).toISOString() : null,
      createdAt: new Date(inv.createdAt).toISOString(),
    };
  });

  return {
    from,
    to,
    count: emesseCount + bozzeCount,
    emesseCount,
    bozzeCount,
    annullateCount,
    total: money(totalCents),
    byMethod: [...methodTotals].map(([method, data]) => ({
      method,
      count: data.count,
      total: money(data.total),
    })),
    invoices: rows,
  };
}
