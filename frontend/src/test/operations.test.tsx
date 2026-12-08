import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { QueuesPage } from '../OperationsPages';
import { opsApi, type QueueView } from '../lib/api';

vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  opsApi: { queues: vi.fn(), requeue: vi.fn() },
}));
const EVENT = '00000000-0000-4000-8000-0000000000e1';
const at = '2026-12-08T02:00:00+00:00';
const view: QueueView = {
  generated_at: at,
  outbox: { DEAD_LETTER: 1, DELIVERED: 4 },
  occurrences: { FAILED_PERMANENT: 1 },
  oldest_pending_outbox_seconds: null,
  workers: [
    { worker_id: 'worker:1', started_at: at, last_seen_at: at, jobs_handled: 9, stale: true },
  ],
  dead_letters: [
    {
      id: EVENT,
      kind: 'TRANSFER_POSTED',
      attempt_count: 5,
      last_error_code: 'RETRY_EXHAUSTED',
      created_at: at,
    },
  ],
  failed_occurrences: [
    {
      id: '00000000-0000-4000-8000-0000000000c1',
      schedule_id: '00000000-0000-4000-8000-0000000000c2',
      due_at: at,
      attempt_count: 1,
      last_error_code: 'INSUFFICIENT_FUNDS',
    },
  ],
};
function wrap() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <QueuesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(opsApi.queues).mockResolvedValue(view);
  vi.mocked(opsApi.requeue).mockResolvedValue({ id: EVENT, state: 'PENDING' });
});
it('warns when no worker is live and lists failures without a re-run action', async () => {
  wrap();
  expect(await screen.findByText(/No live worker/)).toHaveAttribute('role', 'status');
  expect(screen.getByText('Stale')).toBeInTheDocument();
  expect(screen.getByText('INSUFFICIENT_FUNDS')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Requeue' })).toHaveLength(1);
});
it('requeues a dead letter with the chosen audited reason', async () => {
  const user = userEvent.setup();
  wrap();
  await user.click(await screen.findByRole('combobox', { name: 'Requeue reason' }));
  await user.click(await screen.findByRole('option', { name: /Test incident/ }));
  await user.click(screen.getByRole('button', { name: 'Requeue' }));
  await waitFor(() => expect(opsApi.requeue).toHaveBeenCalledWith(EVENT, 'TEST_INCIDENT'));
});
