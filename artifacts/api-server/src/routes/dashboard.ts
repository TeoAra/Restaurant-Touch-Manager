import { Router } from "express";
import { db, ordersTable, orderItemsTable, productsTable, categoriesTable, tablesTable, paymentsTable, roomsTable, invoicesTable, customersTable, reservationsTable } from "@workspace/db";
import { eq, and, gte, lt, lte, desc, ne, sql } from "drizzle-orm";
import { loadReportData, accountingVatReport } from "../lib/fiscal-accounting";
import { buildReportLedger, buildInvoicesReport, summarizeLedger, reportDay, reportDayStart } from "../lib/report-ledger";
import { invoiceNumber } from "../lib/billing";
import { GetInvoicesReportResponse, GetSalesByCategoryResponse, GetSalesByHourResponse, GetDashboardAlertsResponse } from "@workspace/api-zod";

const router = Router();
const dayOffset = (days: number) => {
  const date = new Date(`${reportDay(new Date())}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

router.get("/summary", async (req, res) => {
  const today = reportDayStart(dayOffset(0));
  const yesterday = reportDayStart(dayOffset(-1));
  // Stesso giorno della settimana scorsa (es. giovedì vs giovedì scorso)
  const lastWeekStart = reportDayStart(dayOffset(-7));
  const lastWeekEnd = reportDayStart(dayOffset(-6));

  // Carichiamo solo gli ordini pagati degli ultimi 8 giorni (basta per oggi/ieri/settimana scorsa)
  const paidOrders = await db.select().from(ordersTable)
    .where(and(gte(ordersTable.createdAt, lastWeekStart), eq(ordersTable.status, "paid")));
  const openOrdersList = await db.select().from(ordersTable).where(eq(ordersTable.status, "open"));

  const todayOrders = paidOrders.filter(o => new Date(o.createdAt) >= today);
  const yesterdayOrders = paidOrders.filter(o => {
    const d = new Date(o.createdAt);
    return d >= yesterday && d < today;
  });
  const lastWeekOrders = paidOrders.filter(o => {
    const d = new Date(o.createdAt);
    return d >= lastWeekStart && d < lastWeekEnd;
  });

  const accounting = await loadReportData();
  const end = new Date();
  const revenue = (from: Date, to: Date) => Number(summarizeLedger(accounting, from, to).total);
  const todayRevenue = revenue(today, end);
  const avgOrderValue = todayOrders.length > 0 ? todayRevenue / todayOrders.length : 0;

  const tables = await db.select().from(tablesTable);
  const occupiedTables = tables.filter(t => t.status === "occupied").length;

  res.json({
    todayRevenue: todayRevenue.toFixed(2),
    todayOrders: todayOrders.length,
    openOrders: openOrdersList.length,
    occupiedTables,
    totalTables: tables.length,
    avgOrderValue: avgOrderValue.toFixed(2),
    yesterdayRevenue: revenue(yesterday, today).toFixed(2),
    yesterdayOrders: yesterdayOrders.length,
    lastWeekRevenue: revenue(lastWeekStart, lastWeekEnd).toFixed(2),
    lastWeekOrders: lastWeekOrders.length,
  });
});

router.get("/sales-by-day", async (req, res) => {
  // Range flessibile: ?days=7|14|30|90 (default 30, clamp 1..365)
  const daysRaw = parseInt(String(req.query.days ?? "30"), 10);
  const days = isNaN(daysRaw) ? 30 : Math.min(365, Math.max(1, daysRaw));

  const rangeStart = reportDayStart(dayOffset(-(days - 1)));

  const orders = await db.select().from(ordersTable)
    .where(and(gte(ordersTable.createdAt, rangeStart), eq(ordersTable.status, "paid")));

  const byDay = new Map<string, { revenue: number; orders: number }>();
  for (const order of orders) {
    const date = reportDay(order.createdAt);
    const existing = byDay.get(date) ?? { revenue: 0, orders: 0 };
    byDay.set(date, {
      revenue: existing.revenue,
      orders: existing.orders + 1,
    });
  }
  for (const entry of buildReportLedger(await loadReportData())) {
    if (entry.at < rangeStart.getTime() || entry.at >= Date.now()) continue;
    const date = reportDay(new Date(entry.at));
    const existing = byDay.get(date) ?? { revenue: 0, orders: 0 };
    byDay.set(date, { ...existing, revenue: existing.revenue + entry.revenue / 100 });
  }

  // Riempi tutti i giorni del periodo richiesto
  const result = [];
  for (let i = days - 1; i >= 0; i--) {
    const dateStr = dayOffset(-i);
    const data = byDay.get(dateStr) ?? { revenue: 0, orders: 0 };
    result.push({
      date: dateStr,
      revenue: data.revenue.toFixed(2),
      orders: data.orders,
    });
  }

  res.json(result);
});

router.get("/top-products", async (req, res) => {
  // Filtro periodo opzionale: ?from=YYYY-MM-DD&to=YYYY-MM-DD (default: tutto lo storico)
  const { from, to } = req.query as { from?: string; to?: string };
  const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

  // Il periodo è riferito alla data dell'ORDINE (nel fuso italiano, coerente con
  // sales-by-day), mai alla data dell'articolo.
  const conditions = [];
  if (isDate(from)) {
    try { conditions.push(gte(ordersTable.createdAt, reportDayStart(from!))); }
    catch { res.status(400).json({ error: "Data non valida" }); return; }
  }
  if (isDate(to)) {
    try {
      reportDayStart(to!);
      const nextDay = new Date(`${to}T00:00:00Z`);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      conditions.push(lt(ordersTable.createdAt, reportDayStart(nextDay.toISOString().slice(0, 10))));
    } catch { res.status(400).json({ error: "Data non valida" }); return; }
  }

  // Solo ordini pagati: il report deve riflettere le vendite reali,
  // non gli articoli di ordini ancora aperti o annullati.
  conditions.push(eq(ordersTable.status, "paid"));

  // Usa il nome reale attuale dal menu (products.name); solo se il prodotto è
  // stato eliminato usa il nome più recente registrato su order_items, mai MAX()
  // alfabetico che può mostrare vecchi nomi sostituiti.
  const rows = await db
    .select({
      productId: orderItemsTable.productId,
      productName: sql<string>`COALESCE(MAX(${productsTable.name}), (ARRAY_AGG(${orderItemsTable.productName} ORDER BY ${orderItemsTable.createdAt} DESC, ${orderItemsTable.id} DESC))[1])`,
      totalQuantity: sql<number>`SUM(${orderItemsTable.quantity})::int`,
      totalRevenue: sql<string>`SUM(${orderItemsTable.subtotal}::numeric)::text`,
    })
    .from(orderItemsTable)
    .innerJoin(ordersTable, eq(orderItemsTable.orderId, ordersTable.id))
    .leftJoin(productsTable, eq(orderItemsTable.productId, productsTable.id))
    .where(and(...conditions))
    .groupBy(orderItemsTable.productId)
    .orderBy(sql`SUM(${orderItemsTable.quantity}) DESC`)
    .limit(10);

  res.json(rows.map(r => ({
    productId: r.productId,
    productName: r.productName,
    totalQuantity: r.totalQuantity,
    totalRevenue: parseFloat(r.totalRevenue ?? "0").toFixed(2),
  })));
});

// ── Fatture nel periodo (riepilogo gestionale per Report, non fiscale) ───────
router.get("/invoices-report", async (req, res) => {
  const { from, to } = req.query as { from?: string; to?: string };
  const todayStr = reportDay(new Date());
  const fromDate = from || todayStr;
  const toDate = to || fromDate;
  try {
    const start = reportDayStart(fromDate);
    reportDayStart(toDate);
    const nextDay = new Date(`${toDate}T00:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const end = reportDayStart(nextDay.toISOString().slice(0, 10));
    if (start >= end) { res.status(400).json({ error: "Il periodo non è valido" }); return; }
  } catch {
    res.status(400).json({ error: "Data non valida" }); return;
  }

  const [invoices, payments] = await Promise.all([
    db.select({
      id: invoicesTable.id,
      numero: invoicesTable.numero,
      sezionale: invoicesTable.sezionale,
      anno: invoicesTable.anno,
      data: invoicesTable.data,
      orderId: invoicesTable.orderId,
      tipoDocumento: invoicesTable.tipoDocumento,
      stato: invoicesTable.stato,
      totale: invoicesTable.totale,
      issuedAt: invoicesTable.issuedAt,
      createdAt: invoicesTable.createdAt,
      customerName: customersTable.ragioneSociale,
    })
      .from(invoicesTable)
      .leftJoin(customersTable, eq(invoicesTable.customerId, customersTable.id))
      .where(and(gte(invoicesTable.data, fromDate), lte(invoicesTable.data, toDate)))
      .orderBy(desc(invoicesTable.data), desc(invoicesTable.id)),
    db.select({
      orderId: paymentsTable.orderId,
      amount: paymentsTable.amount,
      change: paymentsTable.change,
      method: paymentsTable.method,
      operationId: paymentsTable.operationId,
      createdAt: paymentsTable.createdAt,
    }).from(paymentsTable),
  ]);

  const report = buildInvoicesReport(
    invoices.map(inv => ({
      ...inv,
      numeroDocumento: invoiceNumber(inv),
    })),
    payments,
    fromDate,
    toDate,
  );
  res.json(GetInvoicesReportResponse.parse(report));
});

