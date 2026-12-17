import test from "node:test";
import assert from "node:assert/strict";
import { buildReportLedger, buildInvoicesReport, buildSalesByClosureDay, summarizeLedger, closureBoundary, reportDay, reportDayStart, vatLedgerReport } from "../src/lib/report-ledger.ts";

const moment = (hour, day = "2026-11-15") => `${day}T${hour}:00.000Z`;
const receipt = (patch = {}) => ({ id: 1, orderId: 1, importo: "30.00", iva: "2.73",
  createdAt: moment("22:00"), emissionStatus: "confirmed", annullato: false, annullatoAt: null, ...patch });
const invoice = (patch = {}) => ({ id: 2, orderId: 2, totale: "50.00", iva: "4.55",
  createdAt: moment("23:00"), issuedAt: moment("23:30"), stato: "emessa", tipoDocumento: "TD01", ...patch });
const payment = (patch = {}) => ({ orderId: 2, amount: "50.00", method: "card", operationId: "invoice-2", createdAt: moment("23:15"), ...patch });
const summary = (data, from = moment("21:00"), to = moment("03:00", "2026-11-16")) =>
  summarizeLedger({ receipts: [], invoices: [], payments: [], ...data }, from ? new Date(from) : null, new Date(to));

test("a fiscal service crosses midnight and includes invoices not sent to the RT", () => {
  const result = summary({ receipts: [receipt(), receipt({ id: 2, createdAt: moment("01:00", "2026-11-16") })], invoices: [invoice()] });
  assert.equal(result.rtRecorded, "60.00");
  assert.equal(result.invoices, "50.00");
  assert.equal(result.total, "110.00");
  assert.equal(result.iva, "10.01");
});
test("unknown, pending, transmitting, unverified and legacy documents never masquerade as confirmed RT sales", () => {
  const result = summary({ receipts: ["confirmed", "issued", "unknown", "pending", "transmitting", "unverified", "legacy"].map(emissionStatus => receipt({ emissionStatus })) });
  assert.equal(result.rtRecorded, "60.00");
  assert.equal(result.uncertainCount, 4);
  assert.equal(result.uncertainTotal, "120.00");
  assert.equal(result.legacyTotal, "30.00");
});
test("a paid invoice draft contributes once; an unpaid draft or cancelled invoice contributes nothing", () => {
  const data = { invoices: [invoice({ stato: "bozza", issuedAt: null }), invoice({ id: 3, stato: "bozza" }), invoice({ id: 4, stato: "annullata" })], payments: [payment()] };
  const result = summary(data);
  assert.equal(result.total, "50.00");
  assert.equal(result.paidDrafts, "50.00");
  assert.equal(result.paymentsTotal, "50.00");
  assert.deepEqual(result.methods, [{ method: "card", amount: "50.00" }]);
  const emitted = summary({ ...data, invoices: [invoice({ issuedAt: moment("01:00", "2026-11-16") })] });
  assert.equal(emitted.total, "50.00");
});
test("split receipts remain counted while their table is still open; repeated products do not multiply payments", () => {
  assert.equal(summary({ receipts: [receipt(), receipt({ id: 2, importo: "10.01" })] }).total, "40.01");
  assert.equal(summary({ payments: [payment()] }).total, "0.00");
});
test("invoice and receipt for the same order are not added twice, in either chronological order", () => {
  for (const createdAt of [moment("22:00"), moment("23:45")]) {
    const result = summary({ receipts: [receipt({ orderId: 2, createdAt })], invoices: [invoice()] });
    assert.equal(result.rtRecorded, "30.00");
    assert.equal(result.invoices, "50.00");
    assert.equal(result.overlap, "30.00");
    assert.equal(result.total, "50.00");
  }
});
test("a later invoice does not recount a receipt from the previous fiscal service", () => {
  const result = summary({ receipts: [receipt({ orderId: 2 })], invoices: [invoice({ issuedAt: moment("01:00", "2026-11-16") })] },
    moment("00:00", "2026-11-16"));
  assert.equal(result.rtRecorded, "0.00");
  assert.equal(result.invoices, "50.00");
  assert.equal(result.overlap, "30.00");
  assert.equal(result.total, "20.00");
});
test("voids reduce the period in which cancellation was confirmed, including older receipts", () => {
  const result = summary({ receipts: [receipt({ annullato: true, annullatoAt: moment("01:00", "2026-11-16") })] }, moment("00:00", "2026-11-16"));
  assert.equal(result.rtRecorded, "-30.00");
  assert.equal(result.total, "-30.00");
});
test("credit notes are negative and a reprint never creates a ledger entry", () => {
  const result = summary({ invoices: [invoice(), invoice({ id: 3, tipoDocumento: "TD04", totale: "10.00", iva: "0.91" })] });
  assert.equal(result.invoices, "40.00");
  assert.equal(result.iva, "3.64");
});
test("service boundaries are half-open, include all history without a prior closure and use integer cents", () => {
  const data = { receipts: [receipt({ importo: "0.10", createdAt: moment("21:00") }), receipt({ importo: "0.20" }), receipt({ createdAt: moment("03:00", "2026-11-16") })] };
  assert.equal(summary(data).total, "0.30");
  assert.equal(summary({ receipts: [receipt()] }, null).total, "30.00");
  assert.throws(() => buildReportLedger({ receipts: [receipt({ importo: "not-money" })], invoices: [], payments: [] }), /non valido/);
});
test("invoice attribution follows payment/emission, not the creation of an unpaid draft", () => {
  assert.equal(summary({ invoices: [invoice({ createdAt: "2026-10-01T12:00:00Z", issuedAt: moment("23:00") })] }).total, "50.00");
  assert.equal(summary({ invoices: [invoice({ createdAt: "2026-10-01T12:00:00Z", issuedAt: null })] }).historicalInvoiceDates, false);
  assert.equal(summary({ invoices: [invoice({ issuedAt: null })] }).historicalInvoiceDates, true);
});
test("reconciling an old Z today does not move its service boundary to today", () => {
  const report = { createdAt: moment("22:00"), completedAt: "2026-11-30T10:00:00Z", response: JSON.stringify({ accounting: { to: moment("23:00") } }) };
  assert.equal(closureBoundary(report).toISOString(), moment("23:00"));
  assert.equal(closureBoundary({ ...report, response: "old-response" }).toISOString(), moment("22:00"));
});
test("calendar statistics use Italian days, including DST changes", () => {
  assert.equal(reportDay("2026-11-15T23:30:00Z"), "2026-11-16");
  assert.equal(reportDayStart("2026-11-16").toISOString(), "2026-11-15T23:00:00.000Z");
  assert.equal(reportDayStart("2026-07-16").toISOString(), "2026-07-15T22:00:00.000Z");
  assert.equal(reportDayStart("2026-03-29").toISOString(), "2026-03-28T23:00:00.000Z");
  assert.equal(reportDayStart("2026-10-25").toISOString(), "2026-10-24T22:00:00.000Z");
  assert.throws(() => reportDayStart("2026-02-30"), /non valida/);
});
test("VAT management totals use the same invoice and RT ledger, with no duplicated revenue", () => {
  const data = { receipts: [receipt({ orderId: 2 })], invoices: [invoice()], payments: [] };
  const rows = vatLedgerReport(data, new Date(moment("21:00")), new Date(moment("03:00", "2026-11-16")));
  assert.equal(rows.reduce((s, r) => s + Number(r.totale), 0).toFixed(2), "50.00");
  assert.equal(rows.reduce((s, r) => s + Number(r.iva), 0).toFixed(2), "4.55");
});
test("cash payments with change count net collected cash, not tendered banknote amount", () => {
  const result = summary({
    receipts: [receipt({ importo: "12.50", iva: "1.14" })],
    payments: [
      { orderId: 1, amount: "20.00", change: "7.50", method: "cash", operationId: null, createdAt: moment("22:00") },
      { orderId: 2, amount: "10.00", change: null, method: "card", operationId: null, createdAt: moment("22:05") },
    ],
  });
  assert.equal(result.rtRecorded, "12.50");
  assert.equal(result.paymentsTotal, "22.50");
  assert.deepEqual(result.methods, [
    { method: "cash", amount: "12.50" },
    { method: "card", amount: "10.00" },
  ]);
});
test("invoices report shows emission status and payment method for a chosen day, excluding cancelled from totals", () => {
  const report = buildInvoicesReport(
    [
      { id: 10, numeroDocumento: "1/24", data: "2026-12-16", customerName: "Alfa Srl", orderId: 100, tipoDocumento: "TD01", stato: "emessa", totale: "50.00", issuedAt: moment("19:00", "2026-12-16"), createdAt: moment("18:55", "2026-12-16") },
      { id: 11, numeroDocumento: "1/25", data: "2026-12-16", customerName: "Beta Snc", orderId: 101, tipoDocumento: "TD01", stato: "bozza", totale: "30.00", issuedAt: null, createdAt: moment("20:00", "2026-12-16") },
      { id: 12, numeroDocumento: "1/26", data: "2026-12-16", customerName: "Gamma Srl", orderId: null, tipoDocumento: "TD01", stato: "emessa", totale: "20.00", issuedAt: moment("21:00", "2026-12-16"), createdAt: moment("21:00", "2026-12-16") },
      { id: 13, numeroDocumento: "1/27", data: "2026-12-16", customerName: "Annullata", orderId: null, tipoDocumento: "TD01", stato: "annullata", totale: "99.00", issuedAt: null, createdAt: moment("21:10", "2026-12-16") },
      { id: 14, numeroDocumento: "1/28", data: "2026-12-17", customerName: "Altro giorno", orderId: null, tipoDocumento: "TD01", stato: "emessa", totale: "40.00", issuedAt: moment("10:00", "2026-12-17"), createdAt: moment("10:00", "2026-12-17") },
    ],
    [
      { orderId: 100, amount: "50.00", change: null, method: "card", operationId: "invoice-10", createdAt: moment("18:56", "2026-12-16") },
      { orderId: 101, amount: "50.00", change: "20.00", method: "contanti", operationId: null, createdAt: moment("20:01", "2026-12-16") },
    ],
    "2026-12-16",
    "2026-12-16",
  );
  assert.equal(report.count, 3);
  assert.equal(report.emesseCount, 2);
  assert.equal(report.bozzeCount, 1);
  assert.equal(report.annullateCount, 1);
  assert.equal(report.total, "100.00");
  assert.equal(report.invoices.length, 4);
  const byId = Object.fromEntries(report.invoices.map(r => [r.id, r]));
  assert.equal(byId[10].emessa, true);
  assert.deepEqual(byId[10].paymentMethods, ["card"]);
  assert.equal(byId[11].emessa, false);
  assert.deepEqual(byId[11].paymentMethods, ["cash"]);
  assert.equal(byId[11].paidAmount, "30.00");
  assert.equal(byId[12].emessa, true);
  assert.deepEqual(byId[12].paymentMethods, []);
});

