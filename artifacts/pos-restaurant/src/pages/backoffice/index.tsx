import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  UtensilsCrossed, LayoutGrid, BarChart3, CreditCard, ArrowRight, BookOpen,
  Layers, Printer, Settings, Users, Receipt, FileText, User, Tag, Zap, Bike,
  Package, Sun, BadgePercent, SlidersHorizontal, CalendarDays, Sparkles,
  ShieldCheck, Activity, TrendingUp, TrendingDown, AlertTriangle, CheckCircle2,
} from "lucide-react";
import {
  useGetDashboardSummary,
  useGetSalesByDay,
  useGetDashboardAlerts,
  type FiscalAccountingSummary,
} from "@workspace/api-client-react";
import { ResponsiveContainer, BarChart, Bar, Tooltip, XAxis } from "recharts";
import { BackofficeShell } from "@/components/BackofficeShell";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") || "";
const API = `${BASE}/api`;

const METHOD_NAMES: Record<string, string> = {
  cash: "Contanti",
  card: "Carta / POS",
  satispay: "Satispay",
  ticket: "Buoni",
  other: "Altro",
};

function calcDelta(cur?: string, prev?: string): number | null {
  const c = parseFloat(cur ?? "");
  const p = parseFloat(prev ?? "");
  if (isNaN(c) || isNaN(p) || p === 0) return null;
  return ((c - p) / p) * 100;
}

function DeltaBadge({ pct, label }: { pct: number | null; label: string }) {
  if (pct == null) return <div className="text-[11px] text-slate-400 mt-0.5">{label}: n.d.</div>;
  const up = pct >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <div className={`flex items-center gap-1 text-[11px] font-semibold mt-0.5 ${up ? "text-slate-700" : "text-red-600"}`}>
      <Icon className="h-3 w-3" />
      <span>{up ? "+" : ""}{pct.toFixed(0)}% {label}</span>
    </div>
  );
}

type SectionCard = {
  href: string;
  icon: React.ElementType;
  label: string;
  description: string;
  featureKey?: string;
};

const DAILY_SECTIONS: SectionCard[] = [
  { href: "/backoffice/menu", icon: BookOpen, label: "Menu", description: "Categorie e prodotti" },
  { href: "/backoffice/reports", icon: BarChart3, label: "Report", description: "Turno, fatture e top" },
  { href: "/backoffice/fatture", icon: FileText, label: "Fatture", description: "FatturaPA e XML" },
  { href: "/backoffice/fiscale", icon: Receipt, label: "Fiscale", description: "Scontrini, X e Z" },
  { href: "/backoffice/payments", icon: CreditCard, label: "Pagamenti", description: "Storico incassi" },
  { href: "/backoffice/prenotazioni", icon: CalendarDays, label: "Prenotazioni", description: "Agenda tavoli" },
  { href: "/backoffice/tables", icon: LayoutGrid, label: "Tavoli", description: "Mappa e sale" },
];

const CONFIG_SECTIONS: SectionCard[] = [
  { href: "/backoffice/clienti", icon: User, label: "Clienti", description: "Anagrafica fatture" },
  { href: "/backoffice/variazioni", icon: SlidersHorizontal, label: "Variazioni", description: "Modificatori" },
  { href: "/backoffice/combo", icon: Package, label: "Combo", description: "Menu composti" },
  { href: "/backoffice/rooms", icon: Layers, label: "Sale", description: "Ambienti locale" },
  { href: "/backoffice/printers", icon: Printer, label: "Stampanti", description: "RT e comande" },
  { href: "/backoffice/aliquote-iva", icon: BadgePercent, label: "Aliquote IVA", description: "Reparti fiscali" },
  { href: "/backoffice/sconti", icon: Tag, label: "Sconti", description: "Tipi di sconto" },
  { href: "/backoffice/promozioni", icon: Zap, label: "Promozioni", description: "Offerte" },
  { href: "/backoffice/happy-hour", icon: Sun, label: "Happy Hour", description: "Fasce orarie" },
  { href: "/backoffice/fattorini", icon: Bike, label: "Fattorini", description: "Consegne", featureKey: "feat_delivery" },
  { href: "/backoffice/users", icon: Users, label: "Utenti", description: "Accessi e PIN" },
  { href: "/backoffice/settings", icon: Settings, label: "Impostazioni", description: "Configurazione" },
  { href: "/backoffice/funzioni", icon: Sparkles, label: "Funzioni", description: "Moduli attivi" },
  { href: "/backoffice/audit", icon: ShieldCheck, label: "Audit Log", description: "Storico azioni" },
];

