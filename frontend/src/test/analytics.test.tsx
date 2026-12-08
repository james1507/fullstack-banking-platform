import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AnalyticsPage } from '../AnalyticsPage';
import { analyticsApi, api, type MonthlyAnalytics } from '../lib/api';
import { formatVND } from '../lib/format';
vi.mock('../auth', () => ({ useAuth: () => ({ user: { timezone: 'Asia/Ho_Chi_Minh' } }) }));
vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  api: { accounts: vi.fn() },
  analyticsApi: {
    categories: vi.fn(),
    monthly: vi.fn(),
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
