import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { GoalsPage, goalPercent } from '../GoalsPage';
import { api, goalsApi, type Account, type Goal } from '../lib/api';

vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  api: { accounts: vi.fn() },
  goalsApi: { list: vi.fn(), create: vi.fn(), remove: vi.fn() },
}));
const account = (id: string, name: string): Account => ({
  id,
  account_number: `DEMO-${id.slice(-3)}`,
  name,
  currency: 'VND',
  balance_vnd: 0,
  account_type: 'SAVINGS',
  status: 'ACTIVE',
  daily_outgoing_limit_vnd: null,
  closed_at: null,
});
const MAIN = account('00000000-0000-4000-8000-000000000001', 'Everyday');
const TRIP = account('00000000-0000-4000-8000-000000000003', 'Trip fund');
const FREE = account('00000000-0000-4000-8000-000000000004', 'Spare');
const trip: Goal = {
  id: '00000000-0000-4000-8000-0000000000c1',
  account_id: TRIP.id,
  account_name: 'Trip fund',
  account_status: 'ACTIVE',
  name: 'Japan',
  target_vnd: 400000,
  balance_vnd: 100000,
  target_date: '2027-06-30',
  reached: false,
  created_at: '2026-12-11T02:00:00+00:00',
};
function wrap() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <GoalsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.accounts).mockResolvedValue([MAIN, TRIP, FREE]);
  vi.mocked(goalsApi.list).mockResolvedValue([trip]);
});
it('computes progress without losing precision near the safe limit', () => {
  expect(goalPercent({ balance_vnd: 9007199254740991, target_vnd: 9007199254740991 })).toBe(100);
  expect(goalPercent({ balance_vnd: 1, target_vnd: 3 })).toBe(33);
  expect(goalPercent({ balance_vnd: 9007199254740991, target_vnd: 3 })).toBe(300239975158033000);
});
it('shows progress and tops up the goal account from another account', async () => {
  wrap();
  expect(await screen.findByText(/100,000 ₫ of 400,000 ₫ · 25%/)).toBeVisible();
  const link = await screen.findByRole('link', { name: 'Add money' });
  const url = new URL(link.getAttribute('href')!, 'http://x');
  expect(url.searchParams.get('recipient')).toBe(TRIP.id);
  expect(url.searchParams.get('source')).toBe(MAIN.id);
});
it('offers no top-up when the goal account is the only active one', async () => {
  vi.mocked(api.accounts).mockResolvedValue([TRIP]);
  wrap();
  expect(await screen.findByText('Open another account to move money in.')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Add money' })).not.toBeInTheDocument();
});
it('creates a goal only on accounts without one and validates the target', async () => {
  const user = userEvent.setup();
  vi.mocked(goalsApi.create).mockResolvedValue(trip);
  wrap();
  await user.click(await screen.findByRole('combobox', { name: 'Account' }));
  const options = await screen.findAllByRole('option');
  expect(options.map((o) => o.textContent)).toEqual(['Everyday · DEMO-001', 'Spare · DEMO-004']);
  await user.click(options[1]);
  await user.type(screen.getByLabelText('Name'), 'Laptop');
  await user.type(screen.getByLabelText('Target (VND)'), '12.5');
  await user.click(screen.getByRole('button', { name: 'Create goal' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('whole VND amount');
  await user.clear(screen.getByLabelText('Target (VND)'));
  await user.type(screen.getByLabelText('Target (VND)'), '25,000,000');
  await user.click(screen.getByRole('button', { name: 'Create goal' }));
  await waitFor(() =>
    expect(vi.mocked(goalsApi.create).mock.calls[0][0]).toEqual({
      account_id: FREE.id,
      name: 'Laptop',
      target_vnd: 25000000,
      target_date: null,
    }),
  );
});
