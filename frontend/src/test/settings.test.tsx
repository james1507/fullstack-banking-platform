import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { SettingsPage } from '../SettingsPage';
import { settingsApi, type User } from '../lib/api';

const auth = vi.hoisted(() => ({ updateUser: vi.fn(), logout: vi.fn(), user: null as unknown }));
vi.mock('../auth', () => ({ useAuth: () => auth }));
vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  settingsApi: {
    updateProfile: vi.fn(),
    changePassword: vi.fn(),
    sessions: vi.fn(),
    revokeSession: vi.fn(),
    revokeOthers: vi.fn(),
  },
}));
const alice: User = {
  id: '10000000-0000-4000-8000-000000000001',
  email: 'alice@example.test',
  display_name: 'Alice',
  role: 'CUSTOMER',
  timezone: 'Asia/Ho_Chi_Minh',
  locale: 'en',
  muted_notification_kinds: ['BUDGET_THRESHOLD'],
};
const session = (id: string, current: boolean) => ({
  id,
  user_agent: current ? 'Laptop' : 'Phone',
  created_at: '2026-12-08T02:00:00+00:00',
  last_active_at: '2026-12-08T03:00:00+00:00',
  expires_at: '2026-12-15T02:00:00+00:00',
  current,
});
const PHONE = '00000000-0000-4000-8000-0000000000b2';
function wrap() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  auth.user = alice;
  vi.mocked(settingsApi.sessions).mockResolvedValue([
    session('00000000-0000-4000-8000-0000000000b1', true),
    session(PHONE, false),
  ]);
  vi.mocked(settingsApi.updateProfile).mockImplementation(async (payload) => ({
    ...alice,
    ...payload,
  }));
});
it('checks the confirmation locally before sending a password change', async () => {
  const user = userEvent.setup();
  wrap();
  await user.type(screen.getByLabelText('Current password'), 'DemoPass123!');
  await user.type(screen.getByLabelText('New password'), 'A-much-longer-pass');
  await user.type(screen.getByLabelText('Confirm new password'), 'something-else-here');
  await user.click(screen.getByRole('button', { name: 'Change password' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('do not match');
  expect(settingsApi.changePassword).not.toHaveBeenCalled();
  await user.clear(screen.getByLabelText('Confirm new password'));
  await user.type(screen.getByLabelText('Confirm new password'), 'A-much-longer-pass');
  await user.click(screen.getByRole('button', { name: 'Change password' }));
  await waitFor(() =>
    expect(settingsApi.changePassword).toHaveBeenCalledWith('DemoPass123!', 'A-much-longer-pass'),
  );
  expect(await screen.findByRole('status')).toHaveTextContent('Other devices were signed out');
});
it('revokes another device and signs this one out locally', async () => {
  const user = userEvent.setup();
  wrap();
  await user.click(await screen.findByRole('button', { name: 'Sign out device' }));
  await waitFor(() => expect(settingsApi.revokeSession).toHaveBeenCalledWith(PHONE));
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(auth.logout).toHaveBeenCalled();
});
it('toggles notification kinds and keeps the others muted', async () => {
  const user = userEvent.setup();
  wrap();
  expect(screen.getByRole('checkbox', { name: /Budget alerts/ })).not.toBeChecked();
  await user.click(screen.getByRole('checkbox', { name: /Transfers posted/ }));
  await waitFor(() =>
    expect(vi.mocked(settingsApi.updateProfile).mock.calls[0][0]).toEqual({
      muted_notification_kinds: ['BUDGET_THRESHOLD', 'TRANSFER_POSTED'],
    }),
  );
  expect(auth.updateUser).toHaveBeenCalled();
});
