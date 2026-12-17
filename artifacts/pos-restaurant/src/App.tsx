import { lazy, Suspense, useEffect } from "react";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import LoginPage from "@/pages/login";
import NotFound from "@/pages/not-found";
import { Layout } from "@/components/Layout";
import FrontOffice from "@/pages/front-office";

const OnboardingPage = lazy(() => import("@/pages/onboarding"));
const PrenotaPage = lazy(() => import("@/pages/prenota"));
const OrdersPage = lazy(() => import("@/pages/orders"));
const BackOfficeIndex = lazy(() => import("@/pages/backoffice/index"));
const MenuPage = lazy(() => import("@/pages/backoffice/menu"));
const RoomsPage = lazy(() => import("@/pages/backoffice/rooms"));
const TablesPage = lazy(() => import("@/pages/backoffice/tables"));
const DepartmentsPage = lazy(() => import("@/pages/backoffice/departments"));
const PrintersPage = lazy(() => import("@/pages/backoffice/printers"));
const ReportsPage = lazy(() => import("@/pages/backoffice/reports"));
const PaymentsPage = lazy(() => import("@/pages/backoffice/payments"));
const SettingsPage = lazy(() => import("@/pages/backoffice/settings"));
const UsersPage = lazy(() => import("@/pages/backoffice/users"));
const ClientiPage = lazy(() => import("@/pages/backoffice/clienti"));
const FatturePage = lazy(() => import("@/pages/backoffice/fatture"));
const FiscalePage = lazy(() => import("@/pages/backoffice/fiscale"));
const ScontiPage = lazy(() => import("@/pages/backoffice/sconti"));
const PromozioniPage = lazy(() => import("@/pages/backoffice/promozioni"));
const FattoriniPage = lazy(() => import("@/pages/backoffice/fattorini"));
const ComboPage = lazy(() => import("@/pages/backoffice/combo"));
const HappyHourPage = lazy(() => import("@/pages/backoffice/happy-hour"));
const KpCommentsPage = lazy(() => import("@/pages/backoffice/kp-comments"));
const AliquoteIvaPage = lazy(() => import("@/pages/backoffice/aliquote-iva"));
const VarkazioniPage = lazy(() => import("@/pages/backoffice/variazioni"));
const PrenotazioniPage = lazy(() => import("@/pages/backoffice/prenotazioni"));
const FunzioniPage = lazy(() => import("@/pages/backoffice/funzioni"));
const AuditPage = lazy(() => import("@/pages/backoffice/audit"));

function PageFallback() {
  return (
    <div className="h-full w-full flex items-center justify-center bg-slate-50 text-sm text-slate-500">
      Caricamento…
    </div>
  );
}

const API_BASE = `${import.meta.env.BASE_URL?.replace(/\/$/, "") || ""}/api`;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchInterval: 15000,
    },
  },
});

function AppRouter() {
  const { user, isAdmin } = useAuth();
  const { data: setupStatus, isLoading: setupLoading } = useQuery<{
    completed: boolean;
    reason: "flag" | "detected" | "fresh";
  }>({
    queryKey: ["setup-status"],
    queryFn: () => fetch(`${API_BASE}/setup-status`).then(r => r.json()),
    enabled: !!user,
    staleTime: 60000,
  });
  const [location, setLocation] = useLocation();
  const onboardingDone = setupStatus?.completed === true;

  // Auto-redirect admin a /onboarding solo se l'installazione è davvero
  // "fresh" (no flag + no dati esistenti). Le installazioni esistenti senza
  // il flag vengono auto-rilevate dal backend e non rispedite al wizard.
  useEffect(() => {
    if (
      user &&
      isAdmin &&
      !setupLoading &&
      setupStatus &&
      !onboardingDone &&
      location !== "/onboarding" &&
      location !== "/prenota"
    ) {
      setLocation("/onboarding");
    }
  }, [user, isAdmin, setupLoading, setupStatus, onboardingDone, location, setLocation]);

  if (location === "/prenota") return <Suspense fallback={<PageFallback />}><PrenotaPage /></Suspense>;

  if (!user) return <LoginPage />;

  // Onboarding fuori dal Layout (full-screen)
  if (location === "/onboarding") return <Suspense fallback={<PageFallback />}><OnboardingPage /></Suspense>;

  return (
    <Layout>
      <Suspense fallback={<PageFallback />}>
        <Switch>
          <Route path="/" component={FrontOffice} />
          {isAdmin && <Route path="/orders" component={OrdersPage} />}
          {isAdmin && <Route path="/backoffice" component={BackOfficeIndex} />}
          {isAdmin && <Route path="/backoffice/menu" component={MenuPage} />}
          {isAdmin && <Route path="/backoffice/rooms" component={RoomsPage} />}
          {isAdmin && <Route path="/backoffice/tables" component={TablesPage} />}
          {isAdmin && <Route path="/backoffice/departments" component={DepartmentsPage} />}
          {isAdmin && <Route path="/backoffice/printers" component={PrintersPage} />}
          {isAdmin && <Route path="/backoffice/reports" component={ReportsPage} />}
          {isAdmin && <Route path="/backoffice/payments" component={PaymentsPage} />}
          {isAdmin && <Route path="/backoffice/settings" component={SettingsPage} />}
          {isAdmin && <Route path="/backoffice/users" component={UsersPage} />}
          {isAdmin && <Route path="/backoffice/clienti" component={ClientiPage} />}
          {isAdmin && <Route path="/backoffice/fatture" component={FatturePage} />}
          {isAdmin && <Route path="/backoffice/fiscale" component={FiscalePage} />}
          {isAdmin && <Route path="/backoffice/sconti" component={ScontiPage} />}
          {isAdmin && <Route path="/backoffice/promozioni" component={PromozioniPage} />}
          {isAdmin && <Route path="/backoffice/fattorini" component={FattoriniPage} />}
          {isAdmin && <Route path="/backoffice/combo" component={ComboPage} />}
          {isAdmin && <Route path="/backoffice/happy-hour" component={HappyHourPage} />}
          {isAdmin && <Route path="/backoffice/kp-comments" component={KpCommentsPage} />}
          {isAdmin && <Route path="/backoffice/aliquote-iva" component={AliquoteIvaPage} />}
          {isAdmin && <Route path="/backoffice/variazioni" component={VarkazioniPage} />}
          {isAdmin && <Route path="/backoffice/prenotazioni" component={PrenotazioniPage} />}
          {isAdmin && <Route path="/backoffice/audit" component={AuditPage} />}
          {isAdmin && <Route path="/backoffice/funzioni" component={FunzioniPage} />}
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </Layout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <WouterRouter base={import.meta.env.BASE_URL?.replace(/\/$/, "") || ""}>
            <AppRouter />
          </WouterRouter>
        </AuthProvider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
