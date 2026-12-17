import { useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCheck,
  CreditCard,
  Fingerprint,
  Landmark,
  LockKeyhole,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from './auth';
import { api } from './lib/api';
import { formatDate, formatVND } from './lib/format';
import {
  AccountCard,
  BalanceSummary,
  EmptyState,
  ErrorAlert,
  LoadingSkeleton,
  Pagination,
  StatusBadge,
  TransactionTable,
} from './components/ui';
import { Select } from './components/Select';
import { TransferForm } from './TransferForm';
import { DashboardKpis, SpendingTrend } from './AnalyticsPage';
import { t } from './lib/i18n';
import { LanguageToggle } from './components/LanguageToggle';
import { SaveTemplate } from './TemplatesPage';

const loginSchema = z.object({
  email: z.email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
});
export function LoginPage() {
  const { user, loading, login } = useAuth();
  const [error, setError] = useState<unknown>(null);
  const location = useLocation();
  const form = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: 'alice@example.test', password: 'DemoPass123!' },
  });
  async function submit(values: z.infer<typeof loginSchema>) {
    setError(null);
    try {
      await login(values.email, values.password);
    } catch (e) {
      setError(e);
    }
  }
  if (loading)
    return (
      <main className="session-screen">
        <LoadingSkeleton />
      </main>
    );
  const from =
    typeof location.state?.from === 'string' &&
    location.state.from.startsWith('/') &&
    !location.state.from.startsWith('//')
      ? location.state.from
      : '/';
  if (user) return <Navigate to={from} replace />;
  return (
    <main className="login-layout">
      <section className="login-story">
        <Link to="/" className="brand">
          <span className="brand-symbol">m</span> moneta.
        </Link>
        <div className="login-story-content">
          <span className="eyebrow light">{t('FICTIONAL MONEY. REAL POSSIBILITIES.')}</span>
          <h1>
            {t('Make room')}
            <br />
            {t('for better')}
            <br />
            <em>{t('banking.')}</em>
          </h1>
          <p>
            {t('A little clarity. A lot of confidence.')}
            <br />
            {t('Your everyday finances, thoughtfully connected.')}
          </p>
          <div className="login-feature">
            <ShieldCheck size={20} />
            <span>
              {t('Secure by design.')}
              <small>{t('Atomic transfers. Protected sessions. Peace of mind.')}</small>
            </span>
          </div>
        </div>
        <span className="login-story-footer">
          {t('A full-stack banking simulation · Portfolio edition')}
        </span>
        <div className="login-orbit" aria-hidden="true" />
      </section>
      <section className="login-form-side">
        <LanguageToggle />
        <span className="demo-badge">
          <span /> {t('Demo · Simulated money')}
        </span>
        <div className="login-form-wrap">
          <div className="login-lock">
            <Fingerprint size={28} />
          </div>
          <span className="eyebrow">{t('YOUR PERSONAL WORKSPACE')}</span>
          <h2>{t('Welcome back.')}</h2>
          <p className="muted">{t('Sign in. Take a look around. Make yourself at home.')}</p>
          <form onSubmit={form.handleSubmit(submit)} noValidate>
            <div className="field">
              <label htmlFor="email">{t('Email address')}</label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                {...form.register('email')}
                aria-invalid={!!form.formState.errors.email}
                aria-describedby="email-error"
              />
              {form.formState.errors.email && (
                <p className="field-error" id="email-error">
                  {t(form.formState.errors.email.message ?? '')}
                </p>
              )}
            </div>
            <div className="field">
              <label htmlFor="password">{t('Password')}</label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                {...form.register('password')}
                aria-invalid={!!form.formState.errors.password}
                aria-describedby="password-error"
              />
              {form.formState.errors.password && (
                <p className="field-error" id="password-error">
                  {t(form.formState.errors.password.message ?? '')}
                </p>
              )}
            </div>
            {error != null && <ErrorAlert error={error} />}
            <button className="button primary login-submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? t('Signing in…') : t('Sign in to your workspace')}{' '}
              <ArrowRight size={17} />
            </button>
          </form>
          <div className="demo-credentials">
            <span className="eyebrow">{t('TAKE IT FOR A TEST DRIVE')}</span>
            <p>
              {t('Demo credentials are prefilled. Switch to')}{' '}
              <button
                className="text-button"
                onClick={() =>
                  form.setValue(
                    'email',
                    form.getValues('email') === 'alice@example.test'
                      ? 'bob@example.test'
                      : 'alice@example.test',
                  )
                }
              >
                {t('{name}’s account', {
                  name: form.watch('email') === 'alice@example.test' ? 'Bob' : 'Alice',
                })}
              </button>{' '}
              {t('to see the other side.')}
            </p>
            <code>DemoPass123!</code>
            <small>{t('Development credentials only. Never use real banking details.')}</small>
          </div>
        </div>
        <div className="login-bottom">
          <LockKeyhole size={13} /> {t('No real money or personal information required.')}
        </div>
      </section>
    </main>
  );
}
export function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}
export function DashboardPage() {
  const { user } = useAuth();
  const summary = useQuery({ queryKey: ['summary'], queryFn: api.summary });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.accounts });
  if (summary.isPending || accounts.isPending) return <LoadingSkeleton />;
  if (summary.error || accounts.error)
    return (
      <ErrorAlert
        error={summary.error || accounts.error}
        retry={() => {
          void summary.refetch();
          void accounts.refetch();
        }}
      />
    );
  const s = summary.data;
  // Redirects below run before DashboardKpis mounts, so only customers query analytics.
  const items = accounts.data || [];
  if (user?.role === 'OPERATIONS') return <Navigate to="/ops" replace />;
  if (user?.role === 'AUDITOR') return <Navigate to="/audit" replace />;
  return (
    <>
      <PageHeading
        eyebrow={t('A LITTLE CLARITY FOR YOUR DAY')}
        title={t('Looking good, {name}.', { name: user?.display_name ?? '' })}
        description={t('Here’s what’s happening with your money today.')}
        action={
          <Link className="button primary" to="/transfers/new">
            <ArrowUpRight size={17} /> {t('Send money')}
          </Link>
        }
      />
      <div className="dashboard-grid">
        <div className="dashboard-main">
          <BalanceSummary balance={s.total_balance_vnd} count={s.account_count} />
          <div className="stats-row">
            <div className="stat">
              <span className="stat-icon">
                <CreditCard size={18} />
              </span>
              <div>
                <p>{t('Active accounts')}</p>
                <strong>
                  {String(items.filter((account) => account.status === 'ACTIVE').length).padStart(
                    2,
                    '0',
                  )}
                </strong>
              </div>
              <span className="stat-label">{t('All in VND')}</span>
            </div>
            <div className="stat">
              <span className="stat-icon">
                <ArrowLeftRightIcon />
              </span>
              <div>
                <p>{t('Total transfers')}</p>
                <strong>{String(s.transfer_count).padStart(2, '0')}</strong>
              </div>
              <span className="stat-label">{t('Completed')}</span>
            </div>
          </div>
          <DashboardKpis timezone={user?.timezone || 'Asia/Ho_Chi_Minh'} />
          <SpendingTrend />
          <section className="panel transactions-panel">
            <div className="section-heading">
              <div>
                <h2>{t('Recent activity')}</h2>
                <p>{t('Your latest moves, all in one place.')}</p>
              </div>
              <Link className="text-link" to="/transfers">
                {t('View all')} <ArrowRight size={14} />
              </Link>
            </div>
            <TransactionTable transfers={s.recent_transfers} accounts={items} />
          </section>
        </div>
        <aside className="dashboard-aside">
          <section>
            <div className="section-heading compact">
              <h2>{t('Your accounts')}</h2>
              <Link className="text-link" to="/accounts">
                {t('View all')} <ArrowUpRight size={14} />
              </Link>
            </div>
            {items[0] && <AccountCard account={items[0]} />}
            <Link to="/transfers/new" className="quick-transfer">
              <span className="quick-icon">
                <ArrowUpRight size={20} />
              </span>
              <div>
                <strong>{t('Make someone’s day')}</strong>
                <small>{t('Send a demo transfer')}</small>
              </div>
              <ArrowRight size={16} />
            </Link>
          </section>
          <section className="peace-card">
            <div className="peace-illustration">
              <div className="shield-ring">
                <ShieldCheck size={34} strokeWidth={1.4} />
              </div>
              <span className="check-orbit">
                <Check size={12} />
              </span>
            </div>
            <span className="eyebrow">{t('BUILT FOR PEACE OF MIND')}</span>
            <h3>
              {t('Every transfer.')}
              <br />
              {t('Accounted for.')}
            </h3>
            <p>
              {t(
                'Protected sessions, balanced ledgers and safe retries. Good engineering works quietly.',
              )}
            </p>
            <Link className="text-link" to="/about">
              {t('Under the hood')} <ArrowUpRight size={14} />
            </Link>
          </section>
          <div className="environment-note">
            <span className="live-dot" />
            <span>
              {t('Sandbox is ready')}
              <small>{t('Explore freely. It’s all simulated.')}</small>
            </span>
          </div>
        </aside>
      </div>
    </>
  );
}
function ArrowLeftRightIcon() {
  return (
    <>
      <ArrowUpRight size={18} />
    </>
  );
}
export function AccountsPage() {
  const query = useQuery({ queryKey: ['accounts'], queryFn: api.accounts });
  return (
    <>
      <PageHeading
        eyebrow={t('A HOME FOR YOUR MONEY')}
        title={t('Your accounts.')}
        description={t('Every balance. Every account. One clear picture.')}
        action={
          <Link className="button primary" to="/accounts/new">
            {t('Open demo account')} <ArrowUpRight size={17} />
          </Link>
        }
      />
      {query.isPending ? (
        <LoadingSkeleton />
      ) : query.error ? (
        <ErrorAlert error={query.error} retry={() => void query.refetch()} />
      ) : (
        <>
          <div className="accounts-grid">
            {query.data.map((a) => (
              <AccountCard key={a.id} account={a} dark />
            ))}
          </div>
          <section className="panel account-details">
            <h2>{t('Account details')}</h2>
            <p className="muted">{t('Share a demo account ID to receive a simulated transfer.')}</p>
            {query.data.map((a) => (
              <div key={a.id}>
                <Landmark size={21} />
                <span>
                  <strong>{a.account_number}</strong>
                  <code>{a.id}</code>
                </span>
                <span className="status-badge">
                  {t(a.status)} · {t(a.account_type)}
                </span>
              </div>
            ))}
          </section>
        </>
      )}
    </>
  );
}
export function NewTransferPage() {
  const query = useQuery({ queryKey: ['accounts'], queryFn: api.accounts });
  return (
    <>
      <PageHeading
        eyebrow={t('GOOD THINGS ARE MEANT TO MOVE')}
        title={t('Send a little possibility.')}
        description={t('A simple, secure transfer. From your account to theirs.')}
      />
      <div className="transfer-layout">
        <section className="panel">
          {query.isPending ? (
            <LoadingSkeleton />
          ) : query.error ? (
            <ErrorAlert error={query.error} retry={() => void query.refetch()} />
          ) : !query.data.length ? (
            <EmptyState title={t('No source accounts')} />
          ) : (
            <TransferForm accounts={query.data} />
          )}
        </section>
        <aside>
          <div className="transfer-guide">
            <span className="guide-icon">
              <ArrowDownLeft size={26} />
            </span>
            <h3>
              {t('Small steps.')}
              <br />
              {t('Safely delivered.')}
            </h3>
            <p>
              {t(
                'Every transfer in this workspace uses fictional VND. No fees, no real-world payments.',
              )}
            </p>
            <ul>
              <li>
                <CheckCheck size={17} /> {t('Review before you send')}
              </li>
              <li>
                <CheckCheck size={17} /> {t('Instant balance updates')}
              </li>
              <li>
                <CheckCheck size={17} /> {t('Safe to retry after a timeout')}
              </li>
            </ul>
          </div>
          <p className="transfer-hint">
            <LockKeyhole size={15} />{' '}
            {t(
              'Your transfer is protected against duplicate processing, even if your connection drops.',
            )}
          </p>
        </aside>
      </div>
    </>
  );
}
export function HistoryPage() {
  const [page, setPage] = useState(1);
  const [direction, setDirection] = useState('');
  const [reference, setReference] = useState('');
  const [accountId, setAccountId] = useState('');
  const params = new URLSearchParams({
    page: String(page),
    page_size: '10',
    ...(direction && { direction }),
    ...(reference && { reference }),
    ...(accountId && { account_id: accountId }),
  }).toString();
  const query = useQuery({ queryKey: ['history', params], queryFn: () => api.history(params) });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.accounts });
  return (
    <>
      <PageHeading
        eyebrow={t('EVERY MOVE TELLS A STORY')}
        title={t('Your transactions.')}
        description={t('Follow your money. Find the details. Stay in the know.')}
        action={
          <Link className="button primary" to="/transfers/new">
            <ArrowUpRight size={17} /> {t('Send money')}
          </Link>
        }
      />
      <div className="action-row history-links">
        <Link className="text-link" to="/transfers/search">
          {t('Advanced search')}
        </Link>
        <Link className="text-link" to="/statements">
          {t('Account statements')}
        </Link>
      </div>
      <section className="panel history-panel">
        <div className="history-filters">
          <div className="search-field">
            <Search size={17} />
            <input
              aria-label={t('Search reference')}
              placeholder={t('Search by reference…')}
              value={reference}
              maxLength={50}
              onChange={(e) => {
                setReference(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Select
            aria-label={t('Filter direction')}
            value={direction}
            onChange={(value) => {
              setDirection(value);
              setPage(1);
            }}
            options={[
              {
                value: '',
                label: t('All directions'),
                description: t('Incoming and outgoing transfers'),
              },
              {
                value: 'OUTGOING',
                label: t('Money out'),
                description: t('Sent from your accounts'),
              },
              {
                value: 'INCOMING',
                label: t('Money in'),
                description: t('Received by your accounts'),
              },
            ]}
          />
          <Select
            aria-label={t('Filter account')}
            value={accountId}
            onChange={(value) => {
              setAccountId(value);
              setPage(1);
            }}
            options={[
              {
                value: '',
                label: t('All accounts'),
                description: t('Activity across your accounts'),
              },
              ...(accounts.data || []).map((a) => ({
                value: a.id,
                label: a.account_number,
                description: a.name,
              })),
            ]}
          />
        </div>
        {query.isPending || accounts.isPending ? (
          <LoadingSkeleton />
        ) : query.error || accounts.error ? (
          <ErrorAlert
            error={query.error || accounts.error}
            retry={() => {
              void query.refetch();
              void accounts.refetch();
            }}
          />
        ) : (
          query.data && (
            <>
              <div className="history-count">
                {t(
                  query.data.total === 1
                    ? '{count} transaction found'
                    : '{count} transactions found',
                  {
                    count: query.data.total,
                  },
                )}
              </div>
              <TransactionTable transfers={query.data.items} accounts={accounts.data || []} />
              <Pagination page={page} totalPages={query.data.total_pages} onChange={setPage} />
            </>
          )
        )}
      </section>
    </>
  );
}
export function ReceiptPage() {
  const { id } = useParams();
  const location = useLocation();
  const query = useQuery({ queryKey: ['receipt', id], queryFn: () => api.receipt(id!) });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.accounts });
  if (query.isPending) return <LoadingSkeleton />;
  if (query.error) return <ErrorAlert error={query.error} retry={() => void query.refetch()} />;
  const transfer = query.data;
  return (
    <div className="receipt-wrap">
      <Link className="text-link" to="/transfers">
        <ArrowLeft size={16} /> {t('Back to transactions')}
      </Link>
      <article className="panel receipt">
        <div className="receipt-check">
          <Check size={32} />
        </div>
        <span className="eyebrow">
          {location.state?.fresh ? t('NICE. YOU MADE YOUR MOVE.') : t('TRANSFER RECEIPT')}
        </span>
        <h1>{t('Transfer complete.')}</h1>
        <p>{t('Your simulated money is right where it should be.')}</p>
        <h2>{formatVND(transfer.amount_vnd)}</h2>
        <StatusBadge />
        <dl>
          <div>
            <dt>{t('Reference')}</dt>
            <dd className="reference-code">{transfer.reference}</dd>
          </div>
          <div>
            <dt>{t('Date')}</dt>
            <dd>{formatDate(transfer.created_at)}</dd>
          </div>
          <div>
            <dt>{t('From account')}</dt>
            <dd>
              <code>{transfer.source_account_id}</code>
            </dd>
          </div>
          <div>
            <dt>{t('To account')}</dt>
            <dd>
              <code>{transfer.destination_account_id}</code>
            </dd>
          </div>
          <div>
            <dt>{t('Memo')}</dt>
            <dd>{transfer.memo || '—'}</dd>
          </div>
          <div>
            <dt>{t('Transfer fee')}</dt>
            <dd>{formatVND(0)}</dd>
          </div>
        </dl>
        <div className="action-row receipt-actions">
          <Link className="button primary" to="/transfers/new">
            {t('Make another transfer')} <ArrowUpRight size={16} />
          </Link>
          <button className="button secondary" onClick={() => window.print()}>
            {t('Print receipt')}
          </button>
        </div>
        {/* Only the sender can repeat this transfer. */}
        {accounts.data?.some((account) => account.id === transfer.source_account_id) && (
          <SaveTemplate transfer={transfer} />
        )}
        <Link className="text-link" to={`/support?transfer=${transfer.id}`}>
          {t('Get help with this transfer')}
        </Link>
        <Link className="text-link receipt-home" to="/">
          {t('Back to overview')}
        </Link>
        <small className="muted">{t('Demo receipt · Simulated money only')}</small>
      </article>
    </div>
  );
}
export function AboutPage() {
  return (
    <>
      <PageHeading
        eyebrow={t('FICTIONAL MONEY. REAL ENGINEERING.')}
        title={t('Thoughtfully built.')}
        description={t(
          'Moneta is a full-stack portfolio project, built to make the invisible work visible.',
        )}
      />
      <section className="panel about-panel">
        <ShieldCheck size={36} />
        <h2>{t('A safe banking simulation')}</h2>
        <p>
          {t(
            'Explore sign-in, account balances, transfers and transaction history with synthetic accounts. No real banks, payments or customer information are involved.',
          )}
        </p>
        <h3>{t('What happens when you send money?')}</h3>
        <p>
          {t(
            'FastAPI validates your request and account ownership. PostgreSQL locks both accounts in a consistent order, updates balances and writes two immutable ledger entries in one transaction. Your request key and exact result commit together, so retries cannot send twice.',
          )}
        </p>
        <h3>{t('What protects your session?')}</h3>
        <p>
          {t(
            'Short-lived access tokens stay in memory. HttpOnly refresh cookies rotate on use. Reusing a rotated token revokes its session family. Origin checks protect cookie-based actions.',
          )}
        </p>
        <h3>{t('Built with')}</h3>
        <p>
          React · TypeScript · Tailwind CSS · TanStack Query · FastAPI · SQLAlchemy · PostgreSQL 16
          · Playwright
        </p>
        <Link className="button secondary" to="/">
          {t('Back to workspace')} <ArrowRight size={16} />
        </Link>
      </section>
    </>
  );
}
export function NotFoundPage() {
  return (
    <div className="not-found">
      <span className="eyebrow">{t('404 · A LITTLE OFF THE PATH')}</span>
      <h1>{t('Nothing here. Yet.')}</h1>
      <p>{t('This page doesn’t exist. Your workspace is right this way.')}</p>
      <Link to="/" className="button primary">
        <ArrowLeft size={16} /> {t('Back to overview')}
      </Link>
    </div>
  );
}