// ── Vendite per categoria (solo ordini pagati, fuso italiano) ────────────────
router.get("/sales-by-category", async (req, res) => {
  const { from, to } = req.query as { from?: string; to?: string };
  const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const conditions = [eq(ordersTable.status, "paid")];
  if (isDate(from)) {
    try { conditions.push(gte(ordersTable.createdAt, reportDayStart(from!))); }
    catch { res.status(400).json({ error: "Data non valida" }); return; }
  }
  if (isDate(to)) {
    try {
      reportDayStart(to!);
      const nextDay = new Date(`${to}T00:00:00Z`);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      conditions.push(lt(ordersTable.createdAt, reportDayStart(nextDay.toISOString().slice(0, 10))));
    } catch { res.status(400).json({ error: "Data non valida" }); return; }
  }

  const rows = await db
    .select({
      categoryId: productsTable.categoryId,
      categoryName: sql<string>`COALESCE(MAX(${categoriesTable.name}), 'Senza categoria')`,
      totalQuantity: sql<number>`SUM(${orderItemsTable.quantity})::int`,
      totalRevenue: sql<string>`SUM(${orderItemsTable.subtotal}::numeric)::text`,
    })
    .from(orderItemsTable)
    .innerJoin(ordersTable, eq(orderItemsTable.orderId, ordersTable.id))
    .leftJoin(productsTable, eq(orderItemsTable.productId, productsTable.id))
    .leftJoin(categoriesTable, eq(productsTable.categoryId, categoriesTable.id))
    .where(and(...conditions))
    .groupBy(productsTable.categoryId)
    .orderBy(sql`SUM(${orderItemsTable.subtotal}::numeric) DESC`);

  res.json(GetSalesByCategoryResponse.parse(rows.map(r => ({
    categoryId: r.categoryId ?? null,
    categoryName: r.categoryName,
    totalQuantity: r.totalQuantity,
    totalRevenue: parseFloat(r.totalRevenue ?? "0").toFixed(2),
  }))));
});

