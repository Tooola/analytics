import React, { useState } from 'react';
import { Activity, Eye, EyeOff, ArrowLeft, Building2, Mail, Lock, User, CheckCircle2 } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { useTheme } from '../../context/ThemeContext';

/**
 * ClientRegister — Page d'inscription client (création d'une organisation).
 * Distincte du Master Admin.
 *
 * Props:
 *   onBackToLanding () => void   — retour à la landing
 *   onGoToLogin     () => void   — vers page de connexion
 *   onRegisterSuccess (token, org) => void — callback après création réussie
 *   defaultPlan     string       — plan pré-sélectionné (depuis querystring ?plan=starter)
 */
export default function ClientRegister({ onBackToLanding, onGoToLogin, onRegisterSuccess, defaultPlan = 'free' }) {
  const { t } = useLanguage();

  const [step, setStep] = useState(1); // 1 = infos org, 2 = infos compte
  const [form, setForm] = useState({
    org_name: '',
    plan: defaultPlan,
    full_name: '',
    email: '',
    password: '',
    confirm_password: '',
  });
  const [showPwd, setShowPwd] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const plans = [
    { id: 'free', label: t('client_register.plan_free', 'Gratuit'), desc: t('client_register.plan_free_desc', '500 analyses/mois'), color: 'emerald' },
    { id: 'starter', label: t('client_register.plan_starter', 'Starter'), desc: t('client_register.plan_starter_desc', '10 000 analyses/mois'), color: 'indigo' },
    { id: 'enterprise', label: t('client_register.plan_enterprise', 'Entreprise'), desc: t('client_register.plan_enterprise_desc', '100 000 analyses/mois'), color: 'purple' },
  ];

  const colorMap = {
    emerald: 'ring-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300',
    indigo: 'ring-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300',
    purple: 'ring-purple-500 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300',
  };

  const validateStep1 = () => {
    if (!form.org_name.trim()) {
      setError(t('client_register.err_org_name', "Veuillez saisir le nom de votre organisation."));
      return false;
    }
    setError('');
    return true;
  };

  const validateStep2 = () => {
    if (!form.full_name.trim() || !form.email.trim() || !form.password) {
      setError(t('client_register.err_required', 'Tous les champs sont requis.'));
      return false;
    }
    if (form.password.length < 8) {
      setError(t('client_register.err_pwd_length', 'Le mot de passe doit contenir au moins 8 caractères.'));
      return false;
    }
    if (form.password !== form.confirm_password) {
      setError(t('client_register.err_pwd_match', 'Les mots de passe ne correspondent pas.'));
      return false;
    }
    setError('');
    return true;
  };

  const handleNext = () => {
    if (validateStep1()) setStep(2);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validateStep2()) return;
    setLoading(true);
    try {
      const res = await fetch('/api/v1/client/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          org_name: form.org_name,
          plan: form.plan,
          full_name: form.full_name,
          email: form.email,
          password: form.password,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409) setError(t('client_register.err_email_taken', 'Cet email est déjà utilisé.'));
        else setError(data.detail || t('client_register.err_generic', "Erreur lors de la création du compte."));
      } else {
        localStorage.setItem('oak_client_token', data.access_token);
        setSuccess(true);
        setTimeout(() => {
          if (onRegisterSuccess) onRegisterSuccess(data.access_token, data.org);
        }, 1800);
      }
    } catch {
      setError(t('client_register.err_network', 'Impossible de joindre le serveur.'));
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-950 dark:to-slate-900 flex items-center justify-center px-4">
        <div className="text-center space-y-4">
          <div className="inline-flex items-center justify-center h-20 w-20 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-500 mx-auto">
            <CheckCircle2 className="h-10 w-10" />
          </div>
          <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">
            {t('client_register.success_title', 'Bienvenue !')}
          </h2>
          <p className="text-sm text-slate-500">
            {t('client_register.success_subtitle', 'Votre espace organisation est prêt. Redirection...')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-950 dark:to-slate-900 flex flex-col">
      {/* Navbar */}
      <nav className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80 backdrop-blur-sm">
        <button
          onClick={step === 2 ? () => { setStep(1); setError(''); } : onBackToLanding}
          className="flex items-center gap-2 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          {step === 2
            ? t('client_register.back_step1', 'Retour')
            : t('client_register.back_landing', 'Retour au site')}
        </button>
        <div className="flex items-center gap-2">
          <Activity className="h-5 w-5 text-indigo-600" />
          <span className="font-bold text-slate-800 dark:text-white text-sm">Open Analytics AI</span>
        </div>
        <div className="w-24" />
      </nav>

      <div className="flex-1 flex items-center justify-center px-4 py-16">
        <div className="w-full max-w-lg">
          {/* Header */}
          <div className="text-center mb-8">
            <div className="inline-flex items-center justify-center h-14 w-14 rounded-2xl bg-indigo-600 text-white mb-4 shadow-lg shadow-indigo-600/30">
              <Building2 className="h-6 w-6" />
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {t('client_register.title', 'Créer votre espace organisation')}
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {t('client_register.subtitle', 'Essai gratuit 14 jours • Sans carte bancaire')}
            </p>
            {/* Steps indicator */}
            <div className="flex items-center justify-center gap-2 mt-4">
              <div className={`h-2 w-16 rounded-full transition-colors ${step >= 1 ? 'bg-indigo-600' : 'bg-slate-200 dark:bg-slate-700'}`} />
              <div className={`h-2 w-16 rounded-full transition-colors ${step >= 2 ? 'bg-indigo-600' : 'bg-slate-200 dark:bg-slate-700'}`} />
            </div>
            <p className="text-xs text-slate-400 mt-1">
              {step === 1
                ? t('client_register.step1_label', 'Étape 1/2 — Votre organisation')
                : t('client_register.step2_label', 'Étape 2/2 — Votre compte')}
            </p>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 shadow-xl">
            {error && (
              <div className="mb-5 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-xs font-medium">
                {error}
              </div>
            )}

            {/* === STEP 1 === */}
            {step === 1 && (
              <div className="space-y-5">
                {/* Nom organisation */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('client_register.org_name', "Nom de l'organisation")} <span className="text-indigo-500">*</span>
                  </label>
                  <div className="relative">
                    <Building2 className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      value={form.org_name}
                      onChange={e => setForm(f => ({ ...f, org_name: e.target.value }))}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                      placeholder="ACME Corp"
                      autoFocus
                    />
                  </div>
                </div>

                {/* Choix du plan */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    {t('client_register.plan', 'Choisir votre plan')}
                  </label>
                  <div className="grid grid-cols-1 gap-3">
                    {plans.map(p => (
                      <label
                        key={p.id}
                        className={`flex items-center gap-3 p-3.5 rounded-xl border-2 cursor-pointer transition-all ${
                          form.plan === p.id
                            ? `ring-2 ${colorMap[p.color]} border-transparent`
                            : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        <input
                          type="radio"
                          name="plan"
                          value={p.id}
                          checked={form.plan === p.id}
                          onChange={() => setForm(f => ({ ...f, plan: p.id }))}
                          className="sr-only"
                        />
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white">{p.label}</span>
                            {p.id === 'starter' && (
                              <span className="px-1.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 text-[10px] font-bold">
                                {t('client_register.popular', 'Populaire')}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{p.desc}</p>
                        </div>
                        {form.plan === p.id && <CheckCircle2 className="h-5 w-5 text-current shrink-0" />}
                      </label>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-2">
                    {t('client_register.plan_note', 'Vous pourrez changer de plan depuis votre espace à tout moment.')}
                  </p>
                </div>

                <button
                  onClick={handleNext}
                  className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm shadow-lg shadow-indigo-600/30 transition-all hover:scale-[1.01]"
                >
                  {t('client_register.next', 'Continuer')} →
                </button>
              </div>
            )}

            {/* === STEP 2 === */}
            {step === 2 && (
              <form onSubmit={handleSubmit} className="space-y-5">
                {/* Nom complet */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('client_register.full_name', 'Nom complet')} <span className="text-indigo-500">*</span>
                  </label>
                  <div className="relative">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      required
                      value={form.full_name}
                      onChange={e => setForm(f => ({ ...f, full_name: e.target.value }))}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                      placeholder="Jean Dupont"
                      autoFocus
                    />
                  </div>
                </div>

                {/* Email */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('client_register.email', 'Email professionnel')} <span className="text-indigo-500">*</span>
                  </label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      type="email"
                      required
                      value={form.email}
                      onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                      placeholder="jean@acme.com"
                      autoComplete="email"
                    />
                  </div>
                </div>

                {/* Password */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('client_register.password', 'Mot de passe')} <span className="text-indigo-500">*</span>
                  </label>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      type={showPwd ? 'text' : 'password'}
                      required
                      value={form.password}
                      onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
                      className="w-full pl-10 pr-12 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                      placeholder="Min. 8 caractères"
                      autoComplete="new-password"
                    />
                    <button type="button" onClick={() => setShowPwd(v => !v)} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300">
                      {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {/* Confirm Password */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('client_register.confirm_password', 'Confirmer le mot de passe')} <span className="text-indigo-500">*</span>
                  </label>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      type={showPwd ? 'text' : 'password'}
                      required
                      value={form.confirm_password}
                      onChange={e => setForm(f => ({ ...f, confirm_password: e.target.value }))}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                      placeholder="Répéter le mot de passe"
                      autoComplete="new-password"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-sm shadow-lg shadow-indigo-600/30 transition-all hover:scale-[1.01]"
                >
                  {loading
                    ? t('client_register.submitting', 'Création en cours...')
                    : t('client_register.submit', "Créer mon espace organisation")}
                </button>

                <p className="text-[11px] text-slate-400 text-center">
                  {t('client_register.terms_note', 'En créant votre compte, vous acceptez nos conditions d\'utilisation.')}
                </p>
              </form>
            )}
          </div>

          {/* Lien vers connexion */}
          <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {t('client_register.already_account', 'Déjà un compte ?')}{' '}
            <button
              onClick={onGoToLogin}
              className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline"
            >
              {t('client_register.go_login', 'Se connecter')}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}
