import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  FileText,
  Key,
  LogOut,
  Moon,
  Package,
  Search,
  Settings,
  Shield,
  Sun,
  Users,
  Zap,
} from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { useClientAuth } from './ClientAuthContext';
import ClientOverview from './pages/ClientOverview';
import ClientSettings from './pages/ClientSettings';
import {
  OrgAddons,
  OrgAudit,
  OrgApps,
  OrgBilling,
  OrgHistory,
  OrgQuickTest,
  OrgRoles,
  OrgSubscription,
  OrgTeam,
} from './pages/ClientWorkspacePages';
import { clientApi } from './clientApi';
import NotificationCenter from '../../shared/components/NotificationCenter';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';

export default function ClientPortalShell({ onBackToLanding }) {
  const { language, setLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { member, org, logout, applyAuthData } = useClientAuth();
  const isFr = language === 'fr';
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  const [activeTab, setActiveTab] = useState('home');
  const [settingsSubTab, setSettingsSubTab] = useState('profile');
  const [settingsNonce, setSettingsNonce] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [paymentNotice, setPaymentNotice] = useState('');
  const [pendingClientPaymentRef, setPendingClientPaymentRef] = useState('');
  const [checkingClientPayment, setCheckingClientPayment] = useState(false);
  const [toast, setToast] = useState(null);
  const paymentReturnHandled = useRef(false);
  const toastTimer = useRef(null);

  const searchInputRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      }
      if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const showErrorToast = (event) => {
      const message = event.detail?.message;
      if (!message) return;
      setToast({ message, type: 'error' });
      window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), 6000);
    };
    window.addEventListener('oak:client_unauthorized_error', showErrorToast);
    return () => {
      window.removeEventListener('oak:client_unauthorized_error', showErrorToast);
      window.clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    if (paymentReturnHandled.current) return;
    const payment = searchParams.get('payment');
    if (!payment) return;
    paymentReturnHandled.current = true;

    const finishPaymentReturn = async () => {
      let keepPendingReference = false;
      const clearPendingPayment = () => {
        sessionStorage.removeItem('oak_pending_client_payment');
        sessionStorage.removeItem('oak_pending_client_provider');
        sessionStorage.removeItem('oak_pending_client_payment_type');
        setPendingClientPaymentRef('');
      };
      try {
        if (payment === 'cancelled') {
          clearPendingPayment();
          setPaymentNotice(isFr ? 'Paiement annulé. Aucun changement de forfait ni add-on n’a été appliqué.' : 'Payment cancelled. No plan or add-on change was applied.');
          return;
        }
        if (payment === 'paypal') {
          const orderId = searchParams.get('token');
          if (!orderId) throw new Error(isFr ? 'Référence PayPal manquante.' : 'Missing PayPal order reference.');
          const result = await clientApi.capturePaypal(orderId);
          if (result.member && result.org) applyAuthData(result);
          if (result.status === 'succeeded') {
            window.dispatchEvent(new CustomEvent('oak:client_payment_updated', { detail: { payment_type: result.payment_type } }));
            const addon = result.payment_type === 'addon' || sessionStorage.getItem('oak_pending_client_payment_type') === 'addon';
            setPaymentNotice(addon
              ? (isFr ? 'Paiement confirmé : votre add-on est activé.' : 'Payment confirmed: your add-on is active.')
              : (isFr ? 'Paiement confirmé et forfait activé.' : 'Payment confirmed and plan activated.'));
          } else {
            setPaymentNotice(isFr ? 'Le paiement n’a pas été confirmé. Vous pouvez réessayer depuis Abonnement.' : 'Payment was not confirmed. You can try again from Subscription.');
          }
        } else if (payment === 'pawapay') {
          const providerRef = searchParams.get('depositId') || sessionStorage.getItem('oak_pending_client_payment');
          if (!providerRef) throw new Error(isFr ? 'Référence PawaPay introuvable.' : 'PawaPay reference not found.');
          const result = await clientApi.getPaymentStatus(providerRef);
          if (result.status === 'pending') {
            keepPendingReference = true;
            setPendingClientPaymentRef(providerRef);
          } else {
            clearPendingPayment();
          }
          setPaymentNotice(
            result.status === 'succeeded'
              ? (result.payment_type === 'addon'
                  ? (isFr ? 'Paiement confirmé : votre add-on est activé.' : 'Payment confirmed: your add-on is active.')
                  : (isFr ? 'Paiement confirmé et forfait activé.' : 'Payment confirmed and plan activated.'))
              : result.status === 'pending'
                ? (isFr ? 'Paiement en attente de confirmation.' : 'Payment is awaiting confirmation.')
                : (isFr ? 'Paiement annulé ou non finalisé. Aucun changement n’a été appliqué.' : 'Payment cancelled or not completed. No changes were applied.')
          );
          if (result.status === 'succeeded' && result.member && result.org) applyAuthData(result);
          if (result.status === 'succeeded') {
            window.dispatchEvent(new CustomEvent('oak:client_payment_updated', { detail: { payment_type: result.payment_type } }));
          }
        }
        if (!keepPendingReference) {
          clearPendingPayment();
        }
      } catch (err) {
        setPaymentNotice(err.message || (isFr ? 'Impossible de vérifier le paiement.' : 'Could not verify payment.'));
        clearPendingPayment();
      } finally {
        navigate(location.pathname, { replace: true });
      }
    };
    finishPaymentReturn();
  }, [searchParams, isFr, applyAuthData, navigate, location.pathname]);

  const navGroups = useMemo(
    () => [
      {
        title: isFr ? 'PRINCIPAL' : 'MAIN',
        items: [
          { id: 'home', label: isFr ? 'Tableau de bord' : 'Overview', icon: BarChart3, permission: 'view_dashboard' },
          { id: 'quick-test', label: isFr ? 'Studio & Analyse IA' : 'AI Analysis Studio', icon: Zap, permissionsAny: ['upload_analyze_files', 'use_quick_test'] },
        ],
      },
      {
        title: isFr ? 'ESPACE DATA' : 'DATA WORKSPACE',
        items: [
          { id: 'apps', label: isFr ? 'Applications & Clés' : 'Apps & API Keys', icon: Key, permission: 'view_api_keys' },
          { id: 'history', label: isFr ? 'Historique' : 'History', icon: Clock, permission: 'view_history' },
        ],
      },
      {
        title: isFr ? 'ADMINISTRATION' : 'ADMINISTRATION',
        items: [
          { id: 'team', label: isFr ? 'Équipe & Membres' : 'Team & Members', icon: Users, permission: 'view_dashboard' },
          { id: 'subscription', label: isFr ? 'Abonnement' : 'Subscription', icon: CreditCard, permission: 'view_billing' },
          { id: 'billing', label: isFr ? 'Facturation' : 'Billing', icon: FileText, permission: 'view_billing' },
          { id: 'addons', label: 'Add-ons', icon: Package, permission: 'view_billing' },
          { id: 'roles', label: isFr ? 'Rôles & RBAC' : 'Roles & RBAC', icon: Shield, permission: 'manage_rbac' },
          { id: 'audit', label: isFr ? 'Journal d’activité' : 'Activity log', icon: FileText, permission: 'view_audit_logs' },
          { id: 'settings', label: isFr ? 'Paramètres' : 'Settings', icon: Settings },
        ],
      },
    ],
    [isFr]
  );

  const visibleNavGroups = useMemo(
    () => navGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          if (item.permissionsAny) {
            return item.permissionsAny.some((perm) => member?.permissions?.[perm]);
          }
          return !item.permission || member?.permissions?.[item.permission];
        }),
      }))
      .filter((group) => group.items.length > 0),
    [navGroups, member?.permissions]
  );

  const flatNavItems = useMemo(
    () => visibleNavGroups.flatMap((g) => g.items),
    [visibleNavGroups]
  );

  const currentTab = flatNavItems.some((item) => item.id === activeTab)
    ? activeTab
    : flatNavItems[0]?.id || 'settings';

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return flatNavItems;
    return flatNavItems.filter((item) => item.label.toLowerCase().includes(q));
  }, [flatNavItems, searchQuery]);

  const handleLogout = () => {
    logout();
    onBackToLanding();
  };

  const navigateTo = (tabId, subTab = null) => {
    if (!flatNavItems.some((item) => item.id === tabId)) return;
    setActiveTab(tabId);
    if (tabId === 'settings' && subTab) {
      setSettingsSubTab(subTab);
      setSettingsNonce((n) => n + 1);
    }
    setSearchOpen(false);
    setSearchQuery('');
  };

  useEffect(() => {
    const onNavigateTab = (event) => {
      const tabId = event.detail?.tab;
      if (tabId && flatNavItems.some((item) => item.id === tabId)) {
        setActiveTab(tabId);
        setSearchOpen(false);
        setSearchQuery('');
      }
    };
    window.addEventListener('oak:client_navigate_tab', onNavigateTab);
    return () => window.removeEventListener('oak:client_navigate_tab', onNavigateTab);
  }, [flatNavItems]);

  useEffect(() => {
    const target = searchParams.get('open');
    if (!target) return;
    if (target === 'settings-account' && flatNavItems.some((item) => item.id === 'settings')) {
      setActiveTab('settings');
      setSettingsSubTab('account');
      setSettingsNonce((value) => value + 1);
    } else if (flatNavItems.some((item) => item.id === target)) {
      setActiveTab(target);
    }
    navigate(location.pathname, { replace: true });
  }, [searchParams, flatNavItems, location.pathname, navigate]);

  const recheckClientPayment = async () => {
    if (!pendingClientPaymentRef) return;
    setCheckingClientPayment(true);
    try {
      const result = await clientApi.getPaymentStatus(pendingClientPaymentRef);
      if (result.status === 'pending') {
        setPaymentNotice(isFr ? 'Paiement toujours en attente de confirmation.' : 'Payment is still awaiting confirmation.');
        return;
      }
      sessionStorage.removeItem('oak_pending_client_payment');
      sessionStorage.removeItem('oak_pending_client_provider');
      setPendingClientPaymentRef('');
      setPaymentNotice(
        result.status === 'succeeded'
          ? (result.payment_type === 'addon'
              ? (isFr ? 'Paiement confirmé : votre add-on est activé.' : 'Payment confirmed: your add-on is active.')
              : (isFr ? 'Paiement confirmé et forfait activé.' : 'Payment confirmed and plan activated.'))
          : (isFr ? 'Le paiement a échoué.' : 'Payment failed.')
      );
      if (result.status === 'succeeded') {
        if (result.member && result.org) applyAuthData(result);
        window.dispatchEvent(new CustomEvent('oak:client_payment_updated', { detail: { payment_type: result.payment_type } }));
      }
    } catch (err) {
      setPaymentNotice(err.message || (isFr ? 'Impossible de vérifier le paiement.' : 'Could not verify payment.'));
    } finally {
      setCheckingClientPayment(false);
    }
  };

  const initials = `${(member?.first_name || 'O')[0] || ''}${(member?.last_name || 'A')[0] || ''}`.toUpperCase();
  const roleLabel =
    member?.role === 'owner'
      ? isFr
        ? "PROPRIÉTAIRE DE L'ORGANISATION"
        : 'ORGANIZATION OWNER'
      : String(member?.role || 'MEMBER').toUpperCase();

  return (
    <div className="min-h-screen bg-slate-50/80 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {toast && (
        <div role="alert" className={`fixed right-4 top-4 z-[100] max-w-md rounded-xl border px-4 py-3 text-sm shadow-xl ${
          toast.type === 'error'
            ? 'border-red-200 bg-white text-red-800 dark:border-red-900 dark:bg-slate-900 dark:text-red-200'
            : 'border-emerald-200 bg-white text-emerald-800 dark:border-emerald-900 dark:bg-slate-900 dark:text-emerald-200'
        }`}>
          <div className="flex items-start gap-3">
            <span className="min-w-0 flex-1">{toast.message}</span>
            <button type="button" onClick={() => setToast(null)} aria-label={isFr ? 'Fermer' : 'Dismiss'} className="font-bold opacity-60 hover:opacity-100">×</button>
          </div>
        </div>
      )}
      {/* Categorized Collapsible Client Sidebar */}
      <aside
        className={`${
          collapsed ? 'w-20' : 'w-64'
        } shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200/80 dark:border-slate-800 flex flex-col justify-between transition-all duration-200 select-none`}
      >
        <div className="p-4 space-y-5">
          {/* Brand + Collapse Header */}
          <div className="flex items-center justify-between gap-2 px-1 pt-0.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-9 w-9 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-sm shadow-indigo-600/25 shrink-0">
                <Building2 className="h-4.5 w-4.5" />
              </div>
              {!collapsed && (
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                    {org?.name || 'Open Analytics'}
                  </p>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 truncate">
                    {org?.plan_slug || 'free'} • {org?.currency || 'XOF'}
                  </p>
                </div>
              )}
            </div>

            <button
              onClick={() => setCollapsed((c) => !c)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              title={collapsed ? (isFr ? 'Déplier' : 'Expand') : (isFr ? 'Réduire' : 'Collapse')}
            >
              {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            </button>
          </div>

          {/* Grouped Navigation */}
          <nav className="space-y-5">
            {visibleNavGroups.map((group) => (
              <div key={group.title} className="space-y-1">
                {!collapsed && (
                  <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
                    {group.title}
                  </p>
                )}
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = currentTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => navigateTo(item.id)}
                      title={collapsed ? item.label : undefined}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs transition-all ${
                        active
                          ? 'bg-indigo-50/90 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 font-bold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 font-medium'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'
                          }`}
                        />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        {/* Sticky Logout Footer */}
        <div className="p-4 border-t border-slate-200/80 dark:border-slate-800">
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
            title={isFr ? 'Déconnexion' : 'Sign out'}
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {!collapsed && <span>{isFr ? 'Déconnexion' : 'Sign out'}</span>}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Top Command Header Bar (inspired by reference screenshots) */}
        <header className="h-16 sticky top-0 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200/80 dark:border-slate-800 px-6 flex items-center justify-between gap-4">
          {/* Quick Search / Jump */}
          <div className="relative w-full max-w-xs sm:max-w-sm">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-500/20">
              <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchResults.length > 0) {
                    navigateTo(searchResults[0].id);
                  }
                }}
                placeholder={isFr ? 'Rechercher un module...' : 'Search module...'}
                className="w-full bg-transparent text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-mono text-slate-400 shrink-0">
                Ctrl K
              </kbd>
            </div>

            {searchOpen && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg py-1.5 z-30">
                {searchResults.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-slate-400">
                    {isFr ? 'Aucun module trouvé' : 'No matching module'}
                  </p>
                ) : (
                  searchResults.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        onClick={() => navigateTo(item.id)}
                        className="w-full flex items-center justify-between px-3 py-2 text-xs hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-slate-700 dark:text-slate-200"
                      >
                        <span className="flex items-center gap-2">
                          <Icon className="h-3.5 w-3.5 text-indigo-500" />
                          <span className="font-medium">{item.label}</span>
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Right Controls: Theme, FR/EN, Bell, User Chip */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 transition-colors"
              title={theme === 'dark' ? 'Mode clair' : 'Mode sombre'}
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-slate-600" />
              )}
            </button>

            <div className="hidden sm:flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-[11px] font-bold">
              {['fr', 'en'].map((lng) => (
                <button
                  key={lng}
                  onClick={() => setLanguage(lng)}
                  className={`px-2 py-1 rounded-md uppercase transition-colors ${
                    language === lng
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {lng}
                </button>
              ))}
            </div>

            <NotificationCenter api={clientApi} onNavigate={(tabId) => navigateTo(tabId)} />

            {/* User Profile Pill */}
            <button
              onClick={() => navigateTo('settings', 'profile')}
              className="flex items-center gap-2.5 pl-2 pr-2.5 py-1 rounded-xl hover:bg-slate-100/80 dark:hover:bg-slate-800 transition-colors text-left"
            >
              <div className="h-8 w-8 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-xs font-extrabold flex items-center justify-center shrink-0">
                {initials}
              </div>
              <div className="hidden md:block min-w-0">
                <p className="text-xs font-bold text-slate-900 dark:text-white leading-tight truncate max-w-[140px]">
                  {member?.full_name}
                </p>
                <p className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase truncate max-w-[160px]">
                  {roleLabel}
                </p>
              </div>
            </button>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-6 sm:p-8 overflow-y-auto">
          {org?.is_read_only && (
            <div role="alert" className="max-w-7xl mx-auto mb-4 p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5 text-red-800 dark:text-red-200">
                <p className="font-extrabold">
                  {isFr
                    ? 'Période expirée — Mode lecture seule activé'
                    : 'Period expired — Read-only mode enabled'}
                </p>
                <p>
                  {isFr
                    ? 'Toutes les ressources actives (nouvelles analyses, clés API, créations et invitations) sont bloquées. Votre historique et vos exports restent consultables.'
                    : 'Active resources (new analyses, API keys, apps, and invitations) are locked. Your history and exports remain readable.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('subscription')}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold shrink-0"
              >
                {isFr ? 'Réactiver / Choisir un plan' : 'Reactivate / Choose plan'}
              </button>
            </div>
          )}
          {!org?.is_read_only && org?.days_remaining !== null && org?.days_remaining !== undefined && org.days_remaining > 0 && org.days_remaining <= 7 && (
            <div role="status" className="max-w-7xl mx-auto mb-4 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="text-amber-900 dark:text-amber-200">
                <span className="font-extrabold">
                  {isFr
                    ? `Votre période arrive à expiration dans ${org.days_remaining} jour(s).`
                    : `Your period expires in ${org.days_remaining} day(s).`}
                </span>{' '}
                <span>
                  {isFr
                    ? 'À l’échéance, les ressources seront bloquées et l’espace passera en lecture seule.'
                    : 'Once expired, active resources will be locked and your workspace will become read-only.'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('subscription')}
                className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold shrink-0"
              >
                {isFr ? 'Prolonger maintenant' : 'Extend now'}
              </button>
            </div>
          )}
          {paymentNotice && (
            <div className="max-w-7xl mx-auto mb-4 p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-700 dark:text-indigo-300 flex items-center justify-between gap-3">
              <span>{paymentNotice}</span>
              <div className="flex items-center gap-3">
                {pendingClientPaymentRef && (
                  <button disabled={checkingClientPayment} onClick={recheckClientPayment} className="font-bold disabled:opacity-50">
                    {checkingClientPayment ? (isFr ? 'Vérification…' : 'Checking…') : (isFr ? 'Vérifier à nouveau' : 'Check again')}
                  </button>
                )}
                <button onClick={() => setPaymentNotice('')} className="font-bold">{isFr ? 'Fermer' : 'Dismiss'}</button>
              </div>
            </div>
          )}
          {currentTab === 'home' && <ClientOverview onNavigateTab={navigateTo} />}

          {currentTab === 'quick-test' && <OrgQuickTest />}
          {currentTab === 'apps' && <OrgApps />}
          {currentTab === 'history' && <OrgHistory />}
          {currentTab === 'team' && <OrgTeam />}
          {currentTab === 'roles' && <OrgRoles />}
          {currentTab === 'audit' && <OrgAudit />}
          {currentTab === 'subscription' && <OrgSubscription />}
          {currentTab === 'addons' && <OrgAddons />}
          {currentTab === 'billing' && <OrgBilling />}

          {currentTab === 'settings' && (
            <ClientSettings
              initialSubTab={settingsSubTab}
              navNonce={settingsNonce}
              onSubTabChange={setSettingsSubTab}
              onLogout={handleLogout}
            />
          )}

          {!['home', 'quick-test', 'apps', 'history', 'team', 'roles', 'audit', 'subscription', 'addons', 'billing', 'settings'].includes(currentTab) && (
            <div className="max-w-2xl mx-auto mt-12 p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-center space-y-3 shadow-xs">
              <div className="h-12 w-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
                <Activity className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                {t('client.lot4_title', 'Module planifié au Lot 4')}
              </h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                {t(
                  'client.lot4_desc',
                  'Cette section du portail client (Apps isolées, Équipe, RBAC Owner, Abonnement & Add-ons) sera connectée dès que le Master Admin (Lot 2) sera en place.'
                )}
              </p>
              <button
                onClick={() => navigateTo('home')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors"
              >
                {isFr ? 'Retour au Tableau de bord' : 'Back to Overview'}
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
