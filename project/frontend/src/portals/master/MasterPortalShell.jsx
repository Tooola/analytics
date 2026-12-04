import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Database,
  DollarSign,
  FileText,
  Globe,
  Inbox,
  Layers,
  LogOut,
  Mail,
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
import QuickTest from '../../pages/QuickTest';
import Analytics from '../../pages/Analytics';
import History from '../../pages/History';
import AppsManager from '../../pages/AppsManager';
import UsersManager from '../../pages/UsersManager';
import MasterOverview from './pages/MasterOverview';
import MasterOrganizations from './pages/MasterOrganizations';
import MasterPlans from './pages/MasterPlans';
import MasterCurrencies from './pages/MasterCurrencies';
import MasterAddons from './pages/MasterAddons';
import MasterPaymentsLeads from './pages/MasterPaymentsLeads';
import MasterEmailTemplates from './pages/MasterEmailTemplates';
import MasterCms from './pages/MasterCms';
import MasterSettings from './pages/MasterSettings';
import NotificationCenter from '../../shared/components/NotificationCenter';
import { masterApi } from './masterApi';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';

export default function MasterPortalShell({ user, onLogout, onGoToLanding }) {
  const { language, setLanguage } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isFr = language === 'fr';
  const isSuperadmin = user?.role === 'superadmin';

  const [activeTab, setActiveTab] = useState('overview');
  const [collapsed, setCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      }
      if (e.key === 'Escape') setSearchOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const navGroups = useMemo(
    () => [
      {
        title: isFr ? 'PILOTAGE & ANALYTICS' : 'ANALYTICS & ENGINE',
        items: [
          { id: 'overview', label: isFr ? 'Vue Globale SaaS' : 'SaaS Overview', icon: BarChart3 },
          { id: 'quick-test', label: isFr ? 'Test Rapide' : 'Quick Test', icon: Zap },
          { id: 'analytics', label: isFr ? 'Analyse Avancée' : 'Advanced Analytics', icon: Layers },
          { id: 'history', label: isFr ? 'Historique Global' : 'Global History', icon: Clock },
        ],
      },
      {
        title: isFr ? 'GESTION SAAS' : 'SAAS MANAGEMENT',
        items: [
          { id: 'organizations', label: isFr ? 'Organisations & VIP' : 'Organizations & VIP', icon: Building2 },
          { id: 'plans', label: isFr ? 'Plans & Quotas' : 'Plans & Quotas', icon: CreditCard },
          { id: 'currencies', label: isFr ? 'Devises & Taux' : 'Currencies & Rates', icon: DollarSign },
          { id: 'addons', label: 'Add-ons', icon: Package },
          { id: 'payments', label: isFr ? 'Paiements' : 'Payments', icon: CreditCard },
          { id: 'leads', label: isFr ? 'Leads Contact' : 'Sales Leads', icon: Inbox },
        ],
      },
      {
        title: isFr ? 'PLATEFORME & CONFIG' : 'PLATFORM & CONFIG',
        items: [
          { id: 'apps', label: isFr ? 'Applications & Clés' : 'Apps & API Keys', icon: Database },
          ...(isSuperadmin ? [{ id: 'users', label: isFr ? 'Admins ITTIQ' : 'ITTIQ Admins', icon: Users }] : []),
          { id: 'cms', label: isFr ? 'CMS Landing' : 'Landing CMS', icon: FileText },
          { id: 'email-templates', label: isFr ? 'Modèles d’emails' : 'Email Templates', icon: Mail },
          { id: 'settings', label: isFr ? 'Paramètres Système' : 'Platform Settings', icon: Settings },
        ],
      },
    ],
    [isFr, isSuperadmin]
  );

  const flatItems = useMemo(() => navGroups.flatMap((g) => g.items), [navGroups]);
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return q ? flatItems.filter((i) => i.label.toLowerCase().includes(q)) : flatItems;
  }, [flatItems, searchQuery]);

  const navigateTab = (id) => {
    setActiveTab(id);
    setSearchOpen(false);
    setSearchQuery('');
  };

  useEffect(() => {
    const requestedTab = searchParams.get('open');
    if (!requestedTab) return;
    if (flatItems.some((item) => item.id === requestedTab)) setActiveTab(requestedTab);
    navigate(location.pathname, { replace: true });
  }, [searchParams, flatItems, navigate, location.pathname]);

  return (
    <div className="min-h-screen bg-slate-50/80 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Sidebar ITTIQ Master */}
      <aside
        className={`${
          collapsed ? 'w-20' : 'w-64'
        } shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200/80 dark:border-slate-800 flex flex-col justify-between transition-all duration-200 select-none`}
      >
        <div className="p-4 space-y-5">
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-9 w-9 rounded-xl bg-gradient-to-tr from-slate-900 to-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
                <Shield className="h-4.5 w-4.5" />
              </div>
              {!collapsed && (
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                    Master Admin
                  </p>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    ITTIQ BACK-OFFICE
                  </p>
                </div>
              )}
            </div>
            <button
              onClick={() => setCollapsed((c) => !c)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            </button>
          </div>

          <nav className="space-y-4">
            {navGroups.map((grp) => (
              <div key={grp.title} className="space-y-1">
                {!collapsed && (
                  <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                    {grp.title}
                  </p>
                )}
                {grp.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => navigateTab(item.id)}
                      title={collapsed ? item.label : undefined}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-all ${
                        active
                          ? 'bg-indigo-50/90 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 font-bold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 font-medium'
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`} />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200/80 dark:border-slate-800 space-y-1">
          <button
            onClick={onGoToLanding}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Globe className="h-4 w-4 shrink-0 text-slate-400" />
            {!collapsed && <span>{isFr ? 'Site Public' : 'Public Site'}</span>}
          </button>
          <button
            onClick={onLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {!collapsed && <span>{isFr ? 'Déconnexion' : 'Sign out'}</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <header className="h-16 sticky top-0 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200/80 dark:border-slate-800 px-6 flex items-center justify-between gap-4">
          <div className="relative w-full max-w-sm">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800">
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
                  if (e.key === 'Enter' && searchResults.length > 0) navigateTab(searchResults[0].id);
                }}
                placeholder={isFr ? 'Rechercher un outil Master...' : 'Search Master tool...'}
                className="w-full bg-transparent text-xs focus:outline-none"
              />
              <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-mono text-slate-400">
                Ctrl K
              </kbd>
            </div>
            {searchOpen && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg py-1.5 z-30 max-h-72 overflow-y-auto">
                {searchResults.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      onClick={() => navigateTab(item.id)}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-indigo-50 dark:hover:bg-indigo-950/60"
                    >
                      <Icon className="h-3.5 w-3.5 text-indigo-500" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button onClick={toggleTheme} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800">
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-slate-600" />}
            </button>
            <NotificationCenter api={masterApi} onNavigate={(tabId) => navigateTab(tabId)} />
            <div className="flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-[11px] font-bold">
              {['fr', 'en'].map((lng) => (
                <button
                  key={lng}
                  onClick={() => setLanguage(lng)}
                  className={`px-2 py-1 rounded-md uppercase ${
                    language === lng ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-xs' : 'text-slate-500'
                  }`}
                >
                  {lng}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-800">
              <div className="h-8 w-8 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-xs font-extrabold flex items-center justify-center">
                {(user?.username || 'A')[0].toUpperCase()}
              </div>
              <div className="hidden md:block">
                <p className="text-xs font-bold leading-tight">{user?.username || 'admin'}</p>
                <p className="text-[9px] font-bold uppercase tracking-wider text-indigo-600">{user?.role || 'superadmin'}</p>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 p-6 sm:p-8 overflow-y-auto">
          {activeTab === 'overview' && <MasterOverview onNavigate={navigateTab} />}
          {activeTab === 'quick-test' && <QuickTest currentUser={user} />}
          {activeTab === 'analytics' && <Analytics currentUser={user} />}
          {activeTab === 'history' && <History currentUser={user} />}
          {activeTab === 'apps' && <AppsManager />}
          {activeTab === 'users' && <UsersManager currentUser={user} />}
          {activeTab === 'organizations' && <MasterOrganizations />}
          {activeTab === 'plans' && <MasterPlans />}
          {activeTab === 'currencies' && <MasterCurrencies />}
          {activeTab === 'addons' && <MasterAddons />}
          {activeTab === 'payments' && <MasterPaymentsLeads forcedTab="payments" />}
          {activeTab === 'leads' && <MasterPaymentsLeads forcedTab="leads" />}
          {activeTab === 'cms' && <MasterCms />}
          {activeTab === 'email-templates' && <MasterEmailTemplates />}
          {activeTab === 'settings' && <MasterSettings />}
        </main>
      </div>
    </div>
  );
}
