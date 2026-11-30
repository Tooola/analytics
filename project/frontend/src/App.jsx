import React, { useState, useEffect } from 'react';
import Sidebar from './components/Sidebar';
import LandingPage from './pages/LandingPage';
import QuickTest from './pages/QuickTest';
import Analytics from './pages/Analytics';
import History from './pages/History';
import AppsManager from './pages/AppsManager';
import UsersManager from './pages/UsersManager';
import Login from './pages/Login';
import ClientLogin from './pages/client/ClientLogin';
import ClientRegister from './pages/client/ClientRegister';
import { ThemeProvider } from './context/ThemeContext';
import { LanguageProvider, useLanguage } from './i18n/LanguageContext';
import { api, getAuthToken, clearAuthToken } from './api/client';

function AppContent() {
  const [authed, setAuthed] = useState(() => !!getAuthToken());
  const [viewMode, setViewMode] = useState(() => (getAuthToken() ? 'dashboard' : 'landing'));
  const [activeTab, setActiveTab] = useState('quick-test');
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [user, setUser] = useState(null);
  const [selectedPlan, setSelectedPlan] = useState('free'); // plan pré-sélectionné pour l'inscription client
  const { t } = useLanguage();

  useEffect(() => {
    const onUnauthorized = () => {
      clearAuthToken();
      setAuthed(false);
      setUser(null);
      setViewMode('landing');
    };
    window.addEventListener('oak:unauthorized', onUnauthorized);
    return () => window.removeEventListener('oak:unauthorized', onUnauthorized);
  }, []);

  useEffect(() => {
    if (!authed) return;
    let cancelled = false;
    api
      .me()
      .then((me) => {
        if (!cancelled) setUser(me);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authed]);

  const handleLogin = async (me) => {
    setAuthed(true);
    setUser(me);
    setViewMode('dashboard');
    setActiveTab('quick-test');
    try {
      const fullMe = await api.me();
      if (fullMe) setUser(fullMe);
    } catch {
      /* ignore */
    }
  };

  const handleLogout = () => {
    clearAuthToken();
    setAuthed(false);
    setUser(null);
    setViewMode('landing');
    setActiveTab('quick-test');
  };

  // 1. Landing Page (Public visitor view)
  if (viewMode === 'landing') {
    return (
      <LandingPage
        onGoToLogin={() => setViewMode('client-login')}
        onGoToRegister={(plan = 'free') => { setSelectedPlan(plan); setViewMode('client-register'); }}
        onGoToQuickTest={() => {
          setViewMode('dashboard');
          setActiveTab('quick-test');
        }}
      />
    );
  }

  // 2. Client Login
  if (viewMode === 'client-login') {
    return (
      <ClientLogin
        onBackToLanding={() => setViewMode('landing')}
        onGoToRegister={() => setViewMode('client-register')}
        onLoginSuccess={(_token, _org) => {
          // TODO Phase 2D: rediriger vers le dashboard client
          // Pour l'instant on affiche le dashboard master en attendant
          setViewMode('dashboard');
          setActiveTab('quick-test');
        }}
      />
    );
  }

  // 3. Client Register
  if (viewMode === 'client-register') {
    return (
      <ClientRegister
        onBackToLanding={() => setViewMode('landing')}
        onGoToLogin={() => setViewMode('client-login')}
        defaultPlan={selectedPlan}
        onRegisterSuccess={(_token, _org) => {
          // TODO Phase 2D: rediriger vers le dashboard client
          setViewMode('dashboard');
          setActiveTab('quick-test');
        }}
      />
    );
  }

  // 2. Login view (if user explicitly navigated to login or unauthenticated)
  if (!authed && (viewMode === 'login' || activeTab !== 'quick-test')) {
    return (
      <Login 
        onLogin={handleLogin} 
        onBackToLanding={() => setViewMode('landing')} 
      />
    );
  }

  // 3. Admin Dashboard (Vertical Sidebar Layout with 100% verified tabs)
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-row font-sans selection:bg-indigo-500 selection:text-white transition-colors">
      {/* Vertical Sidebar */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        user={user}
        onLogout={handleLogout}
        onGoToLanding={() => setViewMode('landing')}
        isCollapsed={isCollapsed}
        setIsCollapsed={setIsCollapsed}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto min-h-screen">
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {activeTab === 'quick-test' && <QuickTest currentUser={user} />}
          {activeTab === 'analytics' && <Analytics currentUser={user} />}
          {activeTab === 'history' && <History currentUser={user} />}
          {activeTab === 'apps' && <AppsManager />}
          {activeTab === 'users' && <UsersManager currentUser={user} />}
        </main>

        <footer className="border-t border-slate-200 dark:border-slate-900 bg-white/60 dark:bg-slate-950/60 py-4 px-8 text-xs text-slate-400 font-mono flex items-center justify-between transition-colors">
          <p>{t('footer.text', "Open Analytics AI • Moteur Centralisé d'Analyses Décisionnelles • Production Ready")}</p>
          <div className="flex items-center space-x-4">
            <button 
              onClick={() => setViewMode('landing')} 
              className="hover:text-indigo-500 transition-colors"
            >
              Site Public
            </button>
            <span>v1.0.0</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <AppContent />
      </LanguageProvider>
    </ThemeProvider>
  );
}
