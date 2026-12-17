import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth';
import { CalendarClock, PieChart } from 'lucide-react';
import { analyticsApi, api, scheduleApi } from './lib/api';
import { formatDate, formatVND } from './lib/format';
import { getLocale, t } from './lib/i18n';
import { PageHeading } from './pages';
import { Select } from './components/Select';
import { EmptyState, ErrorAlert, LoadingSkeleton } from './components/ui';

function currentMonth(timezone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit' })
    .format(new Date())
    .slice(0, 7);
}

export function previousMonth(month: string) {
  const [year, value] = month.split('-').map(Number);
  return value === 1 ? `${year - 1}-12` : `${year}-${String(value - 1).padStart(2, '0')}`;
}

export function trendLabel(current: bigint, previous: bigint) {
  if (previous === 0n)
    return current === 0n ? t('Same as last month') : t('Nothing spent last month');
  // Integer percent, rounded half away from zero, without leaving BigInt.
  const scaled = ((current - previous) * 200n) / previous;
  const percent = (scaled + (scaled < 0n ? -1n : 1n)) / 2n;
  if (percent === 0n) return t('Same as last month');
  return t('{arrow} {percent}% vs last month', {
    arrow: percent > 0n ? '▲' : '▼',
    percent: String(percent < 0n ? -percent : percent),
  });
}

/** Overview KPIs built on the same classification as the Insights page. */
const ACTIVE_CAP = 100;

export function DashboardKpis({ timezone }: { timezone: string }) {
  const month = currentMonth(timezone);
  const monthly = (value: string) => ({
    queryKey: ['analytics', new URLSearchParams({ month: value, timezone }).toString()],
    queryFn: () => analyticsApi.monthly(new URLSearchParams({ month: value, timezone }).toString()),
  });
  const current = useQuery(monthly(month));
  const previous = useQuery(monthly(previousMonth(month)));
  const schedules = useQuery({
    queryKey: ['schedules', 'active'],
    queryFn: () => scheduleApi.list({ status: 'ACTIVE', limit: ACTIVE_CAP }),
  });
  const spent = current.data ? formatVND(BigInt(current.data.spending_vnd)) : '—';
  const trend =
    current.data && previous.data
      ? trendLabel(BigInt(current.data.spending_vnd), BigInt(previous.data.spending_vnd))
      : current.error || previous.error
        ? t('Trend unavailable')
        : t('Loading…');
  const active = schedules.data ?? [];
  // shortcut: "next run" is taken from the newest 100 active plans; fine until someone keeps more.
  const next = active
    .map((row) => row.next_run_at)
    .filter((value): value is string => value !== null)
    .sort()[0];
  return (
    <div className="stats-row">
      <Link className="stat" to="/analytics">
        <span className="stat-icon">
          <PieChart size={18} />
        </span>
        <div>
          <p>{t('Spent this month')}</p>
          <strong>{spent}</strong>
          <small className="stat-trend">{trend}</small>
        </div>
      </Link>
      <Link className="stat" to="/scheduled-transfers">
        <span className="stat-icon">
          <CalendarClock size={18} />
        </span>
        <div>
          <p>{t('Active schedules')}</p>
          <strong>
            {!schedules.data
              ? '—'
              : active.length >= ACTIVE_CAP
                ? `${ACTIVE_CAP}+`
                : String(active.length).padStart(2, '0')}
          </strong>
          <small className="stat-trend">
            {schedules.error
              ? t('Unavailable')
              : next
                ? t('Next {date}', { date: formatDate(next) })
                : schedules.data
                  ? t('None pending')
                  : t('Loading…')}
          </small>
        </div>
      </Link>
    </div>
  );
}

const KIND_LABEL = { SPENDING: t('Spending'), INCOME: t('Income'), INTERNAL: t('Own accounts') };

