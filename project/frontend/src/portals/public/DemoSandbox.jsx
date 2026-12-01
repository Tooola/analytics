import React from 'react';
import { Activity, ArrowLeft, Languages, Moon, Sun, Sparkles } from 'lucide-react';
import QuickTest from '../../pages/QuickTest';
import { useLanguage } from '../../i18n/LanguageContext';
import { useTheme } from '../../context/ThemeContext';

/**
 * DemoSandbox (/demo) — Standalone QuickTest page for public visitors.
 * Deliberately renders ZERO Sidebar and ZERO admin/dashboard navigation.
 */
export default function DemoSandbox({ onBackToLanding, onGoToRegister, onGoToLogin }) {
  const { language, toggleLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col transition-colors">
      {/* Minimal Public Demo Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <button
              onClick={onBackToLanding}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-indigo-400 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t('demo.back_to_site', 'Retour au site')}</span>
            </button>

            <div className="hidden sm:flex items-center gap-2">
              <div className="h-8 w-8 rounded-xl bg-gradient-to-tr from-indigo-600 to-indigo-500 flex items-center justify-center text-white shadow-sm">
                <Activity className="h-4 w-4" />
              </div>
              <span className="font-extrabold text-sm tracking-tight text-slate-900 dark:text-white">
                Open Analytics AI
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800">
                <Sparkles className="h-3 w-3" />
                {t('demo.badge', 'Démo Interactive')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={toggleLanguage}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold flex items-center gap-1 transition-colors"
              title={language === 'fr' ? 'Switch to English' : 'Passer en Français'}
            >
              <Languages className="h-4 w-4 text-indigo-500" />
              <span className="uppercase font-mono text-[11px] font-bold">{language}</span>
            </button>

            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-slate-600" />}
            </button>

            <button
              onClick={onGoToLogin}
              className="hidden sm:inline-flex px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-slate-300 transition-colors"
            >
              {t('landing.nav_login', 'Se connecter')}
            </button>

            <button
              onClick={onGoToRegister}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-md shadow-indigo-600/25 transition-all"
            >
              {t('demo.create_account', 'Créer un compte')}
            </button>
          </div>
        </div>
      </header>

      {/* QuickTest Alone — No Sidebar, No Other Tabs */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <QuickTest currentUser={null} />
      </main>
    </div>
  );
}
