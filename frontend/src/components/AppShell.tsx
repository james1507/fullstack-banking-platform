import { Suspense, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronDown,
  CircleHelp,
  CreditCard,
  LayoutDashboard,
  LogOut,
  ShieldCheck,
  Sparkles,
  UsersRound,
  FileText,
  CalendarClock,
  Bell,
  PieChart,
  Settings,
  Scale,
  Bookmark,
  PiggyBank,
  LifeBuoy,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';
import { t } from '../lib/i18n';
import { LanguageToggle } from './LanguageToggle';
import { ErrorAlert, LoadingSkeleton } from './ui';

export function AppShell() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const [error, setError] = useState<unknown>(null);
  const [leaving, setLeaving] = useState(false);
  const section =
    [
      ['/accounts', 'Accounts'],
      ['/transfers/new', 'New transfer'],
      ['/transfers', 'Transactions'],
      ['/beneficiaries', 'Recipients'],
      ['/statements', 'Statements'],
      ['/analytics', 'Insights'],
      ['/scheduled-transfers', 'Schedules'],
      ['/templates', 'Templates'],
      ['/goals', 'Savings goals'],
      ['/support', 'Support'],
      ['/ops/support', 'Support queue'],
      ['/notifications', 'Inbox'],
      ['/ops/queues', 'Background jobs'],
      ['/ops/reconciliation', 'Reconciliation'],
      ['/ops', 'Account controls'],
      ['/audit', 'Audit trail'],
      ['/settings', 'Settings'],
      ['/about', 'About'],
    ].find(([path]) => pathname === path || pathname.startsWith(`${path}/`))?.[1] || 'Overview';
  const sectionLabel = t(section);
  async function signOut() {
    setLeaving(true);
    try {
      await logout();
    } catch (e) {
      setError(e);
    } finally {
      setLeaving(false);
    }
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link to="/" className="brand">
          <span className="brand-symbol">m</span> moneta<span className="brand-dot">.</span>
        </Link>
        <span className="nav-label">{t('WORKSPACE')}</span>
        <nav className="main-nav" aria-label={t('Main navigation')}>
          <NavLink end to="/">
            <LayoutDashboard size={19} /> {t('Overview')}
          </NavLink>
          {user?.role === 'CUSTOMER' && (
            <>
              <NavLink to="/accounts">
                <CreditCard size={19} /> {t('My accounts')}
              </NavLink>
              <NavLink to="/transfers" end>
                <ArrowLeftRight size={19} /> {t('Transactions')}
              </NavLink>
              <NavLink to="/transfers/new">
                <ArrowUpRight size={19} /> {t('Send money')}
              </NavLink>
              <NavLink to="/beneficiaries">
                <UsersRound size={19} /> {t('Recipients')}
              </NavLink>
              <NavLink to="/statements">
                <FileText size={19} /> {t('Statements')}
              </NavLink>
              <NavLink to="/analytics">
                <PieChart size={19} /> {t('Insights')}
              </NavLink>
              <NavLink to="/scheduled-transfers">
                <CalendarClock size={19} /> {t('Schedules')}
              </NavLink>
              <NavLink to="/templates">
                <Bookmark size={19} /> {t('Templates')}
              </NavLink>
              <NavLink to="/goals">
                <PiggyBank size={19} /> {t('Savings goals')}
              </NavLink>
              <NavLink to="/support">
                <LifeBuoy size={19} /> {t('Support')}
              </NavLink>
              <NavLink to="/notifications">
                <Bell size={19} /> {t('Inbox')}
              </NavLink>
            </>
          )}
          {user?.role === 'OPERATIONS' && (
            <>
              <NavLink to="/ops" end>
                <ShieldCheck size={19} /> {t('Account controls')}
              </NavLink>
              <NavLink to="/ops/queues">
                <Activity size={19} /> {t('Background jobs')}
              </NavLink>
              <NavLink to="/ops/support">
                <LifeBuoy size={19} /> {t('Support queue')}
              </NavLink>
            </>
          )}
          {user?.role !== 'CUSTOMER' && (
            <>
              <NavLink to="/ops/reconciliation">
                <Scale size={19} /> {t('Reconciliation')}
              </NavLink>
              <NavLink to="/audit">
                <ShieldCheck size={19} /> {t('Audit trail')}
              </NavLink>
            </>
          )}
          <NavLink to="/settings">
            <Settings size={19} /> {t('Settings')}
          </NavLink>
        </nav>
        <div className="sidebar-bottom">
          <div className="sandbox-card">
            <span className="sandbox-icon">
              <Sparkles size={19} />
            </span>
            <h3>{t('A safe place to explore.')}</h3>
            <p>
              {t('Real banking experience.')}
              <br />
              {t('Entirely fictional money.')}
            </p>
            <a
              href="https://www.postgresql.org/docs/current/explicit-locking.html"
              target="_blank"
              rel="noreferrer"
            >
              {t('Built with care')} <ArrowUpRight size={14} />
            </a>
          </div>
          <div className="sidebar-security">
            <ShieldCheck size={16} /> {t('Simulation environment')}
          </div>
          <button className="logout-button" disabled={leaving} onClick={() => void signOut()}>
            <LogOut size={18} /> {leaving ? t('Signing out…') : t('Sign out')}
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="breadcrumb">
            {t('Workspace')} <span aria-hidden="true">/</span> <strong>{sectionLabel}</strong>
          </div>
          <div className="topbar-right">
            <span className="demo-badge">
              <span /> {t('Demo · Simulated money')}
            </span>
            <Link to="/about" className="icon-button help-button" aria-label={t('About this demo')}>
              <CircleHelp size={19} />
            </Link>
            <LanguageToggle />
            <span className="topbar-divider" />
            <span className="avatar">{user?.display_name.charAt(0)}</span>
            <span className="user-name">
              {user?.display_name}
              <small>{user?.role === 'CUSTOMER' ? t('Personal workspace') : user?.role}</small>
            </span>
            <ChevronDown className="user-chevron" size={15} />
            <button
              className="icon-button mobile-signout"
              aria-label={t('Sign out')}
              disabled={leaving}
              onClick={() => void signOut()}
            >
              <LogOut size={16} />
            </button>
          </div>
        </header>
        <main className="main-content">
          {error != null && <ErrorAlert error={error} />}
          <Suspense fallback={<LoadingSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
        <footer className="app-footer">
          <span>{t('Thoughtfully built. Safely simulated.')}</span>
          <span>
            <ShieldCheck size={13} /> {t('No real money. No external banking services.')}
          </span>
        </footer>
      </div>
    </div>
  );
}
