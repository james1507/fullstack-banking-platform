import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { NewSchedulePage, SchedulesPage } from '../SchedulePages';
import { InboxPage } from '../InboxPage';
import { api, scheduleApi, inboxApi, APIError } from '../lib/api';
vi.mock('../auth', () => ({ useAuth: () => ({ user: { timezone: 'Asia/Ho_Chi_Minh' } }) }));
vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  api: { accounts: vi.fn() },
  scheduleApi: { create: vi.fn(), list: vi.fn() },
  inboxApi: { list: vi.fn(), readAll: vi.fn() },
}));
function wrap(element: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{element}</MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.accounts).mockResolvedValue([
    {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Everyday',
      account_number: 'DEMO-100001',
      currency: 'VND',
      balance_vnd: 5000000,
      account_type: 'CHECKING',
      status: 'ACTIVE',
      closed_at: null,
      daily_outgoing_limit_vnd: null,
    },
  ]);
});
it('retains wall time and timezone through review; rejects unsafe money before calling API', async () => {
  const user = userEvent.setup();
  vi.mocked(scheduleApi.create).mockRejectedValue(new Error('First run must be in the future.'));
  wrap(<NewSchedulePage />);
  await screen.findByRole('combobox', { name: 'Schedule source account' });
  await user.type(screen.getByLabelText('Scheduled amount (VND)'), '9007199254740992');
  await user.type(screen.getByLabelText('First run (local time)'), '2026-12-10T09:00');
  await user.click(screen.getByRole('button', { name: 'Review schedule' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('positive whole VND');
  expect(scheduleApi.create).not.toHaveBeenCalled();
  await user.clear(screen.getByLabelText('Scheduled amount (VND)'));
  await user.type(screen.getByLabelText('Scheduled amount (VND)'), '150000');
  await user.click(screen.getByRole('button', { name: 'Review schedule' }));
  expect(await screen.findByRole('region', { name: 'Review schedule' })).toHaveTextContent(
    '2026-12-10 09:00',
  );
  expect(scheduleApi.create).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Back to edit' }));
  expect(screen.getByLabelText('Scheduled amount (VND)')).toHaveValue('150000');
  await user.click(screen.getByRole('button', { name: 'Review schedule' }));
  await user.click(screen.getByRole('button', { name: 'Confirm schedule' }));
  await waitFor(() =>
    expect(scheduleApi.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount_vnd: 150000,
        starts_local: '2026-12-10T09:00',
        timezone: 'Asia/Ho_Chi_Minh',
        max_runs: 1,
      }),
      expect.any(String),
    ),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('First run must be in the future.');
});
it('shows server unread count and marks inbox read only after API response', async () => {
  const user = userEvent.setup();
  vi.mocked(inboxApi.list).mockResolvedValue({ items: [], unread_count: 2, next_cursor: null });
  vi.mocked(inboxApi.readAll).mockResolvedValue({ updated: 2 });
  wrap(<InboxPage />);
  expect(await screen.findByText('2 unread')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Mark all read' }));
  await waitFor(() => expect(inboxApi.readAll).toHaveBeenCalledOnce());
  await waitFor(() => expect(inboxApi.list).toHaveBeenCalledTimes(2));
});

it('retries uncertain schedule creation with the same frozen intent key', async () => {
  const user = userEvent.setup();
  vi.mocked(scheduleApi.create).mockRejectedValue(
    new APIError('NETWORK_ERROR', 'Schedule status unknown.'),
  );
  wrap(<NewSchedulePage />);
  await screen.findByRole('combobox', { name: 'Schedule source account' });
  await user.type(screen.getByLabelText('Scheduled amount (VND)'), '100');
  await user.type(screen.getByLabelText('First run (local time)'), '2026-12-10T09:00');
  await user.click(screen.getByRole('button', { name: 'Review schedule' }));
  await user.click(screen.getByRole('button', { name: 'Confirm schedule' }));
  const retry = await screen.findByRole('button', { name: 'Retry original schedule' });
  expect(screen.getByRole('button', { name: 'Back to edit' })).toBeDisabled();
  await user.click(retry);
  await waitFor(() => expect(scheduleApi.create).toHaveBeenCalledTimes(2));
  expect(vi.mocked(scheduleApi.create).mock.calls[0]).toEqual(
    vi.mocked(scheduleApi.create).mock.calls[1],
  );
});
it('filters the inbox by kind and unread state from the first page', async () => {
  const user = userEvent.setup();
  vi.mocked(inboxApi.list).mockResolvedValue({ items: [], unread_count: 0, next_cursor: null });
  wrap(<InboxPage />);
  expect(await screen.findByText('All quiet here')).toBeVisible();
  await user.click(screen.getByRole('combobox', { name: 'Kind' }));
  await user.click(await screen.findByRole('option', { name: 'Budget alerts' }));
  await user.click(screen.getByRole('checkbox', { name: 'Unread only' }));
  await waitFor(() => expect(inboxApi.list).toHaveBeenLastCalledWith('', 'BUDGET_THRESHOLD', true));
  expect(await screen.findByText('Nothing matches')).toBeVisible();
});
it('links account status and security notices to the page that explains them', async () => {
  const at = '2026-12-11T02:00:00+00:00';
  const notice = (id: string, kind: string, title: string) => ({
    id,
    kind,
    title,
    body: 'Body',
    entity_id: '00000000-0000-4000-8000-0000000000a9',
    read_at: null,
    created_at: at,
  });
  vi.mocked(inboxApi.list).mockResolvedValue({
    items: [
      notice('00000000-0000-4000-8000-0000000000a1', 'ACCOUNT_STATUS', 'Account frozen'),
      notice('00000000-0000-4000-8000-0000000000a2', 'SECURITY', 'Password changed'),
    ],
    unread_count: 2,
    next_cursor: null,
  });
  wrap(<InboxPage />);
  const links = await screen.findAllByRole('link', { name: 'View details' });
  expect(links.map((link) => link.getAttribute('href'))).toEqual(['/accounts', '/settings']);
});
it('pages schedules with the last id as cursor and steps back', async () => {
  const user = userEvent.setup();
  const plan = (n: number) => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    user_id: '10000000-0000-4000-8000-000000000001',
    source_account_id: '00000000-0000-4000-8000-000000000001',
    destination_account_id: '00000000-0000-4000-8000-000000000002',
    amount_vnd: 1000,
    memo: `plan ${n}`,
    timezone: 'UTC',
    starts_local: '2026-12-20T09:00:00',
    recurrence: 'ONCE' as const,
    max_runs: 1,
    runs_completed: 0,
    status: 'ACTIVE' as const,
    next_run_at: null,
    version: 1,
    created_at: '2026-12-11T02:00:00+00:00',
    updated_at: '2026-12-11T02:00:00+00:00',
  });
  vi.mocked(scheduleApi.list).mockImplementation(async ({ before } = {}) =>
    before ? [plan(51)] : Array.from({ length: 50 }, (_, i) => plan(i + 1)),
  );
  wrap(<SchedulesPage />);
  expect(await screen.findByText('plan 1')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Older schedules' }));
  await waitFor(() => expect(scheduleApi.list).toHaveBeenLastCalledWith({ before: plan(50).id }));
  expect(await screen.findByText('plan 51')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Older schedules' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Newer schedules' }));
  expect(await screen.findByText('plan 1')).toBeVisible();
});