export function AnalyticsPage() {
  const { user } = useAuth();
  const timezone = user?.timezone || 'Asia/Ho_Chi_Minh';
  const [month, setMonth] = useState(() => currentMonth(timezone));
  const [account, setAccount] = useState('');
  const [budgetCategory, setBudgetCategory] = useState('');
  const [budgetError, setBudgetError] = useState<Error | null>(null);
  const cache = useQueryClient();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.accounts });
  const categories = useQuery({ queryKey: ['categories'], queryFn: analyticsApi.categories });
  const params = new URLSearchParams({ month, timezone });
  if (account) params.set('account_id', account);
  const report = useQuery({
    queryKey: ['analytics', params.toString()],
    queryFn: () => analyticsApi.monthly(params.toString()),
    enabled: /^\d{4}-\d{2}$/.test(month),
  });
  const refresh = () => {
    void cache.invalidateQueries({ queryKey: ['categories'] });
    void cache.invalidateQueries({ queryKey: ['analytics'] });
  };
  const mutation = useMutation({
    mutationFn: (
      action:
        | { kind: 'create'; name: string }
        | { kind: 'rename'; id: string; name: string }
        | { kind: 'delete'; id: string }
        | { kind: 'tag'; transfer: string; category: string | null }
        | { kind: 'budget'; id: string; limit: number | null },
    ): Promise<unknown> =>
      action.kind === 'create'
        ? analyticsApi.createCategory(action.name)
        : action.kind === 'rename'
          ? analyticsApi.renameCategory(action.id, action.name)
          : action.kind === 'delete'
            ? analyticsApi.deleteCategory(action.id)
            : action.kind === 'tag'
              ? analyticsApi.tag(action.transfer, action.category)
              : action.limit === null
                ? analyticsApi.removeBudget(action.id)
                : analyticsApi.setBudget(action.id, action.limit),
    onSuccess: refresh,
  });
  const categoryOptions = [
    { value: '', label: t('Uncategorized') },
    ...(categories.data || []).map((row) => ({ value: row.id, label: row.name })),
  ];
  const data = report.data;
  return (
    <>
      <PageHeading
        eyebrow={t('WHERE THE MONEY WENT')}
        title={t('Monthly insights.')}
        description={t(
          'Exact server-side totals for one calendar month. Moving money between your own accounts is shown separately and never counts as spending or income.',
        )}
      />
      <section className="panel settings-panel search-panel">
        <div className="filter-grid">
          <div className="field">
            <label htmlFor="analytics-month">{t('Month')}</label>
            <input
              id="analytics-month"
              type="month"
              value={month}
              required
              onChange={(event) => setMonth(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="analytics-account">{t('Perspective')}</label>
            <Select
              id="analytics-account"
              value={account}
              onChange={setAccount}
              options={[
                { value: '', label: t('All your accounts') },
                ...(accounts.data || []).map((row) => ({
                  value: row.id,
                  label: row.name,
                  description: row.account_number,
                })),
              ]}
            />
          </div>
        </div>
        <p className="muted">{t('Calendar month in {zone}.', { zone: timezone })}</p>
      </section>
      {mutation.error && <ErrorAlert error={mutation.error} />}
      {report.isPending ? (
        <LoadingSkeleton />
      ) : report.error ? (
        <ErrorAlert error={report.error} retry={() => void report.refetch()} />
      ) : (
        data && (
          <>
            <section className="panel settings-panel search-panel">
              <span className="eyebrow">
                {t('{month} · {count} committed transfers', {
                  month: data.month,
                  count: data.transfer_count,
                })}
              </span>
              <dl className="statement-totals">
                <div>
                  <dt>{t('Spending')}</dt>
                  <dd>{formatVND(BigInt(data.spending_vnd))}</dd>
                </div>
                <div>
                  <dt>{t('Income')}</dt>
                  <dd>{formatVND(BigInt(data.income_vnd))}</dd>
                </div>
                <div>
                  <dt>{t('Net')}</dt>
                  <dd>{formatVND(BigInt(data.net_vnd))}</dd>
                </div>
                <div>
                  <dt>{t('Between own accounts')}</dt>
                  <dd>{formatVND(BigInt(data.internal_vnd))}</dd>
                </div>
              </dl>
            </section>
            <section className="panel settings-panel">
              <h2>{t('Monthly budgets')}</h2>
              <p className="muted">
                {t(
                  'Spending you tag with a category, across all your accounts. You get an inbox alert at 80% and at 100%.',
                )}
              </p>
              {data.budgets.map((row) => {
                const percent = Number((BigInt(row.spent_vnd) * 100n) / BigInt(row.limit_vnd));
                return (
                  <div key={row.category_id} className="budget-row">
                    <div className="action-row">
                      <strong>{row.name}</strong>
                      <span className={percent >= 100 ? 'budget-over' : 'muted'}>
                        {t('{balance} of {target}', {
                          balance: formatVND(BigInt(row.spent_vnd)),
                          target: formatVND(BigInt(row.limit_vnd)),
                        })}{' '}
                        · {percent}%
                      </span>
                      <button
                        type="button"
                        className="text-button"
                        disabled={mutation.isPending}
                        onClick={() =>
                          mutation.mutate({ kind: 'budget', id: row.category_id, limit: null })
                        }
                      >
                        {t('Remove {name} budget', { name: row.name })}
                      </button>
                    </div>
                    <progress
                      aria-label={t('{name} budget used', { name: row.name })}
                      value={Math.min(percent, 100)}
                      max={100}
                    />
                  </div>
                );
              })}
              {categories.data?.length ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    setBudgetError(null);
                    const text = String(new FormData(event.currentTarget).get('limit')).trim();
                    const limit = Number(text);
                    if (!budgetCategory) setBudgetError(new Error(t('Choose a category.')));
                    else if (!/^[1-9][0-9]*$/.test(text) || !Number.isSafeInteger(limit))
                      setBudgetError(new Error(t('Enter a whole VND amount above zero.')));
                    else mutation.mutate({ kind: 'budget', id: budgetCategory, limit });
                  }}
                >
                  <div className="filter-grid">
                    <div className="field">
                      <label htmlFor="budget-category">{t('Category')}</label>
                      <Select
                        id="budget-category"
                        value={budgetCategory}
                        onChange={setBudgetCategory}
                        options={[
                          { value: '', label: t('Choose a category') },
                          ...categories.data.map((row) => ({ value: row.id, label: row.name })),
                        ]}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="budget-limit">{t('Monthly limit (VND)')}</label>
                      <input id="budget-limit" name="limit" inputMode="numeric" required />
                    </div>
                  </div>
                  {budgetError && <ErrorAlert error={budgetError} />}
                  <button className="button primary" disabled={mutation.isPending}>
                    {t('Save budget')}
                  </button>
                </form>
              ) : (
                <p className="muted">{t('Add a category below to set a budget.')}</p>
              )}
            </section>
            <section className="panel settings-panel">
              <h2>{t('By category')}</h2>
              {!data.categories.length ? (
                <EmptyState title={t('Nothing to break down')}>
                  {t('No spending or income in this month.')}
                </EmptyState>
              ) : (
                <div className="table-scroll">
                  <table aria-label={t('Category totals')}>
                    <thead>
                      <tr>
                        <th>{t('Category')}</th>
                        <th className="text-right">{t('Spending')}</th>
                        <th className="text-right">{t('Income')}</th>
                        <th className="text-right">{t('Transfers')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.categories.map((row) => (
                        <tr key={row.category_id || 'none'}>
                          <td>{row.category_id ? row.name : t('Uncategorized')}</td>
                          <td className="text-right">{formatVND(BigInt(row.spending_vnd))}</td>
                          <td className="text-right">{formatVND(BigInt(row.income_vnd))}</td>
                          <td className="text-right">{row.transfer_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="panel settings-panel">
              <h2>{t('Categorise transfers')}</h2>
              {!data.items.length ? (
                <EmptyState title={t('A quiet month')}>
                  {t('No committed transfers in this month.')}
                </EmptyState>
              ) : (
                <div className="table-scroll">
                  <table aria-label={t('Transfers this month')}>
                    <thead>
                      <tr>
                        <th>{t('Transfer')}</th>
                        <th>{t('Date')}</th>
                        <th>{t('Type')}</th>
                        <th className="text-right">{t('Amount')}</th>
                        <th>{t('Category')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((row) => (
                        <tr key={row.id}>
                          <td>
                            <Link to={`/transfers/${row.id}`}>{row.reference}</Link>
                            {row.memo && <small className="muted block">{row.memo}</small>}
                          </td>
                          <td className="muted whitespace-nowrap">{formatDate(row.created_at)}</td>
                          <td>{KIND_LABEL[row.kind]}</td>
                          <td className="text-right">{formatVND(row.amount_vnd)}</td>
                          <td>
                            <Select
                              aria-label={t('Category for {reference}', {
                                reference: row.reference,
                              })}
                              value={row.category_id || ''}
                              disabled={mutation.isPending}
                              onChange={(value) =>
                                mutation.mutate({
                                  kind: 'tag',
                                  transfer: row.id,
                                  category: value || null,
                                })
                              }
                              options={categoryOptions}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {data.transfer_count > data.items.length && (
                    <p className="muted">
                      {t('Showing the latest {shown} of {total}. Totals include every transfer.', {
                        shown: data.items.length,
                        total: data.transfer_count,
                      })}
                    </p>
                  )}
                </div>
              )}
            </section>
          </>
        )
      )}
      <section className="panel settings-panel">
        <h2>{t('Your categories')}</h2>
        <p className="muted">
          {t('Private to you. Deleting one returns its transfers to Uncategorized.')}
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const name = String(new FormData(form).get('name')).trim();
            if (name) mutation.mutate({ kind: 'create', name }, { onSuccess: () => form.reset() });
          }}
        >
          <div className="field">
            <label htmlFor="category-new">{t('New category')}</label>
            <input id="category-new" name="name" maxLength={50} required />
          </div>
          <button className="button primary" disabled={mutation.isPending}>
            {t('Add category')}
          </button>
        </form>
        {categories.error && (
          <ErrorAlert error={categories.error} retry={() => void categories.refetch()} />
        )}
        {(categories.data || []).map((row) => (
          <form
            key={row.id}
            className="action-row"
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get('name')).trim();
              mutation.mutate({ kind: 'rename', id: row.id, name });
            }}
          >
            <div className="field">
              <label htmlFor={`category-${row.id}`}>{t('Category name')}</label>
              <input
                id={`category-${row.id}`}
                name="name"
                defaultValue={row.name}
                maxLength={50}
                required
              />
            </div>
            <button className="button secondary" disabled={mutation.isPending}>
              {t('Rename')}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={mutation.isPending}
              onClick={() =>
                window.confirm(
                  t('Delete {name}? Its transfers become Uncategorized.', { name: row.name }),
                ) && mutation.mutate({ kind: 'delete', id: row.id })
              }
            >
              {t('Delete {name}', { name: row.name })}
            </button>
          </form>
        ))}
      </section>
    </>
  );
}

/** Bar width as a percentage of the largest value; BigInt keeps huge totals exact. */
export function barPercent(value: bigint, max: bigint) {
  return max === 0n ? 0 : Number((value * 1000n) / max) / 10;
}

const monthLabel = (month: string) =>
  new Intl.DateTimeFormat(getLocale() === 'vi' ? 'vi-VN' : 'en-GB', {
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));

export function SpendingTrend() {
  const trend = useQuery({ queryKey: ['analytics', 'trend'], queryFn: analyticsApi.trend });
  if (trend.isPending) return <LoadingSkeleton />;
  if (trend.error) return <ErrorAlert error={trend.error} retry={() => void trend.refetch()} />;
  const rows = trend.data.map((row) => ({
    ...row,
    spent: BigInt(row.spending_vnd),
    received: BigInt(row.income_vnd),
  }));
  const max = rows.reduce(
    (top, row) => [row.spent, row.received, top].reduce((a, b) => (a > b ? a : b)),
    0n,
  );
  return (
    <section className="panel trend-panel">
      <div className="section-heading">
        <div>
          <h2>{t('Last six months')}</h2>
          <p>
            {t(
              'Money out to others and in from others; moves between your own accounts are left out.',
            )}
          </p>
        </div>
        <Link className="text-link" to="/analytics">
          {t('Details')}
        </Link>
      </div>
      <ul className="trend-chart" aria-label={t('Spending and income by month')}>
        {rows.map((row) => (
          <li key={row.month}>
            <div className="trend-bars">
              <span
                className="trend-bar spent"
                style={{ height: `${barPercent(row.spent, max)}%` }}
                title={`${t('Spent')} ${formatVND(row.spent)}`}
              />
              <span
                className="trend-bar received"
                style={{ height: `${barPercent(row.received, max)}%` }}
                title={`${t('Received')} ${formatVND(row.received)}`}
              />
            </div>
            <span className="trend-month">{monthLabel(row.month)}</span>
            <span className="sr-only">
              {t('{month}: spent {spent}, received {received}', {
                month: monthLabel(row.month),
                spent: formatVND(row.spent),
                received: formatVND(row.received),
              })}
            </span>
          </li>
        ))}
      </ul>
      <p className="trend-legend muted">
        <span className="trend-key spent" /> {t('Spent')} <span className="trend-key received" />{' '}
        {t('Received')}
      </p>
    </section>
  );
}
