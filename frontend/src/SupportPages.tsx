import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supportApi, type Ticket } from './lib/api';
import { formatDate, shortId } from './lib/format';
import { PageHeading } from './pages';
import { EmptyState, ErrorAlert, LoadingSkeleton } from './components/ui';
import { Select } from './components/Select';
import { t } from './lib/i18n';

const CUSTOMER = '/support/tickets' as const;
const STAFF = '/ops/support/tickets' as const;
const CATEGORIES = [
  { value: 'TRANSFER', label: 'A transfer' },
  { value: 'ACCOUNT', label: 'My account' },
  { value: 'OTHER', label: 'Something else' },
];
const STATUS_LABEL: Record<Ticket['status'], string> = {
  OPEN: 'Waiting for support',
  ANSWERED: 'Answered',
  CLOSED: 'Closed',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function TicketList({
  tickets,
  to,
}: {
  tickets: (Ticket & { customer_name?: string })[];
  to: string;
}) {
  return (
    <div className="table-scroll">
      <table aria-label={t('Support requests')}>
        <thead>
          <tr>
            <th>{t('Subject')}</th>
            <th>{t('Status')}</th>
            <th>{t('Last update')}</th>
          </tr>
        </thead>
        <tbody>
          {tickets.map((row) => (
            <tr key={row.id}>
              <td>
                <Link className="text-link" to={`${to}/${row.id}`}>
                  {row.subject}
                </Link>
                {row.customer_name && <small className="muted block">{row.customer_name}</small>}
              </td>
              <td>{t(STATUS_LABEL[row.status])}</td>
              <td className="muted whitespace-nowrap">{formatDate(row.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SupportPage() {
  const api = supportApi(CUSTOMER);
  const cache = useQueryClient();
  const [params] = useSearchParams();
  const linked = UUID.test(params.get('transfer') ?? '') ? params.get('transfer')! : null;
  const [category, setCategory] = useState(linked ? 'TRANSFER' : 'OTHER');
  const tickets = useQuery({ queryKey: ['support', 'mine'], queryFn: () => api.list() });
  const open = useMutation({
    mutationFn: api.open,
    onSuccess: () => cache.invalidateQueries({ queryKey: ['support'] }),
  });
  return (
    <>
      <PageHeading
        eyebrow={t('WE ARE LISTENING')}
        title={t('Support.')}
        description={t(
          'Ask about a transfer or your account. Operations replies here and you get an inbox notice.',
        )}
      />
      <section className="panel settings-panel">
        <h2>{t('New request')}</h2>
        {open.isSuccess ? (
          <p role="status">
            Request sent.{' '}
            <Link className="text-link" to={`/support/${open.data.id}`}>
              {t('View it')}
            </Link>
          </p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              open.mutate({
                subject: String(data.get('subject')).trim(),
                category,
                body: String(data.get('body')).trim(),
                transfer_id: category === 'TRANSFER' ? linked : null,
              });
            }}
          >
            <div className="filter-grid">
              <div className="field">
                <label htmlFor="support-subject">{t('Subject')}</label>
                <input id="support-subject" name="subject" maxLength={100} required />
              </div>
              <div className="field">
                <label htmlFor="support-category">{t('Topic')}</label>
                <Select
                  id="support-category"
                  value={category}
                  onChange={setCategory}
                  options={CATEGORIES.map((option) => ({ ...option, label: t(option.label) }))}
                />
              </div>
            </div>
            {linked && category === 'TRANSFER' && (
              <p className="muted">Attached transfer {shortId(linked)}.</p>
            )}
            <div className="field">
              <label htmlFor="support-body">{t('Message')}</label>
              <textarea id="support-body" name="body" rows={4} maxLength={2000} required />
            </div>
            {open.error && <ErrorAlert error={open.error} />}
            <button className="button primary" disabled={open.isPending}>
              {t('Send request')}
            </button>
          </form>
        )}
      </section>
      <section className="panel settings-panel">
        <h2>{t('Your requests')}</h2>
        {tickets.isPending ? (
          <LoadingSkeleton />
        ) : tickets.error ? (
          <ErrorAlert error={tickets.error} retry={() => void tickets.refetch()} />
        ) : !tickets.data.length ? (
          <EmptyState title={t('No requests yet')}>
            {t('Anything you send appears here.')}
          </EmptyState>
        ) : (
          <TicketList tickets={tickets.data} to="/support" />
        )}
      </section>
    </>
  );
}

export function SupportQueuePage() {
  const [status, setStatus] = useState('OPEN');
  const tickets = useQuery({
    queryKey: ['support', 'queue', status],
    queryFn: () => supportApi(STAFF).list(status),
    refetchInterval: 15000,
  });
  return (
    <>
      <PageHeading
        eyebrow={t('OPERATIONS · CUSTOMER SUPPORT')}
        title={t('Support queue.')}
        description={t('Oldest waiting first. A reply notifies the customer in their inbox.')}
      />
      <section className="panel settings-panel">
        <div className="field">
          <label htmlFor="queue-status">{t('Status')}</label>
          <Select
            id="queue-status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'OPEN', label: t('Waiting for support') },
              { value: 'ANSWERED', label: t('Answered') },
              { value: 'CLOSED', label: t('Closed') },
              { value: '', label: t('All') },
            ]}
          />
        </div>
        {tickets.isPending ? (
          <LoadingSkeleton />
        ) : tickets.error ? (
          <ErrorAlert error={tickets.error} retry={() => void tickets.refetch()} />
        ) : !tickets.data.length ? (
          <EmptyState title={t('Queue is empty')}>{t('Nothing waiting in this state.')}</EmptyState>
        ) : (
          <TicketList tickets={tickets.data} to="/ops/support" />
        )}
      </section>
    </>
  );
}

export function TicketPage({ staff = false }: { staff?: boolean }) {
  const { id } = useParams();
  const api = supportApi(staff ? STAFF : CUSTOMER);
  const cache = useQueryClient();
  const key = ['support', staff ? 'staff' : 'mine', id];
  const ticket = useQuery({ queryKey: key, queryFn: () => api.get(id!) });
  const refresh = () => cache.invalidateQueries({ queryKey: ['support'] });
  const reply = useMutation({
    mutationFn: (body: string) => api.reply(id!, body),
    onSuccess: (data) => {
      cache.setQueryData(key, data);
      void refresh();
    },
  });
  const close = useMutation({ mutationFn: () => api.close(id!), onSuccess: refresh });
  const back = staff ? '/ops/support' : '/support';
  if (ticket.isPending) return <LoadingSkeleton />;
  if (ticket.error) return <ErrorAlert error={ticket.error} retry={() => void ticket.refetch()} />;
  const request = ticket.data;
  return (
    <>
      <Link className="text-link" to={back}>
        {staff ? t('Back to queue') : t('Back to support')}
      </Link>
      <PageHeading
        eyebrow={t(STATUS_LABEL[request.status]).toUpperCase()}
        title={request.subject}
        description={t('Opened {date} · {category}', {
          date: formatDate(request.created_at),
          category: t(CATEGORIES.find((c) => c.value === request.category)?.label ?? ''),
        })}
      />
      <section className="panel settings-panel">
        {request.transfer_id && (
          <p className="muted">
            {t('About transfer')}{' '}
            {staff ? (
              <code>{request.transfer_id}</code>
            ) : (
              <Link className="text-link" to={`/transfers/${request.transfer_id}`}>
                {shortId(request.transfer_id)}
              </Link>
            )}
          </p>
        )}
        <ol className="support-thread" aria-label={t('Messages')}>
          {request.messages.map((m) => (
            <li key={m.id} className={m.from_staff ? 'from-staff' : 'from-customer'}>
              <span className="eyebrow">
                {m.from_staff ? t('Support') : staff ? t('Customer') : t('You')} ·{' '}
                {formatDate(m.created_at)}
              </span>
              <p>{m.body}</p>
            </li>
          ))}
        </ol>
        {request.status === 'CLOSED' ? (
          <p className="muted">{t('This request is closed.')}</p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const body = String(new FormData(form).get('reply')).trim();
              if (body) reply.mutate(body, { onSuccess: () => form.reset() });
            }}
          >
            <div className="field">
              <label htmlFor="support-reply">{t('Reply')}</label>
              <textarea id="support-reply" name="reply" rows={3} maxLength={2000} required />
            </div>
            {(reply.error || close.error) && <ErrorAlert error={reply.error || close.error} />}
            <div className="action-row">
              <button className="button primary" disabled={reply.isPending}>
                {t('Send reply')}
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={close.isPending}
                onClick={() => close.mutate(undefined, { onSuccess: () => void ticket.refetch() })}
              >
                {t('Close request')}
              </button>
            </div>
          </form>
        )}
      </section>
    </>
  );
}
