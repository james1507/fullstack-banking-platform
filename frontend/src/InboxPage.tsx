import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { inboxApi } from './lib/api';
import { formatDate } from './lib/format';
import { PageHeading } from './pages';
import { EmptyState, ErrorAlert, LoadingSkeleton } from './components/ui';
import { Select } from './components/Select';

const KINDS = [
  { value: '', label: 'All kinds' },
  { value: 'TRANSFER_POSTED', label: 'Transfers posted' },
  { value: 'SCHEDULE_OUTCOME', label: 'Scheduled transfers' },
  { value: 'BUDGET_THRESHOLD', label: 'Budget alerts' },
  { value: 'ACCOUNT_STATUS', label: 'Account status' },
  { value: 'SECURITY', label: 'Security' },
  { value: 'SUPPORT', label: 'Support replies' },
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
        eyebrow="COMMITTED EVENTS, DELIVERED DURABLY"
        title="Your inbox."
        description="Internal demo notifications from the PostgreSQL outbox. No emails or SMS are sent."
        action={
          <button
            className="button secondary"
            disabled={mutation.isPending || !query.data?.unread_count}
            onClick={() => mutation.mutate('all')}
          >
            Mark all read
          </button>
        }
      />
      <div className="filter-grid">
        <div className="field">
          <label htmlFor="inbox-kind">Kind</label>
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
          Unread only
        </label>
      </div>
      {mutation.error && <ErrorAlert error={mutation.error} />}
      {query.isPending ? (
        <LoadingSkeleton />
      ) : query.error ? (
        <ErrorAlert error={query.error} retry={() => void query.refetch()} />
      ) : (
        <>
          <p role="status">{query.data.unread_count} unread</p>
          {!query.data.items.length ? (
            filtered ? (
              <EmptyState title="Nothing matches">
                Try another kind or include read items.
              </EmptyState>
            ) : (
              <EmptyState title="All quiet here">
                Committed transfer and schedule updates appear after worker delivery.
              </EmptyState>
            )
          ) : (
            <div className="recipient-grid">
              {query.data.items.map((row) => (
                <article className="panel settings-panel" key={row.id}>
                  <span className="eyebrow">
                    {row.read_at ? 'READ' : 'UNREAD'} · {formatDate(row.created_at)}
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
                      View details
                    </Link>
                    {!row.read_at && (
                      <button
                        className="button secondary"
                        disabled={mutation.isPending}
                        onClick={() => mutation.mutate(row.id)}
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          <div className="action-row">
            <button className="button secondary" disabled={!cursor} onClick={() => setCursor('')}>
              Newest notifications
            </button>
            <button
              className="button secondary"
              disabled={!query.data.next_cursor}
              onClick={() => setCursor(query.data.next_cursor!)}
            >
              Older notifications
            </button>
          </div>
        </>
      )}
    </>
  );
}
