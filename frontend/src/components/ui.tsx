import type { ReactNode } from 'react';
import { t } from '../lib/i18n';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Inbox,
  Landmark,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { APIError, type Account, type Transfer } from '../lib/api';
import { formatDate, formatVND, shortId } from '../lib/format';

export function ErrorAlert({ error, retry }: { error: unknown; retry?: () => void }) {
  const message =
    error instanceof Error ? error.message : t('Something went wrong. Please try again.');
  return (
    <div role="alert" className="error-alert">
      <AlertCircle size={18} />
      <div>
        <strong>{t(message)}</strong>
        {error instanceof APIError && error.requestId && (
          <small>{t('Request ID: {id}', { id: error.requestId })}</small>
        )}
        {retry && (
          <button className="text-button" onClick={retry}>
            {t('Try again')}
          </button>
        )}
      </div>
    </div>
  );
}
export function LoadingSkeleton() {
  return (
    <div role="status" aria-label={t('Loading')} className="skeleton-stack">
      <span className="sr-only">{t('Loading…')}</span>
      <div className="skeleton h-32" />
      <div className="skeleton h-20" />
      <div className="skeleton h-20" />
    </div>
  );
}
export function EmptyState({ title, children }: { title?: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Inbox size={26} />
      </span>
      <h3>{title ?? t('A fresh start')}</h3>
      <p>
        {children ??
          t('Your transfers will appear here. Send your first simulated transfer to get started.')}
      </p>
    </div>
  );
}
export function StatusBadge() {
  return (
    <span className="status-badge">
      <Check size={12} /> {t('Completed')}
    </span>
  );
}
export function Pagination({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
}) {
  return (
    <nav aria-label={t('Pagination')} className="pagination">
      <span>{t('Page {page} of {total}', { page, total: Math.max(totalPages, 1) })}</span>
      <div>
        <button
          className="icon-button"
          aria-label={t('Previous page')}
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        <button
          className="icon-button"
          aria-label={t('Next page')}
          disabled={page >= totalPages}
          onClick={() => onChange(page + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
    </nav>
  );
}
export function AccountCard({ account, dark = false }: { account: Account; dark?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(account.id);
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  }
  return (
    <article className={`account-card ${dark ? 'dark-card' : ''}`}>
      <div className="flex items-center justify-between">
        <span className="card-icon">
          <Landmark size={19} />
        </span>
        <span className="account-currency">
          {t(account.account_type)} · {t(account.status)}
        </span>
      </div>
      <div>
        <p>{account.name}</p>
        <h3>{formatVND(account.balance_vnd)}</h3>
      </div>
      <div className="card-bottom">
        <span>{account.account_number}</span>
        <button
          title={account.id}
          aria-label={t('Copy account ID for {name}', { name: account.name })}
          onClick={() => void copy()}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? t('Copied') : t('Copy ID')}
        </button>
      </div>
      {copyError && <small role="alert">{t('Copy manually: {id}', { id: account.id })}</small>}
      <Link
        className="text-link"
        to={`/accounts/${account.id}`}
        aria-label={t('Manage {name}', { name: account.name })}
      >
        {t('Account details')} <ArrowUpRight size={14} />
      </Link>
    </article>
  );
}
export function BalanceSummary({ balance, count }: { balance: number; count: number }) {
  return (
    <section className="balance-hero">
      <div className="balance-content">
        <span className="eyebrow light">{t('YOUR MONEY, AT A GLANCE')}</span>
        <p>{t('Total available balance')}</p>
        <h2>{formatVND(balance)}</h2>
        <span className="balance-foot">
          <span className="live-dot" />{' '}
          {t(
            count === 1
              ? 'Across {count} account · Vietnamese đồng'
              : 'Across {count} accounts · Vietnamese đồng',
            { count },
          )}
        </span>
      </div>
      <div className="hero-mark" aria-hidden="true">
        m.
      </div>
      <Link className="hero-link" to="/accounts">
        {t('View accounts')} <ArrowUpRight size={17} />
      </Link>
    </section>
  );
}
export function TransactionTable({
  transfers,
  accounts,
}: {
  transfers: Transfer[];
  accounts: Account[];
}) {
  if (!transfers.length) return <EmptyState />;
  const ids = new Set(accounts.map((a) => a.id));
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>{t('Transaction')}</th>
            <th>{t('Date')}</th>
            <th>{t('Status')}</th>
            <th className="text-right">{t('Amount')}</th>
          </tr>
        </thead>
        <tbody>
          {transfers.map((row) => {
            const outgoing = ids.has(row.source_account_id);
            const internal = outgoing && ids.has(row.destination_account_id);
            return (
              <tr key={row.id}>
                <td>
                  <Link className="transaction-cell" to={`/transfers/${row.id}`}>
                    <span className={`transaction-icon ${outgoing ? '' : 'incoming'}`}>
                      {outgoing ? <ArrowUpRight size={19} /> : <ArrowDownLeft size={19} />}
                    </span>
                    <span>
                      <strong>
                        {row.memo ||
                          (internal
                            ? t('Between your accounts')
                            : outgoing
                              ? t('Transfer sent')
                              : t('Transfer received'))}
                      </strong>
                      <small title={row.reference}>
                        {outgoing ? t('To') : t('From')}{' '}
                        {shortId(outgoing ? row.destination_account_id : row.source_account_id)} ·{' '}
                        {row.reference.slice(-8)}
                      </small>
                    </span>
                  </Link>
                </td>
                <td className="muted whitespace-nowrap">{formatDate(row.created_at)}</td>
                <td>
                  <StatusBadge />
                </td>
                <td className="amount text-right whitespace-nowrap">
                  {outgoing ? '−' : '+'}
                  {formatVND(row.amount_vnd)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
