import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supportApi, type Ticket } from './lib/api';
import { formatDate, shortId } from './lib/format';
import { PageHeading } from './pages';
import { EmptyState, ErrorAlert, LoadingSkeleton } from './components/ui';
import { Select } from './components/Select';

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
      <table aria-label="Support requests">
        <thead>
          <tr>
            <th>Subject</th>
            <th>Status</th>
            <th>Last update</th>
          </tr>
        </thead>
        <tbody>
          {tickets.map((t) => (
            <tr key={t.id}>
              <td>
                <Link className="text-link" to={`${to}/${t.id}`}>
                  {t.subject}
                </Link>
                {t.customer_name && <small className="muted block">{t.customer_name}</small>}
              </td>
              <td>{STATUS_LABEL[t.status]}</td>
              <td className="muted whitespace-nowrap">{formatDate(t.updated_at)}</td>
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
        eyebrow="WE ARE LISTENING"
        title="Support."
        description="Ask about a transfer or your account. Operations replies here and you get an inbox notice."
      />
      <section className="panel settings-panel">
        <h2>New request</h2>
        {open.isSuccess ? (
          <p role="status">
            Request sent.{' '}
            <Link className="text-link" to={`/support/${open.data.id}`}>
              View it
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
                <label htmlFor="support-subject">Subject</label>
                <input id="support-subject" name="subject" maxLength={100} required />
              </div>
              <div className="field">
                <label htmlFor="support-category">About</label>
                <Select
                  id="support-category"
                  value={category}
                  onChange={setCategory}
                  options={CATEGORIES}
                />
              </div>
            </div>
            {linked && category === 'TRANSFER' && (
              <p className="muted">Attached transfer {shortId(linked)}.</p>
            )}
            <div className="field">
              <label htmlFor="support-body">Message</label>
              <textarea id="support-body" name="body" rows={4} maxLength={2000} required />
            </div>
            {open.error && <ErrorAlert error={open.error} />}
            <button className="button primary" disabled={open.isPending}>
              Send request
            </button>
          </form>
        )}
      </section>
      <section className="panel settings-panel">
        <h2>Your requests</h2>
        {tickets.isPending ? (
          <LoadingSkeleton />
        ) : tickets.error ? (
          <ErrorAlert error={tickets.error} retry={() => void tickets.refetch()} />
        ) : !tickets.data.length ? (
          <EmptyState title="No requests yet">Anything you send appears here.</EmptyState>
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
        eyebrow="OPERATIONS · CUSTOMER SUPPORT"
        title="Support queue."
        description="Oldest waiting first. A reply notifies the customer in their inbox."
      />
      <section className="panel settings-panel">
        <div className="field">
          <label htmlFor="queue-status">Status</label>
          <Select
            id="queue-status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'OPEN', label: 'Waiting for support' },
              { value: 'ANSWERED', label: 'Answered' },
              { value: 'CLOSED', label: 'Closed' },
              { value: '', label: 'All' },
            ]}
          />
        </div>
        {tickets.isPending ? (
          <LoadingSkeleton />
        ) : tickets.error ? (
          <ErrorAlert error={tickets.error} retry={() => void tickets.refetch()} />
        ) : !tickets.data.length ? (
          <EmptyState title="Queue is empty">Nothing waiting in this state.</EmptyState>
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
  const t = ticket.data;
  return (
    <>
      <Link className="text-link" to={back}>
        Back to {staff ? 'queue' : 'support'}
      </Link>
      <PageHeading
        eyebrow={STATUS_LABEL[t.status].toUpperCase()}
        title={t.subject}
        description={`Opened ${formatDate(t.created_at)} · ${CATEGORIES.find((c) => c.value === t.category)?.label}`}
      />
      <section className="panel settings-panel">
        {t.transfer_id && (
          <p className="muted">
            About transfer{' '}
            {staff ? (
              <code>{t.transfer_id}</code>
            ) : (
              <Link className="text-link" to={`/transfers/${t.transfer_id}`}>
                {shortId(t.transfer_id)}
              </Link>
            )}
          </p>
        )}
        <ol className="support-thread" aria-label="Messages">
          {t.messages.map((m) => (
            <li key={m.id} className={m.from_staff ? 'from-staff' : 'from-customer'}>
              <span className="eyebrow">
                {m.from_staff ? 'Support' : staff ? 'Customer' : 'You'} · {formatDate(m.created_at)}
              </span>
              <p>{m.body}</p>
            </li>
          ))}
        </ol>
        {t.status === 'CLOSED' ? (
          <p className="muted">This request is closed.</p>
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
              <label htmlFor="support-reply">Reply</label>
              <textarea id="support-reply" name="reply" rows={3} maxLength={2000} required />
            </div>
            {(reply.error || close.error) && <ErrorAlert error={reply.error || close.error} />}
            <div className="action-row">
              <button className="button primary" disabled={reply.isPending}>
                Send reply
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={close.isPending}
                onClick={() => close.mutate(undefined, { onSuccess: () => void ticket.refetch() })}
              >
                Close request
              </button>
            </div>
          </form>
        )}
      </section>
    </>
  );
}
