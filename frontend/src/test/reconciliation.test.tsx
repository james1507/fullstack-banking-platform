import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ReconciliationPage } from '../OperationsPages';
import { opsApi, type Reconciliation } from '../lib/api';

vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  opsApi: { reconcile: vi.fn() },
}));
const clean: Reconciliation = {
  checked_at: '2026-12-08T02:00:00+00:00',
  ok: true,
  conserved: true,
  account_count: 4,
  transfer_count: 9,
  money_encoding: 'decimal-string-vnd',
  total_balance_vnd: '9007199254740993',
  total_opening_vnd: '9007199254740993',
  mismatch_count: 0,
  mismatches: [],
  unbalanced_transfers: [],
};
function wrap() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ReconciliationPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => vi.clearAllMocks());
it('runs only on demand and reports a balanced ledger without losing precision', async () => {
  vi.mocked(opsApi.reconcile).mockResolvedValue(clean);
  const user = userEvent.setup();
  wrap();
  expect(opsApi.reconcile).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Run reconciliation' }));
  expect(await screen.findByRole('status')).toHaveTextContent('4 accounts and 9 transfers');
  expect(screen.getAllByText('9,007,199,254,740,993 ₫')).toHaveLength(2);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});
it('lists mismatched accounts with signed differences and unbalanced transfers', async () => {
  vi.mocked(opsApi.reconcile).mockResolvedValue({
    ...clean,
    ok: false,
    mismatch_count: 1,
    mismatches: [
      {
        account_id: '00000000-0000-4000-8000-000000000001',
        account_number: '1001',
        balance_vnd: '100',
        expected_vnd: '600',
        difference_vnd: '-500',
      },
    ],
    unbalanced_transfers: [
      { transfer_id: '00000000-0000-4000-8000-0000000000f1', reference: 'TX-1', entry_count: 1 },
    ],
  });
  const user = userEvent.setup();
  wrap();
  await user.click(screen.getByRole('button', { name: 'Run reconciliation' }));
  expect(await screen.findByRole('status')).toHaveTextContent('out of balance');
  const rows = within(screen.getByRole('table', { name: 'Balance mismatches' }));
  expect(rows.getByText('-500 ₫')).toBeInTheDocument();
  expect(screen.getByText('1 (expected 2)')).toBeInTheDocument();
});
