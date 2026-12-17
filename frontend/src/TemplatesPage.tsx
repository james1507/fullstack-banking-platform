import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, templatesApi, type Template, type Transfer } from './lib/api';
import { formatVND, shortId } from './lib/format';
import { PageHeading } from './pages';
import { EmptyState, ErrorAlert, LoadingSkeleton } from './components/ui';
import { t } from './lib/i18n';

export function templateLink(
  template: Pick<Template, 'source_account_id' | 'destination_account_id' | 'amount_vnd' | 'memo'>,
) {
  const params = new URLSearchParams({
    source: template.source_account_id,
    recipient: template.destination_account_id,
    amount: String(template.amount_vnd),
    ...(template.memo && { memo: template.memo }),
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
        eyebrow={t('THE SAME MOVE, AGAIN')}
        title={t('Transfer templates.')}
        description={t(
          'Saved transfers you make often. Using one fills in a new transfer; you still review and confirm it.',
        )}
      />
      {remove.error && <ErrorAlert error={remove.error} />}
      {query.isPending ? (
        <LoadingSkeleton />
      ) : query.error ? (
        <ErrorAlert error={query.error} retry={() => void query.refetch()} />
      ) : !query.data.length ? (
        <EmptyState title={t('No templates yet')}>
          {t('Open a transfer receipt and choose “Save as template”.')}
        </EmptyState>
      ) : (
        <div className="recipient-grid">
          {query.data.map((template) => (
            <article className="panel settings-panel" key={template.id}>
              <span className="eyebrow">
                {t('From {account}', { account: label(template.source_account_id) })}
              </span>
              <h2>{template.name}</h2>
              <p>
                {formatVND(template.amount_vnd)} {t('to')}{' '}
                <code>{shortId(template.destination_account_id)}</code>
                {template.memo && <small className="muted block">{template.memo}</small>}
              </p>
              <div className="action-row">
                <Link className="button primary" to={templateLink(template)}>
                  {t('Use template')}
                </Link>
                <button
                  className="button secondary"
                  disabled={remove.isPending}
                  aria-label={t('Delete {name}', { name: template.name })}
                  onClick={() => remove.mutate(template.id)}
                >
                  {t('Delete')}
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
        {t('Saved as “{name}”.', { name: save.data.name })}{' '}
        <Link to="/templates">{t('View templates')}</Link>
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
      <label htmlFor="template-name">{t('Save as template')}</label>
      <input
        id="template-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder={t('e.g. Rent')}
        maxLength={50}
        required
      />
      <button className="button secondary" disabled={save.isPending || !name.trim()}>
        {t('Save')}
      </button>
      {save.error && <ErrorAlert error={save.error} />}
    </form>
  );
}