// ── Fasce orarie di punta (solo ordini pagati, ora locale Europe/Rome) ───────
router.get("/sales-by-hour", async (req, res) => {
  const { from, to } = req.query as { from?: string; to?: string };
  const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const conditions = [eq(ordersTable.status, "paid")];
  if (isDate(from)) {
    try { conditions.push(gte(ordersTable.createdAt, reportDayStart(from!))); }
    catch { res.status(400).json({ error: "Data non valida" }); return; }
  }
  if (isDate(to)) {
    try {
      reportDayStart(to!);
      const nextDay = new Date(`${to}T00:00:00Z`);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      conditions.push(lt(ordersTable.createdAt, reportDayStart(nextDay.toISOString().slice(0, 10))));
    } catch { res.status(400).json({ error: "Data non valida" }); return; }
  }

  const rows = await db
    .select({
      hour: sql<number>`EXTRACT(HOUR FROM (${ordersTable.createdAt} AT TIME ZONE 'Europe/Rome'))::int`,
      orders: sql<number>`COUNT(*)::int`,
      revenue: sql<string>`COALESCE(SUM(${ordersTable.total}::numeric), 0)::text`,
    })
    .from(ordersTable)
    .where(and(...conditions))
    .groupBy(sql`EXTRACT(HOUR FROM (${ordersTable.createdAt} AT TIME ZONE 'Europe/Rome'))::int`)
    .orderBy(sql`1`);

  const byHour = new Map(rows.map(r => [r.hour, r]));
  const result = Array.from({ length: 24 }, (_, hour) => {
    const row = byHour.get(hour);
    return {
      hour,
      orders: row?.orders ?? 0,
      revenue: parseFloat(row?.revenue ?? "0").toFixed(2),
    };
  });
  res.json(GetSalesByHourResponse.parse(result));
});

