import { Fragment, lazy, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, ProtectedRoute, RoleGuard } from './auth';
// AnalyticsPage and TemplatesPage stay eager: the dashboard and receipt import from them.
import { AnalyticsPage } from './AnalyticsPage';
import { TemplatesPage } from './TemplatesPage';
import { AppShell } from './components/AppShell';
import {
  AboutPage,
  AccountsPage,
  DashboardPage,
  HistoryPage,
  LoginPage,
  NewTransferPage,
  NotFoundPage,
  ReceiptPage,
} from './pages';
import './styles.css';
import { getLocale, loadDictionary, useLocale } from './lib/i18n';

document.documentElement.lang = getLocale();
/** Changing language remounts the pages, so every string and number format follows it. */
function LocaleRoot({ children }: { children: ReactNode }) {
  return <Fragment key={useLocale()}>{children}</Fragment>;
}

// Pages below load on first visit; AppShell shows a skeleton meanwhile.
const NewAccountPage = lazy(() =>
  import('./AccountPages').then((m) => ({ default: m.NewAccountPage })),
);
const AccountDetailPage = lazy(() =>
  import('./AccountPages').then((m) => ({ default: m.AccountDetailPage })),
);
const OperationsPage = lazy(() =>
  import('./OperationsPages').then((m) => ({ default: m.OperationsPage })),
);
const AuditPage = lazy(() => import('./OperationsPages').then((m) => ({ default: m.AuditPage })));
const QueuesPage = lazy(() => import('./OperationsPages').then((m) => ({ default: m.QueuesPage })));
const ReconciliationPage = lazy(() =>
  import('./OperationsPages').then((m) => ({ default: m.ReconciliationPage })),
);
const BeneficiariesPage = lazy(() =>
  import('./BeneficiaryPages').then((m) => ({ default: m.BeneficiariesPage })),
);
const NewBeneficiaryPage = lazy(() =>
  import('./BeneficiaryPages').then((m) => ({ default: m.NewBeneficiaryPage })),
);
const AdvancedHistoryPage = lazy(() =>
  import('./ReportingPages').then((m) => ({ default: m.AdvancedHistoryPage })),
);
const StatementsPage = lazy(() =>
  import('./ReportingPages').then((m) => ({ default: m.StatementsPage })),
);
const SchedulesPage = lazy(() =>
  import('./SchedulePages').then((m) => ({ default: m.SchedulesPage })),
);
const NewSchedulePage = lazy(() =>
  import('./SchedulePages').then((m) => ({ default: m.NewSchedulePage })),
);
const ScheduleDetailPage = lazy(() =>
  import('./SchedulePages').then((m) => ({ default: m.ScheduleDetailPage })),
);
const InboxPage = lazy(() => import('./InboxPage').then((m) => ({ default: m.InboxPage })));
const SettingsPage = lazy(() =>
  import('./SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const GoalsPage = lazy(() => import('./GoalsPage').then((m) => ({ default: m.GoalsPage })));
const SupportPage = lazy(() => import('./SupportPages').then((m) => ({ default: m.SupportPage })));
const SupportQueuePage = lazy(() =>
  import('./SupportPages').then((m) => ({ default: m.SupportQueuePage })),
);
const TicketPage = lazy(() => import('./SupportPages').then((m) => ({ default: m.TicketPage })));

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 15000, refetchOnWindowFocus: false } },
});
// A returning Vietnamese reader waits for the dictionary so the first paint is not English.
void loadDictionary().finally(() =>
  createRoot(document.getElementById('root')!).render(
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <AuthProvider>
          <LocaleRoot>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route element={<ProtectedRoute />}>
                <Route element={<AppShell />}>
                  <Route index element={<DashboardPage />} />
                  <Route element={<RoleGuard roles={['CUSTOMER']} />}>
                    <Route path="accounts" element={<AccountsPage />} />
                    <Route path="accounts/new" element={<NewAccountPage />} />
                    <Route path="accounts/:id" element={<AccountDetailPage />} />
                    <Route path="beneficiaries" element={<BeneficiariesPage />} />
                    <Route path="beneficiaries/new" element={<NewBeneficiaryPage />} />
                    <Route path="statements" element={<StatementsPage />} />
                    <Route path="analytics" element={<AnalyticsPage />} />
                    <Route path="scheduled-transfers" element={<SchedulesPage />} />
                    <Route path="templates" element={<TemplatesPage />} />
                    <Route path="goals" element={<GoalsPage />} />
                    <Route path="support" element={<SupportPage />} />
                    <Route path="support/:id" element={<TicketPage />} />
                    <Route path="scheduled-transfers/new" element={<NewSchedulePage />} />
                    <Route path="scheduled-transfers/:id" element={<ScheduleDetailPage />} />
                    <Route path="notifications" element={<InboxPage />} />
                    <Route path="transfers/search" element={<AdvancedHistoryPage />} />
                    <Route path="transfers" element={<HistoryPage />} />
                    <Route path="transfers/new" element={<NewTransferPage />} />
                    <Route path="transfers/:id" element={<ReceiptPage />} />
                  </Route>
                  <Route element={<RoleGuard roles={['OPERATIONS']} />}>
                    <Route path="ops" element={<OperationsPage />} />
                    <Route path="ops/queues" element={<QueuesPage />} />
                    <Route path="ops/support" element={<SupportQueuePage />} />
                    <Route path="ops/support/:id" element={<TicketPage staff />} />
                  </Route>
                  <Route element={<RoleGuard roles={['OPERATIONS', 'AUDITOR']} />}>
                    <Route path="audit" element={<AuditPage />} />
                    <Route path="ops/reconciliation" element={<ReconciliationPage />} />
                  </Route>
                  <Route path="settings" element={<SettingsPage />} />
                  <Route path="about" element={<AboutPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Route>
            </Routes>
          </LocaleRoot>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>,
  ),
);
