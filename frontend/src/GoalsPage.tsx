import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, goalsApi, type Account, type Goal } from './lib/api';
import { formatVND } from './lib/format';
import { amountInput } from './TransferForm';
import { PageHeading } from './pages';
import { EmptyState, ErrorAlert, LoadingSkeleton } from './components/ui';
import { Select } from './components/Select';
import { t } from './lib/i18n';

export function goalPercent(goal: Pick<Goal, 'balance_vnd' | 'target_vnd'>) {
  // BigInt: balance × 100 can pass Number.MAX_SAFE_INTEGER.
  return Number((BigInt(goal.balance_vnd) * 100n) / BigInt(goal.target_vnd));
}

function topUpLink(goal: Goal, accounts: Account[]) {
  // Money comes from another of your active accounts; you still review and confirm.
  const source = accounts.find((a) => a.status === 'ACTIVE' && a.id !== goal.account_id);
  if (!source) return null;
  return `/transfers/new?${new URLSearchParams({ recipient: goal.account_id, source: source.id })}`;
}

export function GoalsPage() {
  const cache = useQueryClient();
  const goals = useQuery({ queryKey: ['goals'], queryFn: goalsApi.list });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.accounts });
  const free = (accounts.data ?? []).filter(
    (a) => a.status !== 'CLOSED' && !goals.data?.some((g) => g.account_id === a.id),
  );
  const [accountId, setAccountId] = useState('');
  const [formError, setFormError] = useState<Error | null>(null);
  const refresh = () => cache.invalidateQueries({ queryKey: ['goals'] });
  const create = useMutation({ mutationFn: goalsApi.create, onSuccess: refresh });
  const remove = useMutation({ mutationFn: goalsApi.remove, onSuccess: refresh });
  const chosen = free.some((a) => a.id === accountId) ? accountId : (free[0]?.id ?? '');
  return (
    <>
      <PageHeading
        eyebrow={t('LITTLE BY LITTLE')}
        title={t('Savings goals.')}
        description={t(
          "Give an account a target. Progress is simply that account's balance, so moving money in or out updates it.",
        )}
      />
      {remove.error && <ErrorAlert error={remove.error} />}
      {goals.isPending ? (
        <LoadingSkeleton />
      ) : goals.error ? (
        <ErrorAlert error={goals.error} retry={() => void goals.refetch()} />
      ) : !goals.data.length ? (
        <EmptyState title={t('No goals yet')}>
          {t('Pick an account below and set a target.')}
        </EmptyState>
      ) : (
        <div className="recipient-grid">
          {goals.data.map((goal) => {
            const percent = goalPercent(goal);
            const topUp = topUpLink(goal, accounts.data ?? []);
            return (
              <article className="panel settings-panel budget-row" key={goal.id}>
                <span className="eyebrow">
                  {goal.account_name}
                  {goal.target_date && ` · ${t('by {date}', { date: goal.target_date })}`}
                </span>
                <h2>{goal.name}</h2>
                <p className={goal.reached ? 'success-text' : 'muted'}>
                  {t('{balance} of {target}', {
                    balance: formatVND(goal.balance_vnd),
                    target: formatVND(goal.target_vnd),
                  })}{' '}
                  · {percent}%{goal.reached && ` · ${t('Reached')}`}
                </p>
                <progress
                  aria-label={t('{name} progress', { name: goal.name })}
                  value={Math.min(percent, 100)}
                  max={100}
                />
                <div className="action-row">
                  {goal.account_status === 'ACTIVE' &&
                    (topUp ? (
                      <Link className="button primary" to={topUp}>
                        {t('Add money')}
                      </Link>
                    ) : (
                      <span className="muted">{t('Open another account to move money in.')}</span>
                    ))}
                  <button
                    className="button secondary"
                    aria-label={t('Delete {name}', { name: goal.name })}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(goal.id)}
                  >
                    {t('Delete')}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <section className="panel settings-panel">
        <h2>{t('New goal')}</h2>
        {!free.length ? (
          <p className="muted">
            {t('Every open account already has a goal. Open a savings account to add another.')}
          </p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setFormError(null);
              const form = event.currentTarget;
              const data = new FormData(form);
              const target = amountInput.safeParse(String(data.get('target')).trim());
              if (!target.success) {
                setFormError(new Error(target.error.issues[0].message));
                return;
              }
              create.mutate(
                {
                  account_id: chosen,
                  name: String(data.get('name')).trim(),
                  target_vnd: Number(target.data.replaceAll(',', '')),
                  target_date: String(data.get('date')) || null,
                },
                { onSuccess: () => form.reset() },
              );
            }}
          >
            <div className="filter-grid">
              <div className="field">
                <label htmlFor="goal-account">{t('Account')}</label>
                <Select
                  id="goal-account"
                  value={chosen}
                  onChange={setAccountId}
                  options={free.map((a) => ({
                    value: a.id,
                    label: `${a.name} · ${a.account_number}`,
                  }))}
                />
              </div>
              <div className="field">
                <label htmlFor="goal-name">{t('Name')}</label>
                <input id="goal-name" name="name" maxLength={50} required />
              </div>
              <div className="field">
                <label htmlFor="goal-target">{t('Target (VND)')}</label>
                <input id="goal-target" name="target" inputMode="numeric" required />
              </div>
              <div className="field">
                <label htmlFor="goal-date">{t('Target date (optional)')}</label>
                <input id="goal-date" name="date" type="date" />
              </div>
            </div>
            {(formError || create.error) && <ErrorAlert error={formError || create.error} />}
            <button className="button primary" disabled={create.isPending}>
              {t('Create goal')}
            </button>
          </form>
        )}
      </section>
    </>
  );
}
