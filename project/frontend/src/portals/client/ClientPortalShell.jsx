import React from 'react';
import {
  Activity,
  Home,
  Zap,
  Key,
  Clock,
  Users,
  CreditCard,
  Package,
  Settings,
  Shield,
  LogOut,
  Sun,
  Moon,
  Languages,
  CheckCircle2,
  Building2,
} from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { useClientAuth } from './ClientAuthContext';
import QuickTest from '../../pages/QuickTest';

export default function ClientPortalShell({ onBackToLanding }) {
  const { language, toggleLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { member, org, logout } = useClientAuth();
  const [activeTab, setActiveTab] = React.useState('home');

  const used = org?.requests_this_month ?? 0;
  const maxReq = org?.max_requests ?? 50;
  const pct = maxReq > 0 ? Math.min(100, Math.round((used / maxReq) * 100)) : 0;

  const navItems = [
    { id: 'home', label: t('client.nav_home', 'Accueil'), icon: Home },
    { id: 'quick-test', label: t('client.nav_quick_test', 'Test Rapide'), icon: Zap },
    { id: 'apps', label: t('client.nav_apps', 'Applications & Clés'), icon: Key, soon: true },
    { id: 'history', label: t('client.nav_history', 'Historique'), icon: Clock, soon: true },
    { id: 'team', label: t('client.nav_team', 'Équipe & Membres'), icon: Users, soon: true },
    { id: 'subscription', label: t('client.nav_subscription', 'Abonnement'), icon: CreditCard, soon: true },
    { id: 'addons', label: t('client.nav_addons', 'Add-ons'), icon: Package, soon: true },
    { id: 'roles', label: t('client.nav_roles', 'Rôles & RBAC'), icon: Shield, soon: true },
    { id: 'settings', label: t('client.nav_settings', 'Paramètres'), icon: Settings, soon: true },
  ];

  const handleLogout = () => {
    logout();
    onBackToLanding();
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Client Sidebar — completely isolated from Master Admin */}
      <aside className="w-64 shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between p-4">
        <div className="space-y-5">
          {/* Org Header */}
          <div className="flex items-center gap-3 px-2 pt-1">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-purple-600 text-white flex items-center justify-center shadow-sm shadow-indigo-600/30 shrink-0">
              <Building2 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                {org?.name || 'Mon Organisation'}
              </p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 text-[10px] font-bold uppercase">
                  {org?.plan_slug || 'free'}
                </span>
                <span className="text-[10px] text-slate-400 font-mono">
                  {org?.currency || 'XOF'}
                </span>
              </div>
            </div>
          </div>

          {/* Quota Progress */}
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                {t('client.quota_label', 'Consommation mensuelle')}
              </span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {used} / {maxReq < 0 ? '∞' : maxReq}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-600 transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          {/* Navigation */}
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                    active
                      ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/25'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.soon && (
                    <span className={`text-[9px] px-1.5 py-0.5 rounded font-mono ${active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-400'}`}>
                      Lot 4
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Footer Controls */}
        <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4">
          <div className="flex items-center justify-between px-1">
            <button
              onClick={toggleLanguage}
              className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1"
            >
              <Languages className="h-4 w-4 text-indigo-500" />
              <span className="uppercase">{language}</span>
            </button>
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-slate-600" />}
            </button>
            <button
              onClick={handleLogout}
              className="p-2 rounded-xl hover:bg-red-50 dark:hover:bg-red-950/40 text-red-500"
              title={t('client.logout', 'Déconnexion')}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
          <div className="px-2">
            <p className="text-xs font-bold text-slate-800 dark:text-white truncate">{member?.full_name}</p>
            <p className="text-[11px] text-slate-400 truncate">{member?.email}</p>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-6 sm:p-8 overflow-y-auto">
        {activeTab === 'home' && (
          <div className="max-w-5xl mx-auto space-y-6">
            <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 text-xs font-bold mb-3">
                    <CheckCircle2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                    <span>{t('client.workspace_ready', 'Espace Organisation Actif')}</span>
                  </div>
                  <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
                    {t('client.welcome', 'Bienvenue')}, {member?.first_name || member?.full_name} !
                  </h1>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    {org?.name} • {org?.country} ({org?.currency}) • {t('client.role_label', 'Rôle')} : <span className="font-semibold uppercase">{member?.role}</span>
                  </p>
                </div>

                <button
                  onClick={() => setActiveTab('quick-test')}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-md shadow-indigo-600/25 transition-all"
                >
                  ⚡ {t('client.launch_quick_test', 'Lancer une analyse rapide')}
                </button>
              </div>
            </div>

            {/* KPI Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500">{t('client.kpi_plan', 'Plan actuel')}</p>
                <p className="text-xl font-extrabold text-slate-900 dark:text-white uppercase mt-1">{org?.plan_slug}</p>
                <p className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold mt-1 uppercase">{org?.status}</p>
              </div>
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500">{t('client.kpi_requests', 'Requêtes / mois')}</p>
                <p className="text-xl font-extrabold text-slate-900 dark:text-white mt-1">
                  {used} / {maxReq < 0 ? '∞' : maxReq}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">{t('client.kpi_rule', '1 analyse = 1 requête')}</p>
              </div>
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500">{t('client.kpi_apps', 'Apps autorisées')}</p>
                <p className="text-xl font-extrabold text-slate-900 dark:text-white mt-1">
                  {org?.max_apps < 0 ? '∞' : org?.max_apps}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">{t('client.kpi_members', 'Membres max')} : {org?.max_members < 0 ? '∞' : org?.max_members}</p>
              </div>
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500">{t('client.kpi_history', 'Rétention historique')}</p>
                <p className="text-xl font-extrabold text-slate-900 dark:text-white mt-1">
                  {org?.history_days < 0 ? '∞' : `${org?.history_days} j`}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">{org?.billing_cycle}</p>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'quick-test' && <QuickTest currentUser={member} />}

        {activeTab !== 'home' && activeTab !== 'quick-test' && (
          <div className="max-w-2xl mx-auto mt-12 p-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
            <Activity className="h-10 w-10 text-indigo-500 mx-auto" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {t('client.lot4_title', 'Module planifié au Lot 4')}
            </h2>
            <p className="text-xs text-slate-500">
              {t('client.lot4_desc', 'Cette section du portail client (Apps isolées, Équipe, RBAC Owner, Abonnement & Add-ons) sera connectée dès que le Master Admin (Lot 2) sera en place.')}
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
