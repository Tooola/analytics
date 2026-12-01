import React, { useState, useEffect } from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useLocation,
} from 'react-router-dom';
import Sidebar from './components/Sidebar';
import LandingPage from './pages/LandingPage';
import DemoSandbox from './portals/public/DemoSandbox';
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

/**
 * Legacy Operator / Master Dashboard shell (preserved intact until Lot 2 splits /master/*).
 */
function MasterDashboardShell({ user, onLogout, onGoToLanding }) {
  const [activeTab, setActiveTab] = useState('quick-test');
  const [isCollapsed, setIsCollapsed] = useState(false);
  const { t } = useLanguage();

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-row font-sans selection:bg-indigo-500 selection:text-white transition-colors">
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        user={user}
        onLogout={onLogout}
        onGoToLanding={onGoToLanding}
        isCollapsed={isCollapsed}
        setIsCollapsed={setIsCollapsed}
      />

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
            <button onClick={onGoToLanding} className="hover:text-indigo-500 transition-colors">
              Site Public
            </button>
            <span>v1.0.0</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

function AppRoutes() {
  const navigate = useNavigate();
  const location = useLocation();
  const [masterAuthed, setMasterAuthed] = useState(() => !!getAuthToken());
  const [masterUser, setMasterUser] = useState(null);

  useEffect(() => {
    const onUnauthorized = () => {
      clearAuthToken();
      setMasterAuthed(false);
      setMasterUser(null);
      if (location.pathname.startsWith('/master')) {
        navigate('/master/login', { replace: true });
      }
    };
    window.addEventListener('oak:unauthorized', onUnauthorized);
    return () => window.removeEventListener('oak:unauthorized', onUnauthorized);
  }, [location.pathname, navigate]);

  useEffect(() => {
    if (!masterAuthed) return;
    let cancelled = false;
    api
      .me()
      .then((me) => {
        if (!cancelled) setMasterUser(me);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [masterAuthed]);

  const handleMasterLogin = async (me) => {
    setMasterAuthed(true);
    setMasterUser(me);
    navigate('/master', { replace: true });
    try {
      const fullMe = await api.me();
      if (fullMe) setMasterUser(fullMe);
    } catch {
      /* ignore */
    }
  };

  const handleMasterLogout = () => {
    clearAuthToken();
    setMasterAuthed(false);
    setMasterUser(null);
    navigate('/', { replace: true });
  };

  const searchParams = new URLSearchParams(location.search);
  const queryPlan = searchParams.get('plan') || sessionStorage.getItem('oak_intended_plan') || '';
  const queryCycle = searchParams.get('cycle') || sessionStorage.getItem('oak_intended_cycle') || 'monthly';

  return (
    <Routes>
      {/* PORTAIL 1 — PUBLIC */}
      <Route
        path="/"
        element={
          <LandingPage
            onGoToLogin={() => navigate('/app/login')}
            onGoToRegister={(plan = '', cycle = 'monthly') => {
              if (plan) {
                sessionStorage.setItem('oak_intended_plan', plan);
                sessionStorage.setItem('oak_intended_cycle', cycle);
                navigate(`/app/register?plan=${encodeURIComponent(plan)}&cycle=${encodeURIComponent(cycle)}`);
              } else {
                sessionStorage.removeItem('oak_intended_plan');
                navigate('/app/register');
              }
            }}
            onGoToQuickTest={() => navigate('/demo')}
          />
        }
      />

      {/* Démo isolée — QuickTest SEUL, ZÉRO Sidebar */}
      <Route
        path="/demo"
        element={
          <DemoSandbox
            onBackToLanding={() => navigate('/')}
            onGoToLogin={() => navigate('/app/login')}
            onGoToRegister={() => navigate('/app/register')}
          />
        }
      />

      {/* PORTAIL 2 — CLIENT AUTH & ONBOARDING (Lot 3 enrichira ces pages) */}
      <Route
        path="/app/login"
        element={
          <ClientLogin
            onBackToLanding={() => navigate('/')}
            onGoToRegister={() => navigate('/app/register')}
            onLoginSuccess={() => navigate('/app')}
          />
        }
      />
      <Route
        path="/app/register"
        element={
          <ClientRegister
            onBackToLanding={() => navigate('/')}
            onGoToLogin={() => navigate('/app/login')}
            defaultPlan={queryPlan || 'free'}
            defaultCycle={queryCycle}
            onRegisterSuccess={() => navigate('/app')}
          />
        }
      />

      {/* PORTAIL 3 — MASTER ADMIN (ITTIQ Interne) */}
      <Route
        path="/master/login"
        element={
          masterAuthed ? (
            <Navigate to="/master" replace />
          ) : (
            <Login
              onLogin={handleMasterLogin}
              onBackToLanding={() => navigate('/')}
            />
          )
        }
      />
      <Route
        path="/master/*"
        element={
          masterAuthed ? (
            <MasterDashboardShell
              user={masterUser}
              onLogout={handleMasterLogout}
              onGoToLanding={() => navigate('/')}
            />
          ) : (
            <Navigate to="/master/login" replace />
          )
        }
      />

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </LanguageProvider>
    </ThemeProvider>
  );
}
