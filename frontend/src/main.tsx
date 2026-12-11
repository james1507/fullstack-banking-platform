import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, ProtectedRoute, RoleGuard } from './auth';
import { NewAccountPage, AccountDetailPage } from './AccountPages';
import { OperationsPage, AuditPage, QueuesPage, ReconciliationPage } from './OperationsPages';
import { BeneficiariesPage, NewBeneficiaryPage } from './BeneficiaryPages';
import { AdvancedHistoryPage, StatementsPage } from './ReportingPages';
import { SchedulesPage, NewSchedulePage, ScheduleDetailPage } from './SchedulePages';
import { InboxPage } from './InboxPage';
import { AnalyticsPage } from './AnalyticsPage';
import { SettingsPage } from './SettingsPage';
import { TemplatesPage } from './TemplatesPage';
import { GoalsPage } from './GoalsPage';
import { SupportPage, SupportQueuePage, TicketPage } from './SupportPages';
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

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 15000, refetchOnWindowFocus: false } },
});
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <BrowserRouter>
      <AuthProvider>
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
      </AuthProvider>
    </BrowserRouter>
  </QueryClientProvider>,
);
