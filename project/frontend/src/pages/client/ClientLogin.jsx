import React, { useState } from 'react';
import { Activity, Eye, EyeOff, ArrowLeft, Lock, Mail } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { useTheme } from '../../context/ThemeContext';

/**
 * ClientLogin — Page de connexion de l'espace client (organisations abonnées).
 * Distincte du Login Master Admin. JWT retourné = oak_client_token.
 *
 * Props:
 *   onBackToLanding  () => void   — retour à la landing page
 *   onGoToRegister   () => void   — vers page d'inscription
 *   onLoginSuccess   (token, org) => void — callback après connexion réussie
 */
export default function ClientLogin({ onBackToLanding, onGoToRegister, onLoginSuccess }) {
  const { t } = useLanguage();
  const { theme } = useTheme();

  const [form, setForm] = useState({ email: '', password: '' });
  const [showPwd, setShowPwd] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.email || !form.password) {
      setError(t('client_login.err_required', 'Veuillez saisir votre email et votre mot de passe.'));
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/v1/client/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: form.email, password: form.password }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) setError(t('client_login.err_unauthorized', 'Email ou mot de passe incorrect.'));
        else if (res.status === 429) setError(t('client_login.err_rate_limit', 'Trop de tentatives. Réessayez dans quelques minutes.'));
        else setError(data.detail || t('client_login.err_generic', 'Erreur de connexion.'));
      } else {
        // Stocker le token client (séparé du master)
        localStorage.setItem('oak_client_token', data.access_token);
        if (onLoginSuccess) onLoginSuccess(data.access_token, data.org);
      }
    } catch {
      setError(t('client_login.err_network', 'Impossible de joindre le serveur.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-950 dark:to-slate-900 flex flex-col">
      {/* Navbar minimaliste */}
      <nav className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80 backdrop-blur-sm">
        <button
          onClick={onBackToLanding}
          className="flex items-center gap-2 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('client_login.back', 'Retour au site')}
        </button>
        <div className="flex items-center gap-2">
          <Activity className="h-5 w-5 text-indigo-600" />
          <span className="font-bold text-slate-800 dark:text-white text-sm">Open Analytics AI</span>
        </div>
        <div className="w-24" /> {/* spacer */}
      </nav>

      {/* Formulaire centré */}
      <div className="flex-1 flex items-center justify-center px-4 py-16">
        <div className="w-full max-w-md">
          {/* Header */}
          <div className="text-center mb-8">
            <div className="inline-flex items-center justify-center h-14 w-14 rounded-2xl bg-indigo-600 text-white mb-4 shadow-lg shadow-indigo-600/30">
              <Lock className="h-6 w-6" />
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {t('client_login.title', 'Connexion à votre espace')}
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {t('client_login.subtitle', 'Accédez à votre tableau de bord analytique')}
            </p>
          </div>

          {/* Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 shadow-xl">
            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-xs font-medium">
                  {error}
                </div>
              )}

              {/* Email */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('client_login.email', 'Email professionnel')}
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="email"
                    required
                    value={form.email}
                    onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                    placeholder="vous@entreprise.com"
                    autoComplete="email"
                  />
                </div>
              </div>

              {/* Password */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('client_login.password', 'Mot de passe')}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type={showPwd ? 'text' : 'password'}
                    required
                    value={form.password}
                    onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
                    className="w-full pl-10 pr-12 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                    placeholder="••••••••"
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd(v => !v)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                  >
                    {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {/* Forgot password (placeholder) */}
              <div className="text-right">
                <button type="button" className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline">
                  {t('client_login.forgot_pwd', 'Mot de passe oublié ?')}
                </button>
              </div>

              {/* Submit */}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-sm shadow-lg shadow-indigo-600/30 transition-all hover:scale-[1.01]"
              >
                {loading
                  ? t('client_login.submitting', 'Connexion...')
                  : t('client_login.submit', 'Se connecter')}
              </button>
            </form>

            {/* Lien vers inscription */}
            <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('client_login.no_account', "Pas encore de compte ?")}{' '}
              <button
                onClick={onGoToRegister}
                className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline"
              >
                {t('client_login.go_register', "Créer un espace entreprise")}
              </button>
            </p>
          </div>

          {/* Badge sécurité */}
          <p className="mt-6 text-center text-[11px] text-slate-400 font-mono">
            🔒 {t('client_login.security_note', 'Connexion chiffrée TLS • Token JWT isolé par organisation')}
          </p>
        </div>
      </div>
    </div>
  );
}
