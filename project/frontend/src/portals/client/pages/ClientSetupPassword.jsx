import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Activity, ArrowRight, KeyRound, LoaderCircle, Phone } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { useClientAuth } from '../ClientAuthContext';
import { clientApi } from '../clientApi';

const fieldClass =
  'w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500';

/**
 * Owner account activation: the Master admin created the organization without
 * a password, and the owner picks one here from the e-mailed setup link.
 */
export default function ClientSetupPassword() {
  const { language, toggleLanguage, t } = useLanguage();
  const { applyAuthData } = useClientAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';

  const [form, setForm] = useState({ password: '', confirm_password: '', phone: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!token) {
      setError(t('setup.err_missing_token', "Le lien d'activation est incomplet."));
      return;
    }
    if (form.password !== form.confirm_password) {
      setError(t('setup.err_mismatch', 'Les mots de passe ne correspondent pas.'));
      return;
    }
    setBusy(true);
    try {
      const session = await clientApi.setupAccount({
        token,
        password: form.password,
        phone: form.phone.trim() || null,
      });
      applyAuthData(session);
      navigate('/app', { replace: true });
    } catch (requestError) {
      setError(
        requestError.message ||
          t('setup.err_generic', "Impossible d'activer le compte. Le lien a peut-être expiré.")
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col text-slate-900 dark:text-slate-100">
      <header className="h-16 px-5 sm:px-8 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
            <Activity className="h-4.5 w-4.5" />
          </div>
          <div>
            <p className="text-sm font-extrabold">Open Analytics AI</p>
            <p className="text-[10px] text-slate-400">
              {t('setup.header_subtitle', 'Activation du compte')}
            </p>
          </div>
        </div>
        <button
          onClick={toggleLanguage}
          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold uppercase"
        >
          {language}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 py-10">
        <form
          onSubmit={submit}
          className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-xl space-y-5"
        >
          <div className="text-center space-y-2">
            <div className="mx-auto h-12 w-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <KeyRound className="h-6 w-6" />
            </div>
            <h1 className="text-xl font-extrabold">
              {t('setup.title', 'Activez votre compte')}
            </h1>
            <p className="text-xs text-slate-500">
              {t(
                'setup.subtitle',
                "Choisissez votre mot de passe pour accéder à votre espace. Vous serez connecté automatiquement après l'activation."
              )}
            </p>
          </div>

          {!token && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
            >
              {t(
                'setup.err_missing_token',
                "Le lien d'activation est incomplet. Ouvrez le lien complet reçu par e-mail."
              )}
            </div>
          )}

          <div className="space-y-3">
            <label className="block text-[11px] font-semibold text-slate-500">
              {t('setup.password', 'Mot de passe')}
              <input
                required
                minLength={8}
                maxLength={128}
                type="password"
                autoComplete="new-password"
                placeholder={t('setup.password_placeholder', 'Choisissez un mot de passe sécurisé')}
                value={form.password}
                onChange={(e) => update('password', e.target.value)}
                className={`${fieldClass} mt-1`}
              />
              <span className="block mt-1 text-[10px] text-slate-400">
                {t(
                  'setup.password_hint',
                  '8 caractères minimum, minuscules, majuscules, chiffre et caractère spécial.'
                )}
              </span>
            </label>
            <label className="block text-[11px] font-semibold text-slate-500">
              {t('setup.confirm_password', 'Confirmer le mot de passe')}
              <input
                required
                minLength={8}
                maxLength={128}
                type="password"
                autoComplete="new-password"
                placeholder={t('setup.confirm_placeholder', 'Saisissez à nouveau le mot de passe')}
                value={form.confirm_password}
                onChange={(e) => update('confirm_password', e.target.value)}
                className={`${fieldClass} mt-1`}
              />
            </label>
          </div>

          <label className="block text-[11px] font-semibold text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Phone className="h-3.5 w-3.5 text-slate-400" />
              {t('setup.phone', 'Téléphone (optionnel)')}
            </span>
            <input
              maxLength={50}
              type="tel"
              autoComplete="tel"
              placeholder={t('setup.phone_placeholder', 'Ex. +229 95 00 00 00')}
              value={form.phone}
              onChange={(e) => update('phone', e.target.value)}
              className={`${fieldClass} mt-1`}
            />
          </label>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || !token}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm"
          >
            {busy ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <>
                {t('setup.submit', 'Activer mon compte')}
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>
      </main>
    </div>
  );
}