test("sales by closure day keeps after-midnight sales on Tuesday's Z closure and leaves closed Wednesday at 0.00", () => {
  // Europe/Rome in December is UTC+1:
  // Tuesday 2026-12-15 21:00 local = 20:00Z
  // Wednesday 2026-12-16 01:30 local = 00:30Z (€218 after midnight!)
  // Wednesday 2026-12-16 02:30 local = 01:30Z (Z closure for Tuesday service)
  // Wednesday: pub closed all day. Thursday 2026-12-17 19:00 local = 18:00Z (€100 open shift)
  const data = {
    receipts: [
      receipt({ id: 1, orderId: 1, importo: "400.00", iva: "36.36", createdAt: "2026-12-15T20:00:00.000Z" }),
      receipt({ id: 2, orderId: 2, importo: "218.00", iva: "19.82", createdAt: "2026-12-16T00:30:00.000Z" }),
      receipt({ id: 3, orderId: 3, importo: "100.00", iva: "9.09", createdAt: "2026-12-17T18:00:00.000Z" }),
    ],
    invoices: [],
    payments: [],
  };
  const closures = [
    { createdAt: "2026-12-16T01:30:00.000Z", response: JSON.stringify({ accounting: { to: "2026-12-16T01:30:00.000Z" } }) },
  ];
  const orders = [
    { createdAt: "2026-12-15T20:00:00.000Z" },
    { createdAt: "2026-12-16T00:30:00.000Z" },
    { createdAt: "2026-12-17T18:00:00.000Z" },
  ];
  const days = buildSalesByClosureDay(data, closures, orders, ["2026-12-15", "2026-12-16", "2026-12-17"], new Date("2026-12-17T20:00:00.000Z"));
  assert.deepEqual(days, [
    { date: "2026-12-15", revenue: "618.00", orders: 2 },
    { date: "2026-12-16", revenue: "0.00", orders: 0 },
    { date: "2026-12-17", revenue: "100.00", orders: 1 },
  ]);

  // Even if the owner forgot to run Z on Tuesday night and ran Z on Wednesday at 17:00 local before opening:
  const lateClosure = [
    { createdAt: "2026-12-16T16:00:00.000Z", response: JSON.stringify({ accounting: { to: "2026-12-16T16:00:00.000Z" } }) },
  ];
  const lateDays = buildSalesByClosureDay(data, lateClosure, orders, ["2026-12-15", "2026-12-16", "2026-12-17"], new Date("2026-12-17T20:00:00.000Z"));
  assert.deepEqual(lateDays, [
    { date: "2026-12-15", revenue: "618.00", orders: 2 },
    { date: "2026-12-16", revenue: "0.00", orders: 0 },
    { date: "2026-12-17", revenue: "100.00", orders: 1 },
  ]);
});