export default function BackOfficeIndex() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: summary, dataUpdatedAt } = useGetDashboardSummary({ query: { refetchInterval: 30_000 } as any });
  const { data: sales7 = [] } = useGetSalesByDay({ days: 7 });
  const { data: alerts } = useGetDashboardAlerts({ query: { refetchInterval: 30_000 } as any });

  const { data: accounting } = useQuery<FiscalAccountingSummary>({
    queryKey: ["fiscal-accounting"],
    queryFn: async () => {
      const r = await fetch(`${API}/fiscal/accounting-summary`);
      if (!r.ok) throw new Error("Riepilogo non disponibile");
      return r.json();
    },
    refetchInterval: 30_000,
  });

  const { data: printerStatus } = useQuery<{ found: boolean; statoQ?: { ok: boolean }; stato2X?: { ok: boolean } }>({
    queryKey: ["fiscal_printer_status"],
    queryFn: () => fetch(`${API}/fiscal/printer-status`).then(r => r.json()),
    refetchInterval: 60_000,
  });

  const { data: settings = {} } = useQuery<Record<string, string>>({
    queryKey: ["settings"],
    queryFn: () => fetch(`${API}/settings`).then(r => r.json()),
    staleTime: 60_000,
  });

  const lastUpdate = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "—";

  const deltaIeri = calcDelta(summary?.todayRevenue, summary?.yesterdayRevenue);
  const deltaSettimana = calcDelta(summary?.todayRevenue, summary?.lastWeekRevenue);
  const spark = sales7.map(d => ({
    label: new Date(`${d.date}T12:00:00`).toLocaleDateString("it-IT", { weekday: "short" }),
    revenue: parseFloat(d.revenue),
  }));

  const rtConnected = Boolean(printerStatus?.found && (printerStatus.statoQ?.ok || printerStatus.stato2X?.ok));
  const deliveryEnabled = settings.feat_delivery === "true" || settings.delivery_enabled === "true";
  const visibleConfigSections = CONFIG_SECTIONS.filter(s => !s.featureKey || (s.featureKey === "feat_delivery" && deliveryEnabled));

  return (
    <BackofficeShell title="Back Office" subtitle="Panoramica e gestione locale" isRoot>
      <div className="p-4 md:p-6 w-full space-y-6">

        {/* Top status bar: live indicator + RT status + quick alerts */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-slate-700" />
              Aggiornato alle {lastUpdate}
            </span>
            <Link href="/backoffice/fiscale">
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium cursor-pointer transition-colors ${
                rtConnected
                  ? "bg-white border-slate-300 text-slate-800 hover:bg-slate-50"
                  : "bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100"
              }`}>
                {rtConnected ? <CheckCircle2 className="h-3.5 w-3.5 text-slate-700" /> : <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />}
                {rtConnected ? "Cassa RT connessa" : printerStatus?.found ? "RT non raggiungibile" : "RT non configurata"}
              </span>
            </Link>
          </div>

          {/* Operational alert pills */}
          {alerts && (
            <div className="flex flex-wrap items-center gap-2">
              {alerts.draftInvoices > 0 && (
                <Link href="/backoffice/fatture">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold cursor-pointer hover:bg-amber-100">
                    <FileText className="h-3.5 w-3.5" />
                    {alerts.draftInvoices} {alerts.draftInvoices === 1 ? "fattura in bozza" : "fatture in bozza"}
                  </span>
                </Link>
              )}
              {alerts.openSospesi > 0 && (
                <Link href="/backoffice/reports">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold cursor-pointer hover:bg-amber-100">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {alerts.openSospesi} {alerts.openSospesi === 1 ? "conto sospeso" : "conti sospesi"}
                  </span>
                </Link>
              )}
              {alerts.pendingReservations > 0 && (
                <Link href="/backoffice/prenotazioni">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900 text-white text-xs font-semibold cursor-pointer hover:bg-slate-800">
                    <CalendarDays className="h-3.5 w-3.5" />
                    {alerts.pendingReservations} {alerts.pendingReservations === 1 ? "prenotazione da confermare" : "prenotazioni da confermare"}
                  </span>
                </Link>
              )}
              {alerts.todayReservations > 0 && alerts.pendingReservations === 0 && (
                <Link href="/backoffice/prenotazioni">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-700 text-xs font-medium cursor-pointer hover:bg-slate-50">
                    <CalendarDays className="h-3.5 w-3.5" />
                    {alerts.todayReservations} {alerts.todayReservations === 1 ? "prenotazione oggi" : "prenotazioni oggi"}
                  </span>
                </Link>
              )}
            </div>
          )}
        </div>

        {/* KPI strip — clickable, neutral palette */}
        {summary && (
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <Link href="/backoffice/reports">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm hover:border-slate-400 transition-colors cursor-pointer h-full">
                <div className="text-xs font-medium text-slate-500 mb-1">Vendite documentate oggi</div>
                <div className="text-2xl font-bold text-slate-950 tabular-nums">€ {summary.todayRevenue}</div>
                <DeltaBadge pct={deltaIeri} label="vs ieri" />
                <DeltaBadge pct={deltaSettimana} label={`vs ${new Date().toLocaleDateString("it-IT", { weekday: "short" })} scorso`} />
              </div>
            </Link>

            <Link href="/backoffice/fiscale">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm hover:border-slate-400 transition-colors cursor-pointer h-full">
                <div className="text-xs font-medium text-slate-500 mb-1">Turno dall’ultima Z</div>
                <div className="text-2xl font-bold text-slate-950 tabular-nums">
                  € {accounting ? accounting.total : "—"}
                </div>
                {accounting && accounting.methods.length > 0 ? (
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1.5 text-[11px] text-slate-600">
                    {accounting.methods.slice(0, 3).map(m => (
                      <span key={m.method}>
                        {METHOD_NAMES[m.method] ?? m.method}: <strong className="text-slate-900">€ {m.amount}</strong>
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400 mt-1">RT e fatture senza duplicati</div>
                )}
              </div>
            </Link>

            <Link href="/backoffice/payments">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm hover:border-slate-400 transition-colors cursor-pointer h-full">
                <div className="text-xs font-medium text-slate-500 mb-1">Ordini chiusi oggi</div>
                <div className="text-2xl font-bold text-slate-950 tabular-nums">{summary.todayOrders}</div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Scontrino medio: <strong className="text-slate-800">€ {summary.avgOrderValue}</strong>
                </div>
                {summary.yesterdayOrders != null && (
                  <div className="text-[11px] text-slate-400">Ieri: {summary.yesterdayOrders} ordini</div>
                )}
              </div>
            </Link>

            <Link href="/">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm hover:border-slate-400 transition-colors cursor-pointer h-full">
                <div className="text-xs font-medium text-slate-500 mb-1">Sala in tempo reale</div>
                <div className="text-2xl font-bold text-slate-950 tabular-nums">
                  {summary.occupiedTables}/{summary.totalTables} <span className="text-sm font-medium text-slate-500">tavoli</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Ordini aperti: <strong className="text-slate-800">{summary.openOrders}</strong>
                </div>
                <div className="text-[11px] text-slate-600 font-medium mt-0.5">Tocca per aprire la sala →</div>
              </div>
            </Link>
          </div>
        )}

        {/* Andamento ultimi 7 giorni — palette neutra */}
        {spark.length > 0 && spark.some(s => s.revenue > 0) && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-semibold text-slate-600">Vendite ultimi 7 giorni · per chiusura Z (RT e fatture)</div>
              <Link href="/backoffice/reports">
                <span className="text-xs font-semibold text-slate-700 hover:text-slate-950 cursor-pointer">Vedi dettagli →</span>
              </Link>
            </div>
            <div className="h-24">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={spark} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} interval={0} />
                  <Tooltip
                    cursor={{ fill: "rgba(15,23,42,0.05)" }}
                    contentStyle={{ borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 12 }}
                    formatter={(v: number) => [`€ ${v.toFixed(2)}`, "Vendite"]}
                  />
                  <Bar dataKey="revenue" fill="#1e293b" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Operatività quotidiana */}
        <div>
          <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3 px-1">Operatività quotidiana</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {DAILY_SECTIONS.map((s) => (
              <Link key={s.href} href={s.href}>
                <div className="flex flex-col items-center gap-2.5 p-4 rounded-2xl border border-slate-200 bg-white hover:border-slate-400 hover:bg-slate-50/70 active:scale-[0.98] transition-all cursor-pointer shadow-sm h-full">
                  <div className="h-11 w-11 rounded-xl bg-slate-900 text-white flex items-center justify-center">
                    <s.icon className="h-5 w-5" />
                  </div>
                  <div className="text-center">
                    <div className="text-sm font-bold text-slate-900 leading-tight">{s.label}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-tight hidden sm:block">{s.description}</div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* Configurazione e sistema */}
        <div>
          <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3 px-1">Configurazione e sistema</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
            {visibleConfigSections.map((s) => (
              <Link key={s.href} href={s.href}>
                <div className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-white hover:border-slate-400 hover:bg-slate-50 active:scale-[0.98] transition-all cursor-pointer">
                  <div className="h-8 w-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                    <s.icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 truncate">{s.label}</div>
                    <div className="text-[10px] text-slate-400 truncate hidden sm:block">{s.description}</div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* Sala shortcut */}
        <Link href="/">
          <div className="flex items-center gap-3 p-4 bg-slate-900 text-white rounded-2xl shadow-md hover:bg-slate-800 active:scale-[0.99] transition-all cursor-pointer">
            <UtensilsCrossed className="h-6 w-6 shrink-0" />
            <div>
              <div className="font-bold text-sm">Vai alla Cassa</div>
              <div className="text-xs text-slate-300">Front-office e presa comande</div>
            </div>
            <ArrowRight className="h-5 w-5 ml-auto" />
          </div>
        </Link>
      </div>
    </BackofficeShell>
  );
}
