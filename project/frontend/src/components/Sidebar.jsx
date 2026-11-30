import React, { useState, useEffect } from 'react';
import { 
  Activity, 
  Zap, 
  Layers, 
  Clock, 
  Database, 
  Building2, 
  Users, 
  CreditCard, 
  Sun, 
  Moon, 
  LogOut, 
  UserRound, 
  Languages, 
  ChevronLeft, 
  ChevronRight,
  Sparkles,
  ShieldAlert,
  Globe
} from 'lucide-react';
import { api } from '../api/client';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../i18n/LanguageContext';

export default function Sidebar({ 
  activeTab, 
  setActiveTab, 
  user, 
  onLogout,
  onGoToLanding,
  isCollapsed,
  setIsCollapsed
}) {
  const [health, setHealth] = useState(null);
  const [loadingHealth, setLoadingHealth] = useState(true);
  const { theme, toggleTheme } = useTheme();
  const { language, toggleLanguage, t } = useLanguage();

  const checkStatus = async () => {
    try {
      const data = await api.getHealth();
      setHealth(data);
    } catch {
      setHealth(null);
    } finally {
      setLoadingHealth(false);
    }
  };

  useEffect(() => {
    checkStatus();
    const interval = setInterval(checkStatus, 20000);
    return () => clearInterval(interval);
  }, []);

  const healthState = loadingHealth
    ? 'loading'
    : !health
    ? 'offline'
    : health.status === 'healthy' && health.ai_provider
    ? 'online'
    : 'degraded';

  const DOT_STYLES = {
    loading: { bg: 'bg-slate-400', ping: null },
    online: { bg: 'bg-emerald-500', ping: 'bg-emerald-400' },
    degraded: { bg: 'bg-amber-400', ping: 'bg-amber-300' },
    offline: { bg: 'bg-rose-500', ping: 'bg-rose-400' },
  };

  const statusLabel =
    healthState === 'loading'
      ? t('nav.status_checking', "Vérification des services…")
      : healthState === 'online'
      ? t('nav.status_online', 'En ligne — IA : {provider}').replace('{provider}', health.ai_provider)
      : healthState === 'degraded'
      ? t('nav.status_degraded', 'API joignable mais dégradée')
      : t('nav.status_offline', 'Serveurs injoignables');

  const dot = DOT_STYLES[healthState];

  const isSuperadmin = user?.role === 'superadmin';

  // Navigation Items Grouped
  const navSections = [
    {
      label: t('nav.section_analytics', 'Intelligence & Analyses'),
      items: [
        { id: 'overview', label: t('nav.overview', 'Vue Globale'), icon: Activity },
        { id: 'quick-test', label: t('nav.quick_test', 'Test Rapide'), icon: Zap, highlight: true },
        { id: 'analytics', label: t('nav.analytics', 'Analyse Avancée'), icon: Layers },
        { id: 'history', label: t('nav.history', 'Historique'), icon: Clock },
      ]
    },
    {
      label: t('nav.section_management', 'Plateforme & Multi-Tenant'),
      items: [
        { id: 'apps', label: t('nav.apps', 'Applications & Clés'), icon: Database },
        { id: 'organizations', label: t('nav.organizations', 'Organisations (Clients)'), icon: Building2 },
        { id: 'plans', label: t('nav.plans', 'Plans & Tarification'), icon: CreditCard },
        ...(isSuperadmin ? [{ id: 'users', label: t('nav.users', 'Gestion Admins'), icon: Users }] : []),
      ]
    }
  ];

  return (
    <aside 
      className={`h-screen sticky top-0 bg-white dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800/80 flex flex-col justify-between transition-all duration-300 z-50 select-none ${
        isCollapsed ? 'w-20' : 'w-72'
      }`}
    >
      {/* Top Header */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
        <div 
          onClick={onGoToLanding}
          className="flex items-center space-x-3 cursor-pointer overflow-hidden group" 
          title="Aller sur la Landing Page"
        >
          <div className="h-10 w-10 shrink-0 rounded-2xl bg-gradient-to-tr from-indigo-600 to-indigo-500 flex items-center justify-center text-white shadow-md shadow-indigo-600/30 group-hover:scale-105 transition-transform">
            <Activity className="h-5 w-5" />
          </div>
          {!isCollapsed && (
            <div className="overflow-hidden">
              <div className="flex items-center space-x-1.5">
                <span className="text-sm font-extrabold tracking-tight text-slate-900 dark:text-white truncate">
                  Open Analytics
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800/80 uppercase">
                  AI
                </span>
              </div>
              <span className="text-[10px] uppercase font-mono tracking-wider text-slate-400 dark:text-slate-500 font-bold block">
                Master Control
              </span>
            </div>
          )}
        </div>

        {/* Collapse Toggle */}
        <button
          onClick={() => setIsCollapsed(!isCollapsed)}
          className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
          title={isCollapsed ? "Développer le menu" : "Réduire le menu"}
        >
          {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Navigation Body */}
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6 custom-scrollbar">
        {navSections.map((section, sIdx) => (
          <div key={sIdx} className="space-y-1">
            {!isCollapsed && (
              <div className="px-3 pb-2 text-[10px] uppercase font-bold tracking-wider text-slate-400 dark:text-slate-500 font-mono">
                {section.label}
              </div>
            )}
            {section.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  title={isCollapsed ? item.label : undefined}
                  className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all group relative ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                      : item.highlight
                      ? 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 transition-transform group-hover:scale-110 ${
                    isActive ? 'text-white' : item.highlight ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400'
                  }`} />
                  
                  {!isCollapsed && (
                    <span className="truncate flex-1 text-left">{item.label}</span>
                  )}

                  {item.highlight && !isCollapsed && (
                    <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded font-bold ${
                      isActive ? 'bg-indigo-700 text-indigo-100' : 'bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400'
                    }`}>
                      DEMO
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {/* Bottom Section: System info, Theme, Language & User */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800/80 space-y-3 bg-slate-50/50 dark:bg-slate-900/40">
        {/* Quick External Actions */}
        <div className={`flex items-center ${isCollapsed ? 'flex-col space-y-2' : 'justify-between space-x-1'}`}>
          {/* Landing Link */}
          <button
            onClick={onGoToLanding}
            className="p-2 rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 text-xs font-semibold flex items-center space-x-1.5 transition-colors"
            title="Consulter la Landing Page publique"
          >
            <Globe className="h-4 w-4 text-indigo-500" />
            {!isCollapsed && <span className="text-[11px]">{t('nav.landing', 'Site Public')}</span>}
          </button>

          <div className="flex items-center space-x-1">
            {/* Language Switcher */}
            <button
              onClick={toggleLanguage}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 text-xs font-semibold flex items-center space-x-1 transition-colors"
              title={language === 'fr' ? 'Switch to English' : 'Passer en Français'}
            >
              <Languages className="h-4 w-4 text-indigo-500" />
              {!isCollapsed && <span className="uppercase font-mono text-[10px] font-bold">{language}</span>}
            </button>

            {/* Theme Switcher */}
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
              title={theme === 'dark' ? t('nav.theme_light', 'Mode clair') : t('nav.theme_dark', 'Mode sombre')}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-slate-600" />}
            </button>
          </div>
        </div>

        {/* Live Service Status */}
        <div 
          onClick={checkStatus}
          className={`flex items-center ${isCollapsed ? 'justify-center' : 'space-x-2'} px-2 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer hover:border-indigo-400 dark:hover:border-indigo-600 transition-colors`}
          title={statusLabel}
        >
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            {dot.ping && (
              <span className={`absolute inline-flex h-full w-full rounded-full ${dot.ping} animate-ping opacity-75`} />
            )}
            <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${dot.bg}`} />
          </span>
          {!isCollapsed && (
            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
              {healthState === 'online' ? `API IA: ${health?.ai_provider || 'Groq'}` : statusLabel}
            </span>
          )}
        </div>

        {/* User Profile Card */}
        {user && (
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center space-x-2.5 overflow-hidden">
              <div className="h-8 w-8 shrink-0 rounded-full bg-indigo-50 dark:bg-indigo-950/80 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400 font-bold text-xs">
                {user.username ? user.username.slice(0, 2).toUpperCase() : <UserRound className="h-4 w-4" />}
              </div>
              {!isCollapsed && (
                <div className="overflow-hidden">
                  <span className="text-xs font-bold text-slate-900 dark:text-white truncate block">
                    {user.username}
                  </span>
                  <span className="text-[10px] text-indigo-600 dark:text-indigo-400 uppercase font-mono tracking-wider font-semibold block">
                    {user.role || 'Admin'}
                  </span>
                </div>
              )}
            </div>

            <button
              onClick={onLogout}
              className="p-1.5 rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
              title={t('nav.logout_tooltip', 'Déconnexion')}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
