import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AuditPage } from '../OperationsPages';
import { api } from '../lib/api';

vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  api: { audit: vi.fn() },
}));
const event = (n: number) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  actor_user_id: null,
  action: 'TRANSFER_POSTED',
  target_type: 'transfer',
  target_id: '00000000-0000-4000-8000-0000000000aa',
  outcome: 'SUCCEEDED',
  request_id: `req-${n}`,
  safe_metadata: n === 1 ? { reason: 'TEST_INCIDENT' } : {},
  created_at: '2026-12-11T02:00:00+00:00',
});
function wrap() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <AuditPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.audit).mockImplementation(async ({ before } = {}) =>
    before ? [event(51)] : Array.from({ length: 50 }, (_, i) => event(i + 1)),
  );
});
it('pages older and back to newer with the last id as cursor', async () => {
  const user = userEvent.setup();
  wrap();
  expect(await screen.findByText('{"reason":"TEST_INCIDENT"}')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Newer events' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Older events' }));
  await waitFor(() =>
    expect(api.audit).toHaveBeenLastCalledWith({ action: '', target_id: '', before: event(50).id }),
  );
  expect(await screen.findByText('req-51')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Older events' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Newer events' }));
  expect(await screen.findByText('req-1')).toBeVisible();
});
it('validates filters locally and restarts paging when they change', async () => {
  const user = userEvent.setup();
  wrap();
  await user.click(await screen.findByRole('button', { name: 'Older events' }));
  await user.type(screen.getByLabelText('Target ID'), 'not-a-uuid');
  await user.click(screen.getByRole('button', { name: 'Apply filters' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('full UUID');
  await user.clear(screen.getByLabelText('Target ID'));
  await user.type(screen.getByLabelText('Action'), 'account_frozen');
  await user.click(screen.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() =>
    expect(api.audit).toHaveBeenLastCalledWith({
      action: 'ACCOUNT_FROZEN',
      target_id: '',
      before: '',
    }),
  );
});
