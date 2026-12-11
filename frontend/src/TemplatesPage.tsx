import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, templatesApi, type Template, type Transfer } from './lib/api';
import { formatVND, shortId } from './lib/format';
import { PageHeading } from './pages';
import { EmptyState, ErrorAlert, LoadingSkeleton } from './components/ui';

export function templateLink(
  t: Pick<Template, 'source_account_id' | 'destination_account_id' | 'amount_vnd' | 'memo'>,
) {
  const params = new URLSearchParams({
    source: t.source_account_id,
    recipient: t.destination_account_id,
    amount: String(t.amount_vnd),
    ...(t.memo && { memo: t.memo }),
  });
  return `/transfers/new?${params}`;
}

export function TemplatesPage() {
  const cache = useQueryClient();
  const query = useQuery({ queryKey: ['templates'], queryFn: templatesApi.list });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.accounts });
  const remove = useMutation({
    mutationFn: templatesApi.remove,
    onSuccess: () => cache.invalidateQueries({ queryKey: ['templates'] }),
  });
  const label = (id: string) =>
    accounts.data?.find((account) => account.id === id)?.name ?? shortId(id);
  return (
    <>
      <PageHeading
        eyebrow="THE SAME MOVE, AGAIN"
        title="Transfer templates."
        description="Saved transfers you make often. Using one fills in a new transfer; you still review and confirm it."
      />
      {remove.error && <ErrorAlert error={remove.error} />}
      {query.isPending ? (
        <LoadingSkeleton />
      ) : query.error ? (
        <ErrorAlert error={query.error} retry={() => void query.refetch()} />
      ) : !query.data.length ? (
        <EmptyState title="No templates yet">
          Open a transfer receipt and choose “Save as template”.
        </EmptyState>
      ) : (
        <div className="recipient-grid">
          {query.data.map((t) => (
            <article className="panel settings-panel" key={t.id}>
              <span className="eyebrow">From {label(t.source_account_id)}</span>
              <h2>{t.name}</h2>
              <p>
                {formatVND(t.amount_vnd)} to <code>{shortId(t.destination_account_id)}</code>
                {t.memo && <small className="muted block">{t.memo}</small>}
              </p>
              <div className="action-row">
                <Link className="button primary" to={templateLink(t)}>
                  Use template
                </Link>
                <button
                  className="button secondary"
                  disabled={remove.isPending}
                  aria-label={`Delete ${t.name}`}
                  onClick={() => remove.mutate(t.id)}
                >
                  Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}

export function SaveTemplate({ transfer }: { transfer: Transfer }) {
  const cache = useQueryClient();
  const [name, setName] = useState('');
  const save = useMutation({
    mutationFn: () =>
      templatesApi.create({
        name: name.trim(),
        source_account_id: transfer.source_account_id,
        destination_account_id: transfer.destination_account_id,
        amount_vnd: transfer.amount_vnd,
        memo: transfer.memo,
      }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['templates'] }),
  });
  if (save.isSuccess)
    return (
      <p role="status" className="muted">
        Saved as “{save.data.name}”. <Link to="/templates">View templates</Link>
      </p>
    );
  return (
    <form
      className="save-template"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <label htmlFor="template-name">Save as template</label>
      <input
        id="template-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="e.g. Rent"
        maxLength={50}
        required
      />
      <button className="button secondary" disabled={save.isPending || !name.trim()}>
        Save
      </button>
      {save.error && <ErrorAlert error={save.error} />}
    </form>
  );
}
