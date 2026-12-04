import React, { useEffect, useState } from 'react';
import { Activity, LogIn, AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { api, setAuthToken } from '../api/client';
import { useLanguage } from '../i18n/LanguageContext';

export default function Login({ onLogin, onBackToLanding }) {
  const { t } = useLanguage();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [step, setStep] = useState('credentials');
  const [otpExpiresIn, setOtpExpiresIn] = useState(600);
  const [resendCooldown, setResendCooldown] = useState(60);
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (step !== 'otp' && step !== 'forgot_reset') return undefined;
    const timer = window.setInterval(() => {
      setOtpExpiresIn((value) => Math.max(0, value - 1));
      setResendCooldown((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  const formatTimer = (seconds) =>
    `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email || !password) {
      setError(t('login.err_required', 'Veuillez renseigner votre e-mail et votre mot de passe.'));
      return;
    }
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const data = await api.login({ email, password });
      setOtpExpiresIn(data.otp_expires_in || 600);
      setResendCooldown(data.resend_cooldown || 60);
      setOtpCode('');
      setStep('otp');
    } catch (err) {
      if (err.isNetworkError) {
        setError(err.message);
      } else if (err.status === 401) {
        setError(t('login.err_unauthorized', 'E-mail ou mot de passe invalide. Réessayez.'));
      } else if (err.status === 429) {
        setError(t('login.err_rate_limit', 'Trop de tentatives — patientez une minute avant de réessayer.'));
      } else {
        setError(t('login.err_generic', 'Erreur de connexion : {msg}').replace('{msg}', err.message));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(otpCode)) {
      setError(t('login.err_otp_length', 'Saisissez le code à 6 chiffres reçu par e-mail.'));
      return;
    }
    setError('');
    setLoading(true);
    try {
      const data = await api.verifyDashboardOtp({ email, code: otpCode });
      setAuthToken(data.access_token);
      onLogin({ id: data.username, username: data.username, role: data.role || 'superadmin' });
    } catch (err) {
      if (err.status === 429) {
        setError(t('login.err_otp_attempts', 'Trop de tentatives. Demandez un nouveau code.'));
      } else {
        setError(err.message || t('login.err_otp_invalid', 'Code invalide ou expiré.'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0) return;
    setError('');
    setLoading(true);
    try {
      const data = await api.resendDashboardOtp(email);
      setOtpExpiresIn(data.otp_expires_in || 600);
      setResendCooldown(data.resend_cooldown || 60);
      setOtpCode('');
    } catch (err) {
      setError(err.message || t('login.err_resend', 'Impossible de renvoyer le code.'));
    } finally {
      setLoading(false);
    }
  };

  const handleRequestReset = async (e) => {
    e.preventDefault();
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      setError(t('login.err_email_required', 'Veuillez renseigner votre adresse e-mail.'));
      return;
    }
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const data = await api.forgotPassword(normalized);
      setOtpExpiresIn(data.otp_expires_in || 600);
      setResendCooldown(data.resend_cooldown || 60);
      setOtpCode('');
      setNewPassword('');
      setConfirmPassword('');
      setStep('forgot_reset');
    } catch (err) {
      if (err.status === 429) {
        setError(t('login.err_rate_limit', 'Trop de tentatives — patientez une minute avant de réessayer.'));
      } else {
        setError(err.message || t('login.err_resend', 'Impossible d’envoyer le code.'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendReset = async () => {
    if (resendCooldown > 0) return;
    setError('');
    setLoading(true);
    try {
      const data = await api.forgotPassword(email.trim().toLowerCase());
      setOtpExpiresIn(data.otp_expires_in || 600);
      setResendCooldown(data.resend_cooldown || 60);
      setOtpCode('');
    } catch (err) {
      setError(err.message || t('login.err_resend', 'Impossible de renvoyer le code.'));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmReset = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(otpCode)) {
      setError(t('login.err_otp_length', 'Saisissez le code à 6 chiffres reçu par e-mail.'));
      return;
    }
    if (newPassword.length < 8) {
      setError(t('login.err_pwd_min', 'Le nouveau mot de passe doit contenir au moins 8 caractères.'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('login.err_pwd_mismatch', 'Les deux mots de passe ne correspondent pas.'));
      return;
    }
    setError('');
    setLoading(true);
    try {
      await api.resetPassword({
        email: email.trim().toLowerCase(),
        code: otpCode,
        new_password: newPassword,
      });
      setPassword('');
      setOtpCode('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice(
        t('login.reset_success', 'Mot de passe mis à jour. Connectez-vous avec votre nouveau mot de passe.')
      );
      setStep('credentials');
    } catch (err) {
      if (err.status === 429) {
        setError(t('login.err_otp_attempts', 'Trop de tentatives. Demandez un nouveau code.'));
      } else {
        setError(err.message || t('login.err_otp_invalid', 'Code invalide ou expiré.'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center px-4 font-sans selection:bg-indigo-500 selection:text-white transition-colors">
      <div className="w-full max-w-md">
        {/* Brand */}
        <div className="flex flex-col items-center mb-6">
          <div className="h-14 w-14 rounded-2xl bg-indigo-50 dark:bg-indigo-600/20 border border-indigo-200 dark:border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shadow-sm mb-3">
            <Activity className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Open Analytics AI
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {step === 'otp'
              ? t('login.otp_subtitle', 'Vérification en deux étapes — saisissez le code envoyé à votre adresse')
              : step === 'forgot_email'
              ? t('login.forgot_subtitle', 'Réinitialisation du mot de passe opérateur')
              : step === 'forgot_reset'
              ? t('login.reset_subtitle', 'Saisissez le code reçu et votre nouveau mot de passe')
              : t('login.subtitle', 'Espace décisionnel — accès réservé aux opérateurs')}
          </p>
        </div>

        {/* Card */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-6">
          <form
            onSubmit={
              step === 'otp'
                ? handleVerifyOtp
                : step === 'forgot_email'
                ? handleRequestReset
                : step === 'forgot_reset'
                ? handleConfirmReset
                : handleSubmit
            }
            className="space-y-4"
          >
            {notice && step === 'credentials' && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-start space-x-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                <span className="leading-relaxed">{notice}</span>
              </div>
            )}
            {step === 'credentials' && (
              <>
            <div>
              <label
                htmlFor="email"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {t('login.email', 'Adresse e-mail')}
              </label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@domaine.com"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {t('login.password', 'Mot de passe')}
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full px-3 py-2 pr-10 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                  title={showPassword ? t('login.hide_pwd', 'Masquer') : t('login.show_pwd', 'Afficher')}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <div className="text-right mt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setNotice('');
                    setStep('forgot_email');
                  }}
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  {t('login.forgot_pwd', 'Mot de passe oublié ?')}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-400 text-white text-xs font-semibold shadow-md shadow-indigo-600/20 transition-colors flex items-center justify-center space-x-2"
            >
              {loading ? (
                <>
                  <div className="h-3.5 w-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>{t('login.submitting', 'Connexion...')}</span>
                </>
              ) : (
                <>
                  <LogIn className="h-3.5 w-3.5" />
                  <span>{t('login.submit', 'Continuer')}</span>
                </>
              )}
            </button>
              </>
            )}

            {step === 'otp' && (
              <>
                <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-700 dark:text-indigo-300">
                  {t('login.otp_sent', 'Un code de connexion a été envoyé à')} <strong>{email}</strong>
                </div>
                <div>
                  <label htmlFor="master-otp" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('login.otp_label', 'Code de vérification')}
                  </label>
                  <input
                    id="master-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full px-3 py-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-center text-xl font-mono tracking-[0.4em] text-slate-900 dark:text-white placeholder-slate-300 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                  />
                  <div className="flex justify-between mt-2 text-[11px] text-slate-500">
                    <span>{t('login.otp_expires', 'Expiration')} {formatTimer(otpExpiresIn)}</span>
                    <button
                      type="button"
                      disabled={loading || resendCooldown > 0}
                      onClick={handleResendOtp}
                      className="font-semibold text-indigo-600 dark:text-indigo-400 disabled:text-slate-400"
                    >
                      {resendCooldown > 0
                        ? `${t('login.otp_resend_in', 'Renvoyer dans')} ${formatTimer(resendCooldown)}`
                        : t('login.otp_resend', 'Renvoyer le code')}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading || otpCode.length !== 6}
                  className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-400 text-white text-xs font-semibold shadow-md shadow-indigo-600/20 transition-colors flex items-center justify-center space-x-2"
                >
                  {loading ? (
                    <>
                      <div className="h-3.5 w-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>{t('login.otp_verifying', 'Vérification...')}</span>
                    </>
                  ) : (
                    <>
                      <LogIn className="h-3.5 w-3.5" />
                      <span>{t('login.otp_submit', 'Vérifier et se connecter')}</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setStep('credentials');
                    setOtpCode('');
                    setError('');
                  }}
                  className="w-full text-xs text-slate-500 hover:text-indigo-600 disabled:opacity-50"
                >
                  {t('login.otp_back', '← Modifier les identifiants')}
                </button>
              </>
            )}

            {step === 'forgot_email' && (
              <>
                <div>
                  <label
                    htmlFor="reset-email"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {t('login.email', 'Adresse e-mail')}
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    autoComplete="email"
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@domaine.com"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-400 text-white text-xs font-semibold shadow-md shadow-indigo-600/20 transition-colors flex items-center justify-center space-x-2"
                >
                  {loading ? (
                    <>
                      <div className="h-3.5 w-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>{t('login.sending_code', 'Envoi en cours...')}</span>
                    </>
                  ) : (
                    <span>{t('login.send_reset_code', 'Envoyer le code de réinitialisation')}</span>
                  )}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setError('');
                    setStep('credentials');
                  }}
                  className="w-full text-xs text-slate-500 hover:text-indigo-600 disabled:opacity-50"
                >
                  {t('login.back_to_login', '← Retour à la connexion')}
                </button>
              </>
            )}

            {step === 'forgot_reset' && (
              <>
                <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-700 dark:text-indigo-300">
                  {t('login.reset_code_sent', 'Un code de réinitialisation a été envoyé à')} <strong>{email}</strong>
                </div>
                <div>
                  <label htmlFor="master-reset-otp" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('login.otp_label', 'Code de vérification')}
                  </label>
                  <input
                    id="master-reset-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full px-3 py-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-center text-xl font-mono tracking-[0.4em] text-slate-900 dark:text-white placeholder-slate-300 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                  />
                  <div className="flex justify-between mt-2 text-[11px] text-slate-500">
                    <span>{t('login.otp_expires', 'Expiration')} {formatTimer(otpExpiresIn)}</span>
                    <button
                      type="button"
                      disabled={loading || resendCooldown > 0}
                      onClick={handleResendReset}
                      className="font-semibold text-indigo-600 dark:text-indigo-400 disabled:text-slate-400"
                    >
                      {resendCooldown > 0
                        ? `${t('login.otp_resend_in', 'Renvoyer dans')} ${formatTimer(resendCooldown)}`
                        : t('login.otp_resend', 'Renvoyer le code')}
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="master-new-pwd" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('login.new_password', 'Nouveau mot de passe')}
                  </label>
                  <div className="relative">
                    <input
                      id="master-new-pwd"
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full px-3 py-2 pr-10 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword(!showNewPassword)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                    >
                      {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="master-confirm-pwd" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('login.confirm_password', 'Confirmer le mot de passe')}
                  </label>
                  <input
                    id="master-confirm-pwd"
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading || otpCode.length !== 6}
                  className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-400 text-white text-xs font-semibold shadow-md shadow-indigo-600/20 transition-colors flex items-center justify-center space-x-2"
                >
                  {loading ? (
                    <>
                      <div className="h-3.5 w-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>{t('login.resetting', 'Réinitialisation...')}</span>
                    </>
                  ) : (
                    <span>{t('login.reset_submit', 'Réinitialiser le mot de passe')}</span>
                  )}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setError('');
                    setStep('forgot_email');
                  }}
                  className="w-full text-xs text-slate-500 hover:text-indigo-600 disabled:opacity-50"
                >
                  {t('login.change_email', '← Modifier l’adresse e-mail')}
                </button>
              </>
            )}

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-start space-x-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <span className="leading-relaxed">{error}</span>
              </div>
            )}

            {onBackToLanding && (
              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={onBackToLanding}
                  className="text-xs text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors font-medium"
                >
                  {t('login.back_landing', '← Retour au site public')}
                </button>
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