// ── Avvisi operativi leggeri per Dashboard e Cassa ───────────────────────────
router.get("/alerts", async (_req, res) => {
  const todayStr = reportDay(new Date());
  const [draftInv, openSosp, pendingRes, todayRes] = await Promise.all([
    db.select({ count: sql<number>`COUNT(*)::int` }).from(invoicesTable).where(eq(invoicesTable.stato, "bozza")),
    db.select({ count: sql<number>`COUNT(*)::int` }).from(ordersTable).where(and(eq(ordersTable.sospeso, true), eq(ordersTable.status, "open"))),
    db.select({ count: sql<number>`COUNT(*)::int` }).from(reservationsTable).where(eq(reservationsTable.status, "pending")),
    db.select({ count: sql<number>`COUNT(*)::int` }).from(reservationsTable).where(and(eq(reservationsTable.date, todayStr), ne(reservationsTable.status, "cancelled"))),
  ]);
  res.json(GetDashboardAlertsResponse.parse({
    draftInvoices: draftInv[0]?.count ?? 0,
    openSospesi: openSosp[0]?.count ?? 0,
    pendingReservations: pendingRes[0]?.count ?? 0,
    todayReservations: todayRes[0]?.count ?? 0,
  }));
});

// ── Alias per /api/fiscal/iva-report (compat: /api/dashboard/iva-report) ──
// Stessa logica del report IVA per aliquota; espone l'endpoint sotto il
// namespace dashboard per coerenza con altre statistiche di reporting.
router.get("/iva-report", async (req, res) => {
  const { from, to } = req.query as { from?: string; to?: string };
  try { res.json(await accountingVatReport(from, to)); }
  catch (error) {
    if (error instanceof Error && ["Data non valida", "Il periodo non è valido"].includes(error.message)) {
      res.status(400).json({ error: error.message }); return;
    }
    throw error;
  }
});

router.get("/tables-status", async (req, res) => {
  const tables = await db
    .select({
      id: tablesTable.id,
      number: tablesTable.number,
      name: tablesTable.name,
      seats: tablesTable.seats,
      status: tablesTable.status,
      roomId: tablesTable.roomId,
      sortOrder: tablesTable.sortOrder,
      posX: tablesTable.posX,
      posY: tablesTable.posY,
      shape: tablesTable.shape,
      elementType: tablesTable.elementType,
      rotation: tablesTable.rotation,
      sizeScale: tablesTable.sizeScale,
      roomName: roomsTable.name,
    })
    .from(tablesTable)
    .leftJoin(roomsTable, eq(tablesTable.roomId, roomsTable.id))
    .orderBy(tablesTable.sortOrder, tablesTable.number);

  const openOrders = await db.select().from(ordersTable).where(eq(ordersTable.status, "open"));
  const orderByTable = new Map(openOrders.map(o => [o.tableId, o]));

  const result = tables.map(t => {
    const activeOrder = t.elementType === "table" ? orderByTable.get(t.id) : undefined;
    return {
      id: t.id,
      number: t.number,
      name: t.name,
      seats: t.seats,
      status: t.status,
      roomId: t.roomId ?? null,
      roomName: t.roomName ?? null,
      posX: t.posX ?? 0,
      posY: t.posY ?? 0,
      shape: t.shape ?? "square",
      elementType: t.elementType ?? "table",
      rotation: t.rotation ?? 0,
      sizeScale: t.sizeScale ?? 1.0,
      activeOrderId: activeOrder?.id ?? null,
      activeOrderTotal: activeOrder?.total ?? null,
      activeOrderCreatedAt: activeOrder?.createdAt?.toISOString() ?? null,
      prePrintedAt: activeOrder?.prePrintedAt?.toISOString() ?? null,
    };
  });

  res.json(result);
});

export default router;
