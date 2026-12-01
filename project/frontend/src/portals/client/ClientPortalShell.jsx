import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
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
import QuickTest from '../../pages/QuickTest';
import ClientOverview from './pages/ClientOverview';
import ClientSettings from './pages/ClientSettings';

export default function ClientPortalShell({ onBackToLanding }) {
  const { language, setLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { member, org, logout } = useClientAuth();
  const isFr = language === 'fr';

  const [activeTab, setActiveTab] = useState('home');
  const [settingsSubTab, setSettingsSubTab] = useState('profile');
  const [settingsNonce, setSettingsNonce] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const searchInputRef = useRef(null);
  const notifRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      }
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const onClickOutside = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const navGroups = useMemo(
    () => [
      {
        title: isFr ? 'PRINCIPAL' : 'MAIN',
        items: [
          { id: 'home', label: isFr ? 'Tableau de bord' : 'Overview', icon: BarChart3 },
          { id: 'quick-test', label: isFr ? 'Test Rapide IA' : 'Quick AI Test', icon: Zap },
        ],
      },
      {
        title: isFr ? 'ESPACE DATA' : 'DATA WORKSPACE',
        items: [
          { id: 'apps', label: isFr ? 'Applications & Clés' : 'Apps & API Keys', icon: Key, soon: true },
          { id: 'history', label: isFr ? 'Historique' : 'History', icon: Clock, soon: true },
        ],
      },
      {
        title: isFr ? 'ADMINISTRATION' : 'ADMINISTRATION',
        items: [
          { id: 'team', label: isFr ? 'Équipe & Membres' : 'Team & Members', icon: Users, soon: true },
          { id: 'subscription', label: isFr ? 'Facturation & Abonnement' : 'Billing & Plan', icon: CreditCard, soon: true },
          { id: 'addons', label: 'Add-ons', icon: Package, soon: true },
          { id: 'roles', label: isFr ? 'Rôles & RBAC' : 'Roles & RBAC', icon: Shield, soon: true },
          { id: 'settings', label: isFr ? 'Paramètres' : 'Settings', icon: Settings },
        ],
      },
    ],
    [isFr]
  );

  const flatNavItems = useMemo(
    () => navGroups.flatMap((g) => g.items),
    [navGroups]
  );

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
    setActiveTab(tabId);
    if (tabId === 'settings' && subTab) {
      setSettingsSubTab(subTab);
      setSettingsNonce((n) => n + 1);
    }
    setSearchOpen(false);
    setSearchQuery('');
  };

  const initials = `${(member?.first_name || 'O')[0] || ''}${(member?.last_name || 'A')[0] || ''}`.toUpperCase();
  const roleLabel =
    member?.role === 'owner'
      ? isFr
        ? "PROPRIÉTAIRE DE L'ORGANISATION"
        : 'ORGANIZATION OWNER'
      : String(member?.role || 'MEMBER').toUpperCase();

  const used = org?.requests_this_month ?? 0;
  const maxReq = org?.max_requests ?? 50;

  return (
    <div className="min-h-screen bg-slate-50/80 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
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
            {navGroups.map((group) => (
              <div key={group.title} className="space-y-1">
                {!collapsed && (
                  <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
                    {group.title}
                  </p>
                )}
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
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
                      {!collapsed && item.soon && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-400 font-mono shrink-0">
                          Lot 4
                        </span>
                      )}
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
                        {item.soon && (
                          <span className="text-[10px] font-mono text-slate-400">Lot 4</span>
                        )}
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

            {/* Notification Bell Popover */}
            <div className="relative" ref={notifRef}>
              <button
                onClick={() => setNotifOpen((o) => !o)}
                className="relative p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
              >
                <Bell className="h-4 w-4" />
                <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-indigo-600" />
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-4 space-y-3 z-30">
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    {isFr ? 'Notifications & État' : 'Notifications & Status'}
                  </p>
                  <div className="space-y-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900">
                      <p className="font-semibold text-indigo-900 dark:text-indigo-200">
                        {isFr ? 'Espace organisation prêt' : 'Organization workspace ready'}
                      </p>
                      <p className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80 mt-0.5">
                        {isFr
                          ? `Plan ${org?.plan_slug?.toUpperCase()} actif (${used}/${maxReq < 0 ? '∞' : maxReq} req).`
                          : `${org?.plan_slug?.toUpperCase()} plan active (${used}/${maxReq < 0 ? '∞' : maxReq} req).`}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>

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
          {activeTab === 'home' && <ClientOverview onNavigateTab={navigateTo} />}

          {activeTab === 'quick-test' && <QuickTest currentUser={member} />}

          {activeTab === 'settings' && (
            <ClientSettings
              initialSubTab={settingsSubTab}
              navNonce={settingsNonce}
              onLogout={handleLogout}
            />
          )}

          {activeTab !== 'home' && activeTab !== 'quick-test' && activeTab !== 'settings' && (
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
