import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Activity, ArrowRight, LoaderCircle, ShieldCheck, UserRound } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { useClientAuth } from '../ClientAuthContext';
import { clientApi } from '../clientApi';

const fieldClass =
  'w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500';

export default function ClientInvitationAccept() {
  const { language, toggleLanguage } = useLanguage();
  const { applyAuthData } = useClientAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isFr = language === 'fr';
  const token = searchParams.get('token') || '';

  const [form, setForm] = useState({
    first_name: '',
    last_name: '',
    password: '',
    confirm_password: '',
    accept_terms: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!token) {
      setError(isFr ? 'Le lien d’invitation est incomplet.' : 'The invitation link is incomplete.');
      return;
    }
    if (form.password !== form.confirm_password) {
      setError(isFr ? 'Les mots de passe ne correspondent pas.' : 'Passwords do not match.');
      return;
    }
    if (!form.accept_terms) {
      setError(isFr ? 'Veuillez accepter les conditions pour continuer.' : 'Please accept the terms to continue.');
      return;
    }

    setBusy(true);
    try {
      const session = await clientApi.acceptInvitation({
        token,
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        password: form.password,
        accept_terms: form.accept_terms,
      });
      applyAuthData(session);
      navigate('/app', { replace: true });
    } catch (requestError) {
      setError(requestError.message || (isFr ? 'Impossible d’accepter cette invitation.' : 'Could not accept this invitation.'));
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
            <p className="text-[10px] text-slate-400">{isFr ? 'Invitation à une organisation' : 'Organization invitation'}</p>
          </div>
        </div>
        <button onClick={toggleLanguage} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold uppercase">
          {language}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 py-10">
        <form onSubmit={submit} className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-xl space-y-5">
          <div className="text-center space-y-2">
            <div className="mx-auto h-12 w-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <UserRound className="h-6 w-6" />
            </div>
            <h1 className="text-xl font-extrabold">{isFr ? 'Rejoindre votre organisation' : 'Join your organization'}</h1>
            <p className="text-xs text-slate-500">
              {isFr
                ? 'Créez votre compte membre pour accepter l’invitation. L’adresse e-mail invitée sera vérifiée automatiquement.'
                : 'Create your member account to accept the invitation. The invited email address will be verified automatically.'}
            </p>
          </div>

          {!token && (
            <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {isFr ? 'Jeton manquant. Ouvrez le lien complet reçu par e-mail ou demandez une nouvelle invitation.' : 'Invitation token is missing. Open the full email link or request a new invitation.'}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[11px] font-semibold text-slate-500">
              {isFr ? 'Prénom' : 'First name'}
              <input required maxLength={100} autoComplete="given-name" placeholder={isFr ? 'Ex. Amina' : 'e.g. Amina'} value={form.first_name} onChange={(e) => update('first_name', e.target.value)} className={`${fieldClass} mt-1`} />
            </label>
            <label className="text-[11px] font-semibold text-slate-500">
              {isFr ? 'Nom' : 'Last name'}
              <input required maxLength={100} autoComplete="family-name" placeholder={isFr ? 'Ex. Diallo' : 'e.g. Diallo'} value={form.last_name} onChange={(e) => update('last_name', e.target.value)} className={`${fieldClass} mt-1`} />
            </label>
          </div>

          <div className="space-y-3">
            <label className="block text-[11px] font-semibold text-slate-500">
              {isFr ? 'Mot de passe' : 'Password'}
              <input required minLength={8} maxLength={128} type="password" autoComplete="new-password" placeholder={isFr ? 'Choisissez un mot de passe sécurisé' : 'Choose a secure password'} value={form.password} onChange={(e) => update('password', e.target.value)} className={`${fieldClass} mt-1`} />
              <span className="block mt-1 text-[10px] text-slate-400">
                {isFr ? '8 caractères minimum, minuscules, majuscules, chiffre et caractère spécial.' : 'At least 8 characters with lowercase, uppercase, a number, and a special character.'}
              </span>
            </label>
            <label className="block text-[11px] font-semibold text-slate-500">
              {isFr ? 'Confirmer le mot de passe' : 'Confirm password'}
              <input required minLength={8} maxLength={128} type="password" autoComplete="new-password" placeholder={isFr ? 'Saisissez à nouveau le mot de passe' : 'Enter the password again'} value={form.confirm_password} onChange={(e) => update('confirm_password', e.target.value)} className={`${fieldClass} mt-1`} />
            </label>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
            <input type="checkbox" checked={form.accept_terms} onChange={(e) => update('accept_terms', e.target.checked)} className="mt-0.5 h-4 w-4 accent-indigo-600" />
            <span>
              {isFr ? 'J’accepte les Conditions d’Utilisation et la Politique de Confidentialité.' : 'I accept the Terms of Service and Privacy Policy.'}
            </span>
          </label>

          {error && (
            <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <button type="submit" disabled={busy || !token} className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm">
            {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <><ShieldCheck className="h-4 w-4" />{isFr ? 'Accepter et rejoindre' : 'Accept and join'}<ArrowRight className="h-4 w-4" /></>}
          </button>
        </form>
      </main>
    </div>
  );
}
