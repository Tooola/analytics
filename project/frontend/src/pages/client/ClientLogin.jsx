import React, { useEffect, useState } from 'react';
import { Activity, Eye, EyeOff, ArrowLeft, Lock, Mail, KeyRound, CheckCircle2 } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { clientApi } from '../../portals/client/clientApi';
import { useClientAuth } from '../../portals/client/ClientAuthContext';

const SPECIAL_RE = /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>/?`~]/;

export default function ClientLogin({ onBackToLanding, onGoToRegister, onLoginSuccess, onRequiresOtp }) {
  const { language, t } = useLanguage();
  const { applyAuthData } = useClientAuth();

  const [mode, setMode] = useState('login'); // 'login' | 'forgot_email' | 'forgot_reset'
  const [form, setForm] = useState({ email: '', password: '' });
  const [resetEmail, setResetEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpExpiresIn, setOtpExpiresIn] = useState(600);
  const [resendCooldown, setResendCooldown] = useState(60);
  const [showPwd, setShowPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (mode !== 'forgot_reset') return undefined;
    const timer = window.setInterval(() => {
      setOtpExpiresIn((v) => Math.max(0, v - 1));
      setResendCooldown((v) => Math.max(0, v - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [mode]);

  const formatTimer = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!form.email || !form.password) {
      setError(t('client_login.err_required', 'Veuillez saisir votre email et votre mot de passe.'));
      return;
    }
    setLoading(true);
    try {
      const data = await clientApi.login(form.email.trim().toLowerCase(), form.password, language);
      if (data.requires_otp) {
        if (onRequiresOtp) onRequiresOtp(data.email, data);
        return;
      }
      applyAuthData(data);
      if (onLoginSuccess) onLoginSuccess(data);
    } catch (err) {
      if (err.status === 401) setError(t('client_login.err_unauthorized', 'Email ou mot de passe incorrect.'));
      else if (err.status === 429) setError(t('client_login.err_rate_limit', 'Trop de tentatives. Réessayez dans quelques minutes.'));
      else setError(err.message || t('client_login.err_generic', 'Erreur de connexion.'));
    } finally {
      setLoading(false);
    }
  };

  const handleRequestReset = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const normalized = resetEmail.trim().toLowerCase();
    if (!normalized) {
      setError(t('client_login.err_email_required', 'Veuillez saisir votre adresse email.'));
      return;
    }
    setLoading(true);
    try {
      const data = await clientApi.forgotPassword(normalized, language);
      setOtpExpiresIn(data.otp_expires_in || 600);
      setResendCooldown(data.resend_cooldown || 60);
      setOtpCode('');
      setNewPassword('');
      setConfirmPassword('');
      setMode('forgot_reset');
    } catch (err) {
      setError(err.message || t('client_login.err_generic', 'Erreur lors de la demande.'));
    } finally {
      setLoading(false);
    }
  };

  const handleResendReset = async () => {
    if (resendCooldown > 0) return;
    setError('');
    setLoading(true);
    try {
      const data = await clientApi.forgotPassword(resetEmail.trim().toLowerCase(), language);
      setOtpExpiresIn(data.otp_expires_in || 600);
      setResendCooldown(data.resend_cooldown || 60);
      setOtpCode('');
    } catch (err) {
      setError(err.message || t('client_login.err_generic', 'Impossible de renvoyer le code.'));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmReset = async (e) => {
    e.preventDefault();
    setError('');
    if (!/^\d{6}$/.test(otpCode)) {
      setError(t('client_login.err_otp_length', 'Saisissez le code à 6 chiffres reçu par email.'));
      return;
    }
    if (
      newPassword.length < 8 ||
      !/[a-z]/.test(newPassword) ||
      !/[A-Z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword) ||
      !SPECIAL_RE.test(newPassword)
    ) {
      setError(
        t(
          'client_login.err_pwd_policy',
          'Le mot de passe doit contenir au moins 8 caractères, une minuscule, une majuscule, un chiffre et un caractère spécial.'
        )
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('client_login.err_pwd_mismatch', 'Les deux mots de passe ne correspondent pas.'));
      return;
    }
    setLoading(true);
    try {
      const normalized = resetEmail.trim().toLowerCase();
      await clientApi.resetPassword({
        email: normalized,
        code: otpCode,
        new_password: newPassword,
      });
      setForm({ email: normalized, password: '' });
      setOtpCode('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice(
        t(
          'client_login.reset_success',
          'Mot de passe mis à jour avec succès. Connectez-vous avec votre nouveau mot de passe.'
        )
      );
      setMode('login');
    } catch (err) {
      setError(err.message || t('client_login.err_reset', 'Code invalide ou expiré.'));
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
              {mode === 'login' ? <Lock className="h-6 w-6" /> : <KeyRound className="h-6 w-6" />}
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {mode === 'login'
                ? t('client_login.title', 'Connexion à votre espace')
                : mode === 'forgot_email'
                ? t('client_login.forgot_title', 'Mot de passe oublié')
                : t('client_login.reset_title', 'Nouveau mot de passe')}
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {mode === 'login'
                ? t('client_login.subtitle', 'Accédez à votre tableau de bord analytique')
                : mode === 'forgot_email'
                ? t('client_login.forgot_subtitle', 'Recevez un code de vérification à 6 chiffres par email')
                : t('client_login.reset_subtitle', 'Saisissez le code reçu et choisissez un nouveau mot de passe')}
            </p>
          </div>

          {/* Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 shadow-xl">
            {mode === 'login' && (
            <form onSubmit={handleSubmit} className="space-y-5">
              {notice && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-medium flex items-start gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{notice}</span>
                </div>
              )}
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

              {/* Forgot password */}
              <div className="text-right">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setNotice('');
                    setResetEmail(form.email);
                    setMode('forgot_email');
                  }}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
                >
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
            )}

            {mode === 'forgot_email' && (
            <form onSubmit={handleRequestReset} className="space-y-5">
              {error && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-xs font-medium">
                  {error}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('client_login.email', 'Email professionnel')}
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="email"
                    required
                    autoFocus
                    value={resetEmail}
                    onChange={e => setResetEmail(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                    placeholder="vous@entreprise.com"
                    autoComplete="email"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-sm shadow-lg shadow-indigo-600/30 transition-all"
              >
                {loading
                  ? t('client_login.sending_code', 'Envoi en cours...')
                  : t('client_login.send_reset_code', 'Envoyer le code de réinitialisation')}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setError('');
                  setMode('login');
                }}
                className="w-full text-xs text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 font-medium"
              >
                {t('client_login.back_to_login', '← Retour à la connexion')}
              </button>
            </form>
            )}

            {mode === 'forgot_reset' && (
            <form onSubmit={handleConfirmReset} className="space-y-4">
              <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-700 dark:text-indigo-300">
                {t('client_login.reset_code_sent', 'Un code à 6 chiffres a été envoyé à')} <strong>{resetEmail}</strong>
              </div>
              {error && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-xs font-medium">
                  {error}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('client_login.otp_label', 'Code de vérification')}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={6}
                  value={otpCode}
                  onChange={e => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center text-lg font-mono tracking-[0.4em] text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <div className="flex justify-between mt-1.5 text-[11px] text-slate-500">
                  <span>{t('client_login.otp_expires', 'Expiration')} {formatTimer(otpExpiresIn)}</span>
                  <button
                    type="button"
                    disabled={loading || resendCooldown > 0}
                    onClick={handleResendReset}
                    className="font-semibold text-indigo-600 dark:text-indigo-400 disabled:text-slate-400"
                  >
                    {resendCooldown > 0
                      ? `${t('client_login.otp_resend_in', 'Renvoyer dans')} ${formatTimer(resendCooldown)}`
                      : t('client_login.otp_resend', 'Renvoyer le code')}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('client_login.new_password', 'Nouveau mot de passe')}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type={showNewPwd ? 'text' : 'password'}
                    required
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    className="w-full pl-10 pr-12 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                    placeholder="••••••••••••"
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPwd(v => !v)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                  >
                    {showNewPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {t('client_login.pwd_hint', 'Min. 8 car., 1 minuscule, 1 majuscule, 1 chiffre, 1 caractère spécial')}
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('client_login.confirm_password', 'Confirmer le mot de passe')}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type={showNewPwd ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                    placeholder="••••••••••••"
                    autoComplete="new-password"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading || otpCode.length !== 6}
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-sm shadow-lg shadow-indigo-600/30 transition-all"
              >
                {loading
                  ? t('client_login.resetting', 'Réinitialisation...')
                  : t('client_login.reset_submit', 'Réinitialiser le mot de passe')}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setError('');
                  setMode('forgot_email');
                }}
                className="w-full text-xs text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 font-medium"
              >
                {t('client_login.change_email', '← Modifier l’adresse email')}
              </button>
            </form>
            )}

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
