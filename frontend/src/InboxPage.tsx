import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { inboxApi } from './lib/api';
import { formatDate } from './lib/format';
import { PageHeading } from './pages';
import { EmptyState, ErrorAlert, LoadingSkeleton } from './components/ui';
import { Select } from './components/Select';
import { t } from './lib/i18n';

const KINDS = [
  { value: '', label: t('All kinds') },
  { value: 'TRANSFER_POSTED', label: t('Transfers posted') },
  { value: 'SCHEDULE_OUTCOME', label: t('Scheduled transfers') },
  { value: 'BUDGET_THRESHOLD', label: t('Budget alerts') },
  { value: 'ACCOUNT_STATUS', label: t('Account status') },
  { value: 'SECURITY', label: t('Security') },
  { value: 'SUPPORT', label: t('Support replies') },
];
const DETAILS: Record<string, string> = {
  SCHEDULE_OUTCOME: '/scheduled-transfers',
  BUDGET_THRESHOLD: '/analytics',
  ACCOUNT_STATUS: '/accounts',
  SECURITY: '/settings',
  SUPPORT: '/support',
};

export function InboxPage() {
  const [cursor, setCursor] = useState('');
  const [kind, setKind] = useState('');
  const [unread, setUnread] = useState(false);
  const filtered = Boolean(kind) || unread;
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ['inbox', cursor, kind, unread],
    queryFn: () => inboxApi.list(cursor, kind, unread),
    refetchInterval: 10000,
  });
  const mutation = useMutation({
    mutationFn: async (id: string) => {
      if (id === 'all') await inboxApi.readAll();
      else await inboxApi.read(id);
    },
    onSuccess: () => cache.invalidateQueries({ queryKey: ['inbox'] }),
  });
  return (
    <>
      <PageHeading
        eyebrow={t('COMMITTED EVENTS, DELIVERED DURABLY')}
        title={t('Your inbox.')}
        description={t(
          'Internal demo notifications from the PostgreSQL outbox. No emails or SMS are sent.',
        )}
        action={
          <button
            className="button secondary"
            disabled={mutation.isPending || !query.data?.unread_count}
            onClick={() => mutation.mutate('all')}
          >
            {t('Mark all read')}
          </button>
        }
      />
      <div className="filter-grid">
        <div className="field">
          <label htmlFor="inbox-kind">{t('Kind')}</label>
          <Select
            id="inbox-kind"
            value={kind}
            options={KINDS}
            onChange={(next) => {
              setKind(next);
              setCursor(''); // a cursor from another filter would skip rows
            }}
          />
        </div>
        <label className="check-label">
          <input
            type="checkbox"
            checked={unread}
            onChange={(event) => {
              setUnread(event.target.checked);
              setCursor('');
            }}
          />{' '}
          {t('Unread only')}
        </label>
      </div>
      {mutation.error && <ErrorAlert error={mutation.error} />}
      {query.isPending ? (
        <LoadingSkeleton />
      ) : query.error ? (
        <ErrorAlert error={query.error} retry={() => void query.refetch()} />
      ) : (
        <>
          <p role="status">{t('{count} unread', { count: query.data.unread_count })}</p>
          {!query.data.items.length ? (
            filtered ? (
              <EmptyState title={t('Nothing matches')}>
                {t('Try another kind or include read items.')}
              </EmptyState>
            ) : (
              <EmptyState title={t('All quiet here')}>
                {t('Committed transfer and schedule updates appear after worker delivery.')}
              </EmptyState>
            )
          ) : (
            <div className="recipient-grid">
              {query.data.items.map((row) => (
                <article className="panel settings-panel" key={row.id}>
                  <span className="eyebrow">
                    {row.read_at ? t('READ') : t('UNREAD')} · {formatDate(row.created_at)}
                  </span>
                  <h2>{row.title}</h2>
                  <p>{row.body}</p>
                  <div className="action-row">
                    <Link
                      className="button secondary"
                      to={
                        row.kind === 'TRANSFER_POSTED'
                          ? `/transfers/${row.entity_id}`
                          : (DETAILS[row.kind] ?? '/')
                      }
                    >
                      {t('View details')}
                    </Link>
                    {!row.read_at && (
                      <button
                        className="button secondary"
                        disabled={mutation.isPending}
                        onClick={() => mutation.mutate(row.id)}
                      >
                        {t('Mark read')}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          <div className="action-row">
            <button className="button secondary" disabled={!cursor} onClick={() => setCursor('')}>
              {t('Newest notifications')}
            </button>
            <button
              className="button secondary"
              disabled={!query.data.next_cursor}
              onClick={() => setCursor(query.data.next_cursor!)}
            >
              {t('Older notifications')}
            </button>
          </div>
        </>
      )}
    </>
  );
}
