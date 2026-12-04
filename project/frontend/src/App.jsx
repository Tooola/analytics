import React, { Suspense, lazy, useState, useEffect } from 'react';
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
import QuickTest from './pages/QuickTest';
import Analytics from './pages/Analytics';
import History from './pages/History';
import AppsManager from './pages/AppsManager';
import UsersManager from './pages/UsersManager';
import Login from './pages/Login';
import ClientLogin from './pages/client/ClientLogin';
import { ClientAuthProvider, useClientAuth } from './portals/client/ClientAuthContext';

const ClientRegisterWizard = lazy(() => import('./portals/client/pages/ClientRegisterWizard'));
const ClientOnboardingWizard = lazy(() => import('./portals/client/pages/ClientOnboardingWizard'));
const ClientInvitationAccept = lazy(() => import('./portals/client/pages/ClientInvitationAccept'));
const ClientSetupPassword = lazy(() => import('./portals/client/pages/ClientSetupPassword'));
const ClientPortalShell = lazy(() => import('./portals/client/ClientPortalShell'));
const MasterPortalShell = lazy(() => import('./portals/master/MasterPortalShell'));
import { ThemeProvider } from './context/ThemeContext';
import { LanguageProvider, useLanguage } from './i18n/LanguageContext';
import { ConfirmProvider } from './shared/components/ConfirmDialog';
import { ToastProvider } from './shared/components/ToastProvider';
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

function ClientPortalGuard({ children }) {
  const { token, org, member, loading } = useClientAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-xs text-slate-400">
        Chargement de votre espace...
      </div>
    );
  }
  if (!token) return <Navigate to="/app/login" replace />;
  if (member && !member.email_verified) return <Navigate to="/app/verify-otp" replace />;
  if (org && !org.onboarding_completed) return <Navigate to="/app/onboarding" replace />;
  return children;
}

function ClientOnboardingGuard({ children }) {
  const { token, org, member, loading } = useClientAuth();
  if (loading) return null;
  if (!token) return <Navigate to="/app/login" replace />;
  if (member && !member.email_verified) return <Navigate to="/app/verify-otp" replace />;
  if (org && org.onboarding_completed) return <Navigate to="/app" replace />;
  return children;
}

function AppRoutes() {
  const navigate = useNavigate();
  const location = useLocation();
  const { token: clientToken, org: clientOrg } = useClientAuth();

  const [masterAuthed, setMasterAuthed] = useState(() => !!getAuthToken());
  const [masterUser, setMasterUser] = useState(null);
  const [pendingOtpEmail, setPendingOtpEmail] = useState('');
  // 'login' when the OTP step was reached from the sign-in form,
  // 'register' when it follows the registration wizard.
  const [otpFlow, setOtpFlow] = useState('register');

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
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-xs text-slate-400">
          Chargement...
        </div>
      }
    >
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
                sessionStorage.removeItem('oak_intended_cycle');
                navigate('/app/register');
              }
            }}
          />
        }
      />

      {/* PORTAIL 2 — CLIENT AUTH, OTP, ONBOARDING & PORTAL */}
      <Route
        path="/app/login"
        element={
          clientToken && clientOrg?.onboarding_completed ? (
            <Navigate to="/app" replace />
          ) : (
            <ClientLogin
              onBackToLanding={() => navigate('/')}
              onGoToRegister={() => {
                setOtpFlow('register');
                navigate('/app/register');
              }}
              onRequiresOtp={(email) => {
                setPendingOtpEmail(email);
                setOtpFlow('login');
                navigate('/app/verify-otp');
              }}
              onLoginSuccess={(data) => {
                if (data?.org?.onboarding_completed) navigate('/app', { replace: true });
                else navigate('/app/onboarding', { replace: true });
              }}
            />
          )
        }
      />

      <Route
        path="/app/register"
        element={
          <ClientRegisterWizard
            initialStep={1}
            defaultPlan={queryPlan}
            defaultCycle={queryCycle}
            onBackToLanding={() => navigate('/')}
            onGoToLogin={() => navigate('/app/login')}
            onVerifiedNavigate={(data) => {
              if (data?.org?.onboarding_completed) navigate('/app', { replace: true });
              else navigate('/app/onboarding', { replace: true });
            }}
          />
        }
      />

      <Route
        path="/app/verify-otp"
        element={
          <ClientRegisterWizard
            initialStep={3}
            initialOtpEmail={pendingOtpEmail}
            mode={otpFlow}
            defaultPlan={queryPlan}
            defaultCycle={queryCycle}
            onBackToLanding={() => navigate('/')}
            onGoToLogin={() => navigate('/app/login')}
            onVerifiedNavigate={(data) => {
              if (data?.org?.onboarding_completed) navigate('/app', { replace: true });
              else navigate('/app/onboarding', { replace: true });
            }}
          />
        }
      />

      <Route
        path="/app/accept-invitation"
        element={<ClientInvitationAccept />}
      />

      <Route
        path="/app/setup-password"
        element={<ClientSetupPassword />}
      />

      <Route
        path="/app/onboarding"
        element={
          <ClientOnboardingGuard>
            <ClientOnboardingWizard
              onBackToLanding={() => navigate('/')}
              onCompleted={() => navigate('/app', { replace: true })}
            />
          </ClientOnboardingGuard>
        }
      />

      <Route
        path="/app/*"
        element={
          <ClientPortalGuard>
            <ClientPortalShell onBackToLanding={() => navigate('/')} />
          </ClientPortalGuard>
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
            <MasterPortalShell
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
    </Suspense>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <ClientAuthProvider>
          <BrowserRouter>
            <ToastProvider>
              <ConfirmProvider>
                <AppRoutes />
              </ConfirmProvider>
            </ToastProvider>
          </BrowserRouter>
        </ClientAuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}
