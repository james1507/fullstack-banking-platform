import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import {
  AnalyticsPage,
  DashboardKpis,
  SpendingTrend,
  barPercent,
  previousMonth,
  trendLabel,
} from '../AnalyticsPage';
import { analyticsApi, api, scheduleApi, type MonthlyAnalytics, type Schedule } from '../lib/api';
import { formatDate, formatVND } from '../lib/format';
vi.mock('../auth', () => ({ useAuth: () => ({ user: { timezone: 'Asia/Ho_Chi_Minh' } }) }));
vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  api: { accounts: vi.fn() },
  scheduleApi: { list: vi.fn() },
  analyticsApi: {
    categories: vi.fn(),
    monthly: vi.fn(),
    trend: vi.fn(),
    tag: vi.fn(),
    createCategory: vi.fn(),
    renameCategory: vi.fn(),
    deleteCategory: vi.fn(),
    setBudget: vi.fn(),
    removeBudget: vi.fn(),
  },
}));
const FOOD = '00000000-0000-4000-8000-0000000000f0';
const TRANSFER = '00000000-0000-4000-8000-0000000000a1';
const report: MonthlyAnalytics = {
  month: '2026-11',
  timezone: 'Asia/Ho_Chi_Minh',
  account_id: null,
  money_encoding: 'decimal-string-vnd',
  spending_vnd: '18014398509481982',
  income_vnd: '0',
  internal_vnd: '100000',
  net_vnd: '-18014398509481982',
  transfer_count: 1,
  categories: [
    {
      category_id: null,
      name: 'Uncategorized',
      spending_vnd: '18014398509481982',
      income_vnd: '0',
      transfer_count: 1,
    },
  ],
  budgets: [{ category_id: FOOD, name: 'Food', limit_vnd: '200000', spent_vnd: '210000' }],
  items: [
    {
      id: TRANSFER,
      reference: 'TRF-1',
      amount_vnd: 150000,
      kind: 'SPENDING',
      category_id: null,
      memo: null,
      created_at: '2026-11-03T02:00:00+00:00',
    },
  ],
};
const schedule: Schedule = {
  id: TRANSFER,
  source_account_id: TRANSFER,
  destination_account_id: FOOD,
  amount_vnd: 1000,
  memo: null,
  timezone: 'Asia/Ho_Chi_Minh',
  starts_local: '2026-12-20T09:00',
  recurrence: 'MONTHLY',
  max_runs: 3,
  status: 'ACTIVE',
  next_run_at: null,
  runs_completed: 0,
  version: 1,
  created_at: '2026-12-01T02:00:00+00:00',
};
function wrap() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <AnalyticsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.accounts).mockResolvedValue([]);
  vi.mocked(analyticsApi.categories).mockResolvedValue([
    {
      id: FOOD,
      name: 'Food',
      created_at: report.items[0].created_at,
      updated_at: report.items[0].created_at,
    },
  ]);
  vi.mocked(analyticsApi.monthly).mockResolvedValue(report);
  vi.mocked(analyticsApi.tag).mockResolvedValue({ transfer_id: TRANSFER, category_id: FOOD });
});
it('renders exact BigInt totals and keeps own-account movement separate', async () => {
  wrap();
  const totals = await screen.findByText('Between own accounts');
  expect(totals.parentElement).toHaveTextContent(formatVND(100000));
  expect(screen.getByText('Spending', { selector: 'dt' }).parentElement).toHaveTextContent(
    formatVND(18014398509481982n),
  );
  expect(screen.getByText('Net', { selector: 'dt' }).parentElement).toHaveTextContent(
    formatVND(-18014398509481982n),
  );
  expect(analyticsApi.monthly).toHaveBeenCalledWith(expect.stringContaining('timezone=Asia'));
});
it('tags a transfer with an owned category', async () => {
  const user = userEvent.setup();
  wrap();
  const table = await screen.findByRole('table', { name: 'Transfers this month' });
  await user.click(within(table).getByRole('combobox', { name: 'Category for TRF-1' }));
  await user.click(await screen.findByRole('option', { name: /Food/ }));
  await waitFor(() => expect(analyticsApi.tag).toHaveBeenCalledWith(TRANSFER, FOOD));
});
it('shows budget usage and saves only whole positive VND limits', async () => {
  const user = userEvent.setup();
  vi.mocked(analyticsApi.setBudget).mockResolvedValue({ category_id: FOOD, limit_vnd: '300000' });
  wrap();
  expect(await screen.findByRole('progressbar', { name: 'Food budget used' })).toHaveAttribute(
    'value',
    '100',
  );
  expect(screen.getByText(/105%/)).toHaveClass('budget-over');
  await user.click(screen.getByRole('combobox', { name: 'Category' }));
  await user.click(await screen.findByRole('option', { name: /Food/ }));
  await user.type(screen.getByLabelText('Monthly limit (VND)'), '1.5');
  await user.click(screen.getByRole('button', { name: 'Save budget' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('whole VND amount');
  expect(analyticsApi.setBudget).not.toHaveBeenCalled();
  await user.clear(screen.getByLabelText('Monthly limit (VND)'));
  await user.type(screen.getByLabelText('Monthly limit (VND)'), '300000');
  await user.click(screen.getByRole('button', { name: 'Save budget' }));
  await waitFor(() => expect(analyticsApi.setBudget).toHaveBeenCalledWith(FOOD, 300000));
});
it('computes month rollover and exact BigInt trend labels', () => {
  expect(previousMonth('2026-01')).toBe('2025-12');
  expect(previousMonth('2026-10')).toBe('2026-09');
  expect(trendLabel(150n, 100n)).toBe('▲ 50% vs last month');
  expect(trendLabel(50n, 100n)).toBe('▼ 50% vs last month');
  expect(trendLabel(1005n, 1000n)).toBe('▲ 1% vs last month');
  expect(trendLabel(1004n, 1000n)).toBe('Same as last month');
  expect(trendLabel(0n, 0n)).toBe('Same as last month');
  expect(trendLabel(5n, 0n)).toBe('Nothing spent last month');
  expect(trendLabel(18014398509481982n, 9007199254740991n)).toBe('▲ 100% vs last month');
});
it('dashboard KPIs show this month, the trend and the next active schedule', async () => {
  const now = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
  })
    .format(new Date())
    .slice(0, 7);
  vi.mocked(analyticsApi.monthly).mockImplementation(async (params) =>
    params.includes(`month=${now}`) ? report : { ...report, spending_vnd: '9007199254740991' },
  );
  // The server filters by status; only active plans come back.
  vi.mocked(scheduleApi.list).mockResolvedValue([
    { ...schedule, status: 'ACTIVE', next_run_at: '2026-12-20T02:00:00+00:00' },
  ]);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <DashboardKpis timezone="Asia/Ho_Chi_Minh" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('▲ 100% vs last month')).toBeInTheDocument();
  expect(screen.getByText('Active schedules').parentElement).toHaveTextContent('01');
  expect(screen.getByText(/^Next /)).toHaveTextContent(formatDate('2026-12-20T02:00:00+00:00'));
  expect(scheduleApi.list).toHaveBeenCalledWith({ status: 'ACTIVE', limit: 100 });
});
it('dashboard caps the active schedule count at one page', async () => {
  vi.mocked(analyticsApi.monthly).mockResolvedValue(report);
  vi.mocked(scheduleApi.list).mockResolvedValue(
    Array.from({ length: 100 }, () => ({ ...schedule, status: 'ACTIVE' as const })),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <DashboardKpis timezone="Asia/Ho_Chi_Minh" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(screen.getByText('Active schedules').parentElement).toHaveTextContent('100+'),
  );
});

it('bar heights stay exact for totals beyond the safe integer range', () => {
  const huge = 2n ** 60n;
  expect(barPercent(huge / 2n, huge)).toBe(50);
  expect(barPercent(1n, huge)).toBe(0);
  expect(barPercent(0n, 0n)).toBe(0);
});
it('trend chart scales bars to the largest month and reads out each month', async () => {
  vi.mocked(analyticsApi.trend).mockResolvedValue([
    { month: '2026-11', spending_vnd: '0', income_vnd: '0' },
    { month: '2026-12', spending_vnd: '200000', income_vnd: '50000' },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SpendingTrend />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const chart = await screen.findByRole('list', { name: 'Spending and income by month' });
  const december = within(chart).getAllByRole('listitem')[1]!;
  expect(december).toHaveTextContent(
    `Dec: spent ${formatVND(200000n)}, received ${formatVND(50000n)}`,
  );
  expect(december.querySelector('.spent')).toHaveStyle({ height: '100%' });
  expect(december.querySelector('.received')).toHaveStyle({ height: '25%' });
  expect(within(chart).getAllByRole('listitem')[0]!.querySelector('.spent')).toHaveStyle({
    height: '0%',
  });
});
