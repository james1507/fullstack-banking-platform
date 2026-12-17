import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth';
import { settingsApi } from './lib/api';
import { formatDate } from './lib/format';
import { PageHeading } from './pages';
import { EmptyState, ErrorAlert, LoadingSkeleton } from './components/ui';
import { t } from './lib/i18n';

const KINDS = [
  ['TRANSFER_POSTED', 'Transfers posted', 'Money sent or received.'],
  ['SCHEDULE_OUTCOME', 'Scheduled transfers', 'A schedule ran or was rejected.'],
  ['BUDGET_THRESHOLD', 'Budget alerts', 'A category reached 80% or 100% of its budget.'],
] as const;

export function SettingsPage() {
  const { user, updateUser, logout } = useAuth();
  const cache = useQueryClient();
  const [notice, setNotice] = useState('');
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: settingsApi.sessions });
  const profile = useMutation({
    mutationFn: settingsApi.updateProfile,
    onSuccess: (next) => {
      updateUser(next);
      // History cursors and month boundaries depend on the profile timezone.
      void cache.invalidateQueries();
      setNotice(t('Profile saved.'));
    },
  });
  const password = useMutation({
    mutationFn: (values: { current: string; next: string }) =>
      settingsApi.changePassword(values.current, values.next),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: ['sessions'] });
      setNotice(t('Password changed. Other devices were signed out.'));
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string | null): Promise<unknown> =>
      id ? settingsApi.revokeSession(id) : settingsApi.revokeOthers(),
    onSuccess: () => void cache.invalidateQueries({ queryKey: ['sessions'] }),
  });
  const [passwordError, setPasswordError] = useState<Error | null>(null);
  if (!user) return null;
  const muted = new Set(user.muted_notification_kinds);
  return (
    <>
      <PageHeading
        eyebrow={t('YOUR ACCOUNT, YOUR RULES')}
        title={t('Settings.')}
        description={t('Profile, sign-in security and which notifications reach your inbox.')}
      />
      {notice && (
        <p role="status" className="panel settings-panel">
          {notice}
        </p>
      )}
      <section className="panel settings-panel">
        <h2>{t('Profile')}</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setNotice('');
            const data = new FormData(event.currentTarget);
            profile.mutate({
              display_name: String(data.get('display_name')).trim(),
              timezone: String(data.get('timezone')).trim(),
            });
          }}
        >
          <div className="filter-grid">
            <div className="field">
              <label htmlFor="settings-name">{t('Display name')}</label>
              <input
                id="settings-name"
                name="display_name"
                defaultValue={user.display_name}
                maxLength={100}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="settings-timezone">{t('Timezone (IANA)')}</label>
              <input
                id="settings-timezone"
                name="timezone"
                defaultValue={user.timezone}
                maxLength={64}
                required
              />
            </div>
          </div>
          <p className="muted">
            {t(
              'Email: {email}. Timezone sets month and day boundaries for history, statements and insights.',
              { email: user.email },
            )}
          </p>
          {profile.error && <ErrorAlert error={profile.error} />}
          <button className="button primary" disabled={profile.isPending}>
            {t('Save profile')}
          </button>
        </form>
      </section>

      <section className="panel settings-panel">
        <h2>{t('Password')}</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setNotice('');
            setPasswordError(null);
            const form = event.currentTarget;
            const data = new FormData(form);
            const next = String(data.get('new_password'));
            if (next !== String(data.get('confirm_password'))) {
              setPasswordError(new Error(t('New passwords do not match.')));
              return;
            }
            password.mutate(
              { current: String(data.get('current_password')), next },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <div className="filter-grid">
            <div className="field">
              <label htmlFor="settings-current">{t('Current password')}</label>
              <input
                id="settings-current"
                name="current_password"
                type="password"
                autoComplete="current-password"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="settings-new">{t('New password')}</label>
              <input
                id="settings-new"
                name="new_password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="settings-confirm">{t('Confirm new password')}</label>
              <input
                id="settings-confirm"
                name="confirm_password"
                type="password"
                autoComplete="new-password"
                required
              />
            </div>
          </div>
          <p className="muted">
            {t('At least 12 characters. Every other device will be signed out.')}
          </p>
          {(passwordError || password.error) && (
            <ErrorAlert error={passwordError || password.error} />
          )}
          <button className="button primary" disabled={password.isPending}>
            {t('Change password')}
          </button>
        </form>
      </section>

      <section className="panel settings-panel">
        <h2>{t('Signed-in devices')}</h2>
        {revoke.error && <ErrorAlert error={revoke.error} />}
        {sessions.isPending ? (
          <LoadingSkeleton />
        ) : sessions.error ? (
          <ErrorAlert error={sessions.error} retry={() => void sessions.refetch()} />
        ) : !sessions.data.length ? (
          <EmptyState title={t('No active sessions')}>{t('Sign in again to continue.')}</EmptyState>
        ) : (
          <>
            <div className="table-scroll">
              <table aria-label={t('Signed-in devices')}>
                <thead>
                  <tr>
                    <th>{t('Device')}</th>
                    <th>{t('Signed in')}</th>
                    <th>{t('Last active')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {sessions.data.map((row) => (
                    <tr key={row.id}>
                      <td>
                        {row.user_agent || t('Unknown device')}
                        {row.current && <small className="muted block">{t('This device')}</small>}
                      </td>
                      <td className="muted whitespace-nowrap">{formatDate(row.created_at)}</td>
                      <td className="muted whitespace-nowrap">{formatDate(row.last_active_at)}</td>
                      <td className="text-right">
                        {row.current ? (
                          <button className="text-button" onClick={() => void logout()}>
                            {t('Sign out')}
                          </button>
                        ) : (
                          <button
                            className="text-button"
                            disabled={revoke.isPending}
                            onClick={() => revoke.mutate(row.id)}
                          >
                            {t('Sign out device')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {sessions.data.length > 1 && (
              <button
                className="button secondary"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(null)}
              >
                {t('Sign out all other devices')}
              </button>
            )}
          </>
        )}
      </section>

      {user.role === 'CUSTOMER' && (
        <section className="panel settings-panel">
          <h2>{t('Inbox notifications')}</h2>
          <p className="muted">
            {t(
              'Turned-off kinds are skipped when delivered; the event itself is still recorded. Account status and security notices are always delivered.',
            )}
          </p>
          {KINDS.map(([kind, label, help]) => (
            <label key={kind} className="check-label">
              <input
                type="checkbox"
                checked={!muted.has(kind)}
                disabled={profile.isPending}
                onChange={(event) => {
                  const next = new Set(muted);
                  if (event.target.checked) next.delete(kind);
                  else next.add(kind);
                  setNotice('');
                  profile.mutate({ muted_notification_kinds: [...next] });
                }}
              />{' '}
              {t(label)} <small className="muted">· {t(help)}</small>
            </label>
          ))}
        </section>
      )}
    </>
  );
}
