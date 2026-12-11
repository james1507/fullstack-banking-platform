import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, opsApi } from './lib/api';
import { formatDate, formatVND } from './lib/format';
import { PageHeading } from './pages';
import { ErrorAlert, LoadingSkeleton, EmptyState } from './components/ui';
import { Select } from './components/Select';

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
        eyebrow="OPERATIONS · SIMULATION"
        title="Account controls."
        description="Freeze outgoing transfers with an audited reason. Ledger entries and balances cannot be edited here."
      />
      <section className="panel settings-panel">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate(String(new FormData(event.currentTarget).get('account')));
          }}
        >
          <div className="field">
            <label htmlFor="controlled-account">Fictional account ID</label>
            <input id="controlled-account" name="account" required pattern="[0-9a-fA-F-]{36}" />
          </div>
          <div className="field">
            <label htmlFor="control-action">Action</label>
            <Select
              id="control-action"
              value={frozen}
              onChange={setFrozen}
              options={[
                { value: 'freeze', label: 'Freeze outgoing transfers' },
                { value: 'unfreeze', label: 'Unfreeze account' },
              ]}
            />
          </div>
          <div className="field">
            <label htmlFor="control-reason">Reason</label>
            <Select
              id="control-reason"
              value={reason}
              onChange={setReason}
              options={[
                { value: 'CUSTOMER_REQUEST', label: 'Customer request' },
                { value: 'RISK_REVIEW', label: 'Risk review' },
                { value: 'TEST_INCIDENT', label: 'Controlled test incident' },
              ]}
            />
          </div>
          <p className="muted">
            Incoming transfers to frozen accounts remain allowed. Closed accounts cannot be
            reopened.
          </p>
          {mutation.error && <ErrorAlert error={mutation.error} />}
          {mutation.data && (
            <p role="status" className="success-notice">
              {mutation.data.account_number}: {mutation.data.status}. Audit event recorded.
            </p>
          )}
          <button className="button primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Applying…' : 'Confirm account action'}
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
        eyebrow="READ-ONLY · AUDIT TRAIL"
        title="Actions, accounted for."
        description="Every durable event, newest first, 50 per page. UTC timestamps are displayed in your browser timezone; request IDs link actions to API logs."
        action={
          <button
            className="button secondary"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Refresh events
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
              return setFormError('Action uses letters and underscores, e.g. ACCOUNT_FROZEN.');
            if (
              target &&
              !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target)
            )
              return setFormError('Target ID must be a full UUID.');
            setFormError('');
            setCursors([]);
            setFilters({ action, target_id: target });
          }}
        >
          <div className="filter-grid">
            <div className="field">
              <label htmlFor="audit-action">Action</label>
              <input id="audit-action" name="action" placeholder="TRANSFER_POSTED" maxLength={50} />
            </div>
            <div className="field">
              <label htmlFor="audit-target">Target ID</label>
              <input id="audit-target" name="target" placeholder="Account, transfer or user UUID" />
            </div>
          </div>
          {formError && <ErrorAlert error={new Error(formError)} />}
          <div className="action-row">
            <button className="button primary">Apply filters</button>
            <button
              type="reset"
              className="button secondary"
              onClick={() => {
                setFormError('');
                setCursors([]);
                setFilters({ action: '', target_id: '' });
              }}
            >
              Clear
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
              filters.action || filters.target_id ? 'No matching events' : 'No audit events yet'
            }
          >
            Account actions and committed transfers appear here.
          </EmptyState>
        ) : (
          <div className="table-scroll">
            <table aria-label="Audit events">
              <thead>
                <tr>
                  <th>Action / date</th>
                  <th>Target</th>
                  <th>Details</th>
                  <th>Outcome</th>
                  <th>Correlation</th>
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
            Newer events
          </button>
          <button
            className="button secondary"
            // A full page may have more behind it; a short page is the end.
            disabled={(query.data?.length ?? 0) < AUDIT_PAGE}
            onClick={() => setCursors((list) => [...list, query.data!.at(-1)!.id])}
          >
            Older events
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
        <p className="muted">No rows yet.</p>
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
  const data = query.data;
  const healthy = data?.workers.some((row) => !row.stale);
  return (
    <>
      <PageHeading
        eyebrow="OPERATIONS · BACKGROUND WORK"
        title="Background jobs."
        description="Worker liveness, queue depth and failed jobs. Refreshes every 10 seconds. Failed scheduled payments are shown but never re-run from here."
      />
      {query.isPending ? (
        <LoadingSkeleton />
      ) : query.error ? (
        <ErrorAlert error={query.error} retry={() => void query.refetch()} />
      ) : (
        data && (
          <>
            <section className="panel settings-panel">
              <h2>Workers</h2>
              <p role="status" className={healthy ? 'muted' : 'budget-over'}>
                {healthy
                  ? 'At least one worker reported in the last 30 seconds.'
                  : 'No live worker: scheduled payments and notifications are not being processed.'}
              </p>
              {data.workers.length > 0 && (
                <div className="table-scroll">
                  <table aria-label="Workers">
                    <thead>
                      <tr>
                        <th>Worker</th>
                        <th>Status</th>
                        <th>Last seen</th>
                        <th className="text-right">Jobs handled</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.workers.map((row) => (
                        <tr key={row.worker_id}>
                          <td>
                            <code>{row.worker_id}</code>
                          </td>
                          <td className={row.stale ? 'budget-over' : ''}>
                            {row.stale ? 'Stale' : 'Live'}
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
              <h2>Queue depth</h2>
              <StateCounts title="Notification outbox" counts={data.outbox} />
              <StateCounts title="Scheduled occurrences" counts={data.occurrences} />
              <p className="muted">
                Oldest undelivered notification:{' '}
                {data.oldest_pending_outbox_seconds === null
                  ? 'none'
                  : `${data.oldest_pending_outbox_seconds}s`}
                .
              </p>
            </section>
            <section className="panel settings-panel">
              <h2>Dead-lettered notifications</h2>
              {requeue.error && <ErrorAlert error={requeue.error} />}
              {!data.dead_letters.length ? (
                <EmptyState title="Nothing stuck">Every notification was delivered.</EmptyState>
              ) : (
                <>
                  <div className="field">
                    <label htmlFor="requeue-reason">Requeue reason</label>
                    <Select
                      id="requeue-reason"
                      value={reason}
                      onChange={setReason}
                      options={REQUEUE_REASONS}
                    />
                  </div>
                  <div className="table-scroll">
                    <table aria-label="Dead-lettered notifications">
                      <thead>
                        <tr>
                          <th>Kind</th>
                          <th>Created</th>
                          <th>Attempts</th>
                          <th>Error</th>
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
                                Requeue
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
              <h2>Failed scheduled payments</h2>
              {!data.failed_occurrences.length ? (
                <EmptyState title="No permanent failures">Nothing needs attention.</EmptyState>
              ) : (
                <div className="table-scroll">
                  <table aria-label="Failed scheduled payments">
                    <thead>
                      <tr>
                        <th>Due</th>
                        <th>Schedule</th>
                        <th>Attempts</th>
                        <th>Error</th>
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
        eyebrow="OPERATIONS · LEDGER INTEGRITY"
        title="Ledger reconciliation."
        description="Checks every balance against its opening baseline plus posted ledger entries, and every transfer for exactly one matching debit and credit. Read-only; each run is recorded in the audit trail."
      />
      <section className="panel settings-panel">
        <button className="button primary" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? 'Reconciling…' : data ? 'Run again' : 'Run reconciliation'}
        </button>
        {run.error && <ErrorAlert error={run.error} retry={() => run.mutate()} />}
      </section>
      {data && (
        <>
          <section className="panel settings-panel">
            <h2>Result</h2>
            <p role="status" className={data.ok ? 'muted' : 'budget-over'}>
              {data.ok
                ? `Ledger balanced: ${plural(data.account_count, 'account')} and ${plural(data.transfer_count, 'transfer')} match.`
                : 'Ledger out of balance. Investigate before any further manual action.'}
            </p>
            <dl className="statement-totals">
              <div>
                <dt>Sum of balances</dt>
                <dd>{formatVND(BigInt(data.total_balance_vnd))}</dd>
              </div>
              <div>
                <dt>Sum of opening baselines</dt>
                <dd>{formatVND(BigInt(data.total_opening_vnd))}</dd>
              </div>
              <div>
                <dt>Money conserved</dt>
                <dd>{data.conserved ? 'Yes' : 'No'}</dd>
              </div>
            </dl>
            <p className="muted">Checked {formatDate(data.checked_at)}.</p>
          </section>
          {data.mismatch_count > 0 && (
            <section className="panel settings-panel">
              <h2>Balance mismatches ({data.mismatch_count})</h2>
              <div className="table-scroll">
                <table aria-label="Balance mismatches">
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th className="text-right">Balance</th>
                      <th className="text-right">Expected from ledger</th>
                      <th className="text-right">Difference</th>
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
              <h2>Unbalanced transfers</h2>
              <div className="table-scroll">
                <table aria-label="Unbalanced transfers">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th className="text-right">Ledger entries</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.unbalanced_transfers.map((row) => (
                      <tr key={row.transfer_id}>
                        <td>{row.reference}</td>
                        <td className="text-right">{row.entry_count} (expected 2)</td>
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
