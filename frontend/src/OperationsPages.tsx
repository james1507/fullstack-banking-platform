import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, opsApi } from './lib/api';
import { formatDate, formatVND } from './lib/format';
import { PageHeading } from './pages';
import { ErrorAlert, LoadingSkeleton, EmptyState } from './components/ui';
import { Select } from './components/Select';
import { t } from './lib/i18n';

export function OperationsPage() {
  const [reason, setReason] = useState('CUSTOMER_REQUEST');
  const [frozen, setFrozen] = useState('freeze');
  const cache = useQueryClient();
  const mutation = useMutation({
    mutationFn: (id: string) => api.freezeAccount(id, frozen === 'freeze', reason),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['audit'] }),
  });
  return (
    <>
      <PageHeading
        eyebrow={t('OPERATIONS · SIMULATION')}
        title={t('Account controls.')}
        description={t(
          'Freeze outgoing transfers with an audited reason. Ledger entries and balances cannot be edited here.',
        )}
      />
      <section className="panel settings-panel">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate(String(new FormData(event.currentTarget).get('account')));
          }}
        >
          <div className="field">
            <label htmlFor="controlled-account">{t('Fictional account ID')}</label>
            <input id="controlled-account" name="account" required pattern="[0-9a-fA-F-]{36}" />
          </div>
          <div className="field">
            <label htmlFor="control-action">{t('Action')}</label>
            <Select
              id="control-action"
              value={frozen}
              onChange={setFrozen}
              options={[
                { value: 'freeze', label: t('Freeze outgoing transfers') },
                { value: 'unfreeze', label: t('Unfreeze account') },
              ]}
            />
          </div>
          <div className="field">
            <label htmlFor="control-reason">{t('Reason')}</label>
            <Select
              id="control-reason"
              value={reason}
              onChange={setReason}
              options={[
                { value: 'CUSTOMER_REQUEST', label: t('Customer request') },
                { value: 'RISK_REVIEW', label: t('Risk review') },
                { value: 'TEST_INCIDENT', label: t('Controlled test incident') },
              ]}
            />
          </div>
          <p className="muted">
            {t(
              'Incoming transfers to frozen accounts remain allowed. Closed accounts cannot be reopened.',
            )}
          </p>
          {mutation.error && <ErrorAlert error={mutation.error} />}
          {mutation.data && (
            <p role="status" className="success-notice">
              {mutation.data.account_number}: {mutation.data.status}. Audit event recorded.
            </p>
          )}
          <button className="button primary" disabled={mutation.isPending}>
            {mutation.isPending ? t('Applying…') : t('Confirm account action')}
          </button>
        </form>
      </section>
    </>
  );
}

const AUDIT_PAGE = 50;

export function AuditPage() {
  const [filters, setFilters] = useState({ action: '', target_id: '' });
  // Cursors of the pages already passed, so "Newer" can step back.
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors.at(-1) ?? '';
  const query = useQuery({
    queryKey: ['audit', filters, before],
    queryFn: () => api.audit({ ...filters, before }),
  });
  const [formError, setFormError] = useState('');
  return (
    <>
      <PageHeading
        eyebrow={t('READ-ONLY · AUDIT TRAIL')}
        title={t('Actions, accounted for.')}
        description={t(
          'Every durable event, newest first, 50 per page. UTC timestamps are displayed in your browser timezone; request IDs link actions to API logs.',
        )}
        action={
          <button
            className="button secondary"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t('Refresh events')}
          </button>
        }
      />
      <section className="panel settings-panel">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const action = String(data.get('action')).trim().toUpperCase();
            const target = String(data.get('target')).trim();
            if (action && !/^[A-Z_]{1,50}$/.test(action))
              return setFormError(t('Action uses letters and underscores, e.g. ACCOUNT_FROZEN.'));
            if (
              target &&
              !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target)
            )
              return setFormError(t('Target ID must be a full UUID.'));
            setFormError('');
            setCursors([]);
            setFilters({ action, target_id: target });
          }}
        >
          <div className="filter-grid">
            <div className="field">
              <label htmlFor="audit-action">{t('Action')}</label>
              <input id="audit-action" name="action" placeholder="TRANSFER_POSTED" maxLength={50} />
            </div>
            <div className="field">
              <label htmlFor="audit-target">{t('Target ID')}</label>
              <input
                id="audit-target"
                name="target"
                placeholder={t('Account, transfer or user UUID')}
              />
            </div>
          </div>
          {formError && <ErrorAlert error={new Error(formError)} />}
          <div className="action-row">
            <button className="button primary">{t('Apply filters')}</button>
            <button
              type="reset"
              className="button secondary"
              onClick={() => {
                setFormError('');
                setCursors([]);
                setFilters({ action: '', target_id: '' });
              }}
            >
              {t('Clear')}
            </button>
          </div>
        </form>
      </section>
      <section className="panel transactions-panel">
        {query.isPending ? (
          <LoadingSkeleton />
        ) : query.error ? (
          <ErrorAlert error={query.error} retry={() => void query.refetch()} />
        ) : !query.data.length ? (
          <EmptyState
            title={
              filters.action || filters.target_id
                ? t('No matching events')
                : t('No audit events yet')
            }
          >
            {t('Account actions and committed transfers appear here.')}
          </EmptyState>
        ) : (
          <div className="table-scroll">
            <table aria-label={t('Audit events')}>
              <thead>
                <tr>
                  <th>{t('Action / date')}</th>
                  <th>{t('Target')}</th>
                  <th>{t('Details')}</th>
                  <th>{t('Outcome')}</th>
                  <th>{t('Correlation')}</th>
                </tr>
              </thead>
              <tbody>
                {query.data.map((event) => (
                  <tr key={event.id}>
                    <td>
                      <strong>{event.action}</strong>
                      <p className="muted">{formatDate(event.created_at)}</p>
                    </td>
                    <td>
                      {event.target_type}
                      <code className="break-id">{event.target_id}</code>
                    </td>
                    <td>
                      {Object.keys(event.safe_metadata).length ? (
                        <code className="break-id">{JSON.stringify(event.safe_metadata)}</code>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>{event.outcome}</td>
                    <td>
                      <code className="break-id">{event.request_id}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="action-row">
          <button
            className="button secondary"
            disabled={!cursors.length}
            onClick={() => setCursors((list) => list.slice(0, -1))}
          >
            {t('Newer events')}
          </button>
          <button
            className="button secondary"
            // A full page may have more behind it; a short page is the end.
            disabled={(query.data?.length ?? 0) < AUDIT_PAGE}
            onClick={() => setCursors((list) => [...list, query.data!.at(-1)!.id])}
          >
            {t('Older events')}
          </button>
        </div>
      </section>
    </>
  );
}

const REQUEUE_REASONS = [
  { value: 'DEPENDENCY_RECOVERED', label: 'Dependency recovered' },
  { value: 'TEST_INCIDENT', label: 'Test incident' },
];

function StateCounts({ title, counts }: { title: string; counts: Record<string, number> }) {
  const entries = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div>
      <h3>{title}</h3>
      {entries.length ? (
        <dl className="statement-totals">
          {entries.map(([state, count]) => (
            <div key={state}>
              <dt>{state}</dt>
              <dd>{count}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="muted">{t('No rows yet.')}</p>
      )}
    </div>
  );
}

export function QueuesPage() {
  const [reason, setReason] = useState('DEPENDENCY_RECOVERED');
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ['ops-queues'],
    queryFn: opsApi.queues,
    refetchInterval: 10000,
  });
  const requeue = useMutation({
    mutationFn: (id: string) => opsApi.requeue(id, reason),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['ops-queues'] }),
  });
  const incident = useMutation({
    mutationFn: opsApi.setIncident,
    onSuccess: () => cache.invalidateQueries({ queryKey: ['ops-queues'] }),
  });
  const data = query.data;
  const healthy = data?.workers.some((row) => !row.stale);
  const incidentUntil = data?.incident?.active_until;
  return (
    <>
      <PageHeading
        eyebrow={t('OPERATIONS · BACKGROUND WORK')}
        title={t('Background jobs.')}
        description={t(
          'Worker liveness, queue depth and failed jobs. Refreshes every 10 seconds. Failed scheduled payments are shown but never re-run from here.',
        )}
      />
      {query.isPending ? (
        <LoadingSkeleton />
      ) : query.error ? (
        <ErrorAlert error={query.error} retry={() => void query.refetch()} />
      ) : (
        data && (
          <>
            <section className="panel settings-panel">
              <h2>{t('Workers')}</h2>
              <p role="status" className={healthy ? 'muted' : 'budget-over'}>
                {healthy
                  ? t('At least one worker reported in the last 30 seconds.')
                  : t(
                      'No live worker: scheduled payments and notifications are not being processed.',
                    )}
              </p>
              {data.workers.length > 0 && (
                <div className="table-scroll">
                  <table aria-label={t('Workers')}>
                    <thead>
                      <tr>
                        <th>{t('Worker')}</th>
                        <th>{t('Status')}</th>
                        <th>{t('Last seen')}</th>
                        <th className="text-right">{t('Jobs handled')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.workers.map((row) => (
                        <tr key={row.worker_id}>
                          <td>
                            <code>{row.worker_id}</code>
                          </td>
                          <td className={row.stale ? 'budget-over' : ''}>
                            {row.stale ? t('Stale') : t('Live')}
                          </td>
                          <td className="muted whitespace-nowrap">
                            {formatDate(row.last_seen_at)}
                          </td>
                          <td className="text-right">{row.jobs_handled}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="panel settings-panel">
              <h2>{t('Queue depth')}</h2>
              <StateCounts title={t('Notification outbox')} counts={data.outbox} />
              <StateCounts title={t('Scheduled occurrences')} counts={data.occurrences} />
              <p className="muted">
                {t('Oldest undelivered notification: {age}.', {
                  age:
                    data.oldest_pending_outbox_seconds === null
                      ? t('none')
                      : `${data.oldest_pending_outbox_seconds}s`,
                })}
              </p>
            </section>
            {data.incident && (
              <section className="panel settings-panel">
                <h2>{t('Simulated incident')}</h2>
                <p className="muted">
                  {t(
                    'Development only. While it runs, every notification delivery fails and goes through the normal retries, then the dead-letter list below. Transfers, balances and the ledger are not touched.',
                  )}
                </p>
                {incident.error && <ErrorAlert error={incident.error} />}
                <p role="status" className={incidentUntil ? 'budget-over' : 'muted'}>
                  {incidentUntil
                    ? t('Notification delivery is failing on purpose until {time}.', {
                        time: formatDate(incidentUntil),
                      })
                    : t('No incident is running.')}
                </p>
                <button
                  className="button secondary"
                  disabled={incident.isPending}
                  onClick={() => incident.mutate(incidentUntil ? null : 5)}
                >
                  {incidentUntil
                    ? t('End incident')
                    : t('Fail notification delivery for 5 minutes')}
                </button>
              </section>
            )}
            <section className="panel settings-panel">
              <h2>{t('Dead-lettered notifications')}</h2>
              {requeue.error && <ErrorAlert error={requeue.error} />}
              {!data.dead_letters.length ? (
                <EmptyState title={t('Nothing stuck')}>
                  {t('Every notification was delivered.')}
                </EmptyState>
              ) : (
                <>
                  <div className="field">
                    <label htmlFor="requeue-reason">{t('Requeue reason')}</label>
                    <Select
                      id="requeue-reason"
                      value={reason}
                      onChange={setReason}
                      options={REQUEUE_REASONS.map((option) => ({
                        ...option,
                        label: t(option.label),
                      }))}
                    />
                  </div>
                  <div className="table-scroll">
                    <table aria-label={t('Dead-lettered notifications')}>
                      <thead>
                        <tr>
                          <th>{t('Kind')}</th>
                          <th>{t('Created')}</th>
                          <th>{t('Attempts')}</th>
                          <th>{t('Error')}</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {data.dead_letters.map((row) => (
                          <tr key={row.id}>
                            <td>{row.kind}</td>
                            <td className="muted whitespace-nowrap">
                              {formatDate(row.created_at)}
                            </td>
                            <td>{row.attempt_count}</td>
                            <td>
                              <code>{row.last_error_code || '—'}</code>
                            </td>
                            <td className="text-right">
                              <button
                                className="button secondary"
                                disabled={requeue.isPending}
                                onClick={() => requeue.mutate(row.id)}
                              >
                                {t('Requeue')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
            <section className="panel settings-panel">
              <h2>{t('Failed scheduled payments')}</h2>
              {!data.failed_occurrences.length ? (
                <EmptyState title={t('No permanent failures')}>
                  {t('Nothing needs attention.')}
                </EmptyState>
              ) : (
                <div className="table-scroll">
                  <table aria-label={t('Failed scheduled payments')}>
                    <thead>
                      <tr>
                        <th>{t('Due')}</th>
                        <th>{t('Schedule')}</th>
                        <th>{t('Attempts')}</th>
                        <th>{t('Error')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.failed_occurrences.map((row) => (
                        <tr key={row.id}>
                          <td className="muted whitespace-nowrap">{formatDate(row.due_at)}</td>
                          <td>
                            <code>{row.schedule_id}</code>
                          </td>
                          <td>{row.attempt_count}</td>
                          <td>
                            <code>{row.last_error_code || '—'}</code>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )
      )}
    </>
  );
}

export function ReconciliationPage() {
  // A run is audited, so it is triggered by hand rather than on page load.
  const run = useMutation({ mutationFn: opsApi.reconcile });
  const data = run.data;
  return (
    <>
      <PageHeading
        eyebrow={t('OPERATIONS · LEDGER INTEGRITY')}
        title={t('Ledger reconciliation.')}
        description={t(
          'Checks every balance against its opening baseline plus posted ledger entries, and every transfer for exactly one matching debit and credit. Read-only; each run is recorded in the audit trail.',
        )}
      />
      <section className="panel settings-panel">
        <button className="button primary" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? t('Reconciling…') : data ? t('Run again') : t('Run reconciliation')}
        </button>
        {run.error && <ErrorAlert error={run.error} retry={() => run.mutate()} />}
      </section>
      {data && (
        <>
          <section className="panel settings-panel">
            <h2>{t('Result')}</h2>
            <p role="status" className={data.ok ? 'muted' : 'budget-over'}>
              {data.ok
                ? t('Ledger balanced: {accounts} and {transfers} match.', {
                    accounts: plural(data.account_count, 'account'),
                    transfers: plural(data.transfer_count, 'transfer'),
                  })
                : t('Ledger out of balance. Investigate before any further manual action.')}
            </p>
            <dl className="statement-totals">
              <div>
                <dt>{t('Sum of balances')}</dt>
                <dd>{formatVND(BigInt(data.total_balance_vnd))}</dd>
              </div>
              <div>
                <dt>{t('Sum of opening baselines')}</dt>
                <dd>{formatVND(BigInt(data.total_opening_vnd))}</dd>
              </div>
              <div>
                <dt>{t('Money conserved')}</dt>
                <dd>{data.conserved ? t('Yes') : t('No')}</dd>
              </div>
            </dl>
            <p className="muted">{t('Checked {date}.', { date: formatDate(data.checked_at) })}</p>
          </section>
          {data.mismatch_count > 0 && (
            <section className="panel settings-panel">
              <h2>
                {t('Balance mismatches')} ({data.mismatch_count})
              </h2>
              <div className="table-scroll">
                <table aria-label={t('Balance mismatches')}>
                  <thead>
                    <tr>
                      <th>{t('Account')}</th>
                      <th className="text-right">{t('Balance')}</th>
                      <th className="text-right">{t('Expected from ledger')}</th>
                      <th className="text-right">{t('Difference')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.mismatches.map((row) => (
                      <tr key={row.account_id}>
                        <td>{row.account_number}</td>
                        <td className="text-right">{formatVND(BigInt(row.balance_vnd))}</td>
                        <td className="text-right">{formatVND(BigInt(row.expected_vnd))}</td>
                        <td className="text-right budget-over">
                          {formatVND(BigInt(row.difference_vnd))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {data.unbalanced_transfers.length > 0 && (
            <section className="panel settings-panel">
              <h2>{t('Unbalanced transfers')}</h2>
              <div className="table-scroll">
                <table aria-label={t('Unbalanced transfers')}>
                  <thead>
                    <tr>
                      <th>{t('Reference')}</th>
                      <th className="text-right">{t('Ledger entries')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.unbalanced_transfers.map((row) => (
                      <tr key={row.transfer_id}>
                        <td>{row.reference}</td>
                        <td className="text-right">
                          {t('{count} (expected 2)', { count: row.entry_count })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

const plural = (n: number, word: string) => `${n} ${t(n === 1 ? word : `${word}s`)}`;
