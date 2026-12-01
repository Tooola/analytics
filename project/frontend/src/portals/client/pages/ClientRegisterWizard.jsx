import React, { useState, useEffect, useRef } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Coins,
  Eye,
  EyeOff,
  Globe,
  Languages,
  Lock,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Sparkles,
  User,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { publicApi } from '../../public/publicApi';
import { clientApi } from '../clientApi';
import { useClientAuth } from '../ClientAuthContext';

const ORG_TYPES = [
  { value: 'startup', fr: 'Startup / Scale-up', en: 'Startup / Scale-up' },
  { value: 'sme', fr: 'PME / PMI', en: 'SMB / SME' },
  { value: 'enterprise', fr: 'Grande Entreprise', en: 'Enterprise / Corporate' },
  { value: 'cooperative', fr: 'Coopérative', en: 'Cooperative' },
  { value: 'ngo', fr: 'ONG / Association', en: 'NGO / Non-Profit' },
  { value: 'agency', fr: 'Agence / Cabinet', en: 'Agency / Consultancy' },
  { value: 'ecommerce', fr: 'E-commerce / Retail', en: 'E-commerce / Retail' },
  { value: 'fintech', fr: 'Finance / Fintech', en: 'Finance / Fintech' },
  { value: 'public', fr: 'Institution / Éducation', en: 'Public Sector / Education' },
  { value: 'other', fr: 'Autre', en: 'Other' },
];

function formatTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export default function ClientRegisterWizard({
  initialStep = 1,
  initialOtpEmail = '',
  defaultPlan = '',
  defaultCycle = 'monthly',
  onBackToLanding,
  onGoToLogin,
  onVerifiedNavigate,
}) {
  const { language, toggleLanguage, t } = useLanguage();
  const { applyAuthData } = useClientAuth();

  const [step, setStep] = useState(initialStep); // 1 = Org, 2 = Owner, 3 = OTP
  const [countries, setCountries] = useState([]);
  const [loadingCountries, setLoadingCountries] = useState(true);

  const [intendedPlan] = useState(defaultPlan || '');
  const [intendedCycle] = useState(defaultCycle === 'yearly' ? 'yearly' : 'monthly');

  const [form, setForm] = useState({
    org_name: '',
    email: initialOtpEmail || '',
    org_type: 'startup',
    country: 'BJ',
    state_region: '',
    city: '',
    phone: '',
    first_name: '',
    last_name: '',
    password: '',
    confirm_password: '',
    accept_terms: false,
  });

  // Live email availability check
  const [emailStatus, setEmailStatus] = useState('idle'); // idle | checking | available | taken | invalid
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // OTP Step 3 state
  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
  const [otpExpiresIn, setOtpExpiresIn] = useState(600);
  const [resendCooldown, setResendCooldown] = useState(60);
  const otpRefs = useRef([]);

  useEffect(() => {
    let active = true;
    publicApi
      .getCountries()
      .then((res) => {
        if (!active) return;
        const list = res?.countries || [];
        setCountries(list);
        const def = list.find((c) => c.code === 'BJ') || list[0];
        if (def) {
          setForm((prev) => ({
            ...prev,
            country: prev.country || def.code,
            state_region: prev.state_region || def.regions?.[0] || '',
            city: prev.city || def.sample_cities?.[0] || '',
          }));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingCountries(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Live email availability debounce
  useEffect(() => {
    if (step !== 1) return;
    const trimmed = form.email.trim();
    if (!trimmed || !trimmed.includes('@') || !trimmed.includes('.')) {
      setEmailStatus('idle');
      return;
    }
    setEmailStatus('checking');
    const timer = setTimeout(async () => {
      try {
        const res = await publicApi.checkEmail(trimmed);
        if (!res.valid) setEmailStatus('invalid');
        else setEmailStatus(res.available ? 'available' : 'taken');
      } catch {
        setEmailStatus('idle');
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [form.email, step]);

  // Countdown timers for OTP step
  useEffect(() => {
    if (step !== 3) return;
    const timer = setInterval(() => {
      setOtpExpiresIn((v) => (v > 0 ? v - 1 : 0));
      setResendCooldown((v) => (v > 0 ? v - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [step]);

  const selectedCountry =
    countries.find((c) => c.code === form.country) || {
      code: 'BJ',
      name_fr: 'Bénin',
      name_en: 'Benin',
      dial_code: '+229',
      currency: 'XOF',
      currency_symbol: 'FCFA',
      regions: [],
      sample_cities: [],
    };

  const handleCountryChange = (newCode) => {
    const found = countries.find((c) => c.code === newCode);
    setForm((prev) => ({
      ...prev,
      country: newCode,
      state_region: found?.regions?.[0] || '',
      city: found?.sample_cities?.[0] || '',
    }));
  };

  // Password strength rules matching Screenshot 2
  const pwdChecks = {
    min8: form.password.length >= 8,
    lower: /[a-z]/.test(form.password),
    upper: /[A-Z]/.test(form.password),
    number: /[0-9]/.test(form.password),
    special: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(form.password),
  };
  const pwdScore = Object.values(pwdChecks).filter(Boolean).length;
  const pwdStrong = pwdScore === 5;
  const phoneDigits = form.phone.replace(/\D/g, '');
  const phoneValid = phoneDigits.length >= 6;

  const validateStep1 = () => {
    if (!form.org_name.trim() || form.org_name.trim().length < 2) {
      setError(t('register.err_org_name', "Veuillez saisir le nom de votre organisation (min. 2 caractères)."));
      return false;
    }
    if (!form.email.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) {
      setError(t('register.err_email', "Veuillez saisir une adresse email valide."));
      return false;
    }
    if (emailStatus === 'taken') {
      setError(t('register.err_email_taken', "Cet email est déjà utilisé par un compte actif."));
      return false;
    }
    if (!phoneValid) {
      setError(t('register.err_phone', "Veuillez saisir un numéro de téléphone valide."));
      return false;
    }
    setError('');
    return true;
  };

  const handleStep1Continue = (e) => {
    e.preventDefault();
    if (validateStep1()) setStep(2);
  };

  const handleSendCode = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.first_name.trim() || !form.last_name.trim()) {
      setError(t('register.err_names', 'Veuillez renseigner votre prénom et votre nom.'));
      return;
    }
    if (!pwdStrong) {
      setError(t('register.err_pwd_weak', 'Veuillez respecter tous les critères de robustesse du mot de passe.'));
      return;
    }
    if (form.password !== form.confirm_password) {
      setError(t('register.err_pwd_match', 'Les mots de passe ne correspondent pas.'));
      return;
    }
    if (!form.accept_terms) {
      setError(t('register.err_terms', "Veuillez accepter les Conditions d'Utilisation et la Politique de Confidentialité."));
      return;
    }

    const fullPhone = form.phone.trim().startsWith('+')
      ? form.phone.trim()
      : `${selectedCountry.dial_code} ${form.phone.trim()}`;

    setSubmitting(true);
    try {
      const res = await clientApi.register({
        org_name: form.org_name.trim(),
        org_type: form.org_type,
        country: selectedCountry.code,
        state_region: form.state_region.trim() || null,
        city: form.city.trim() || null,
        phone: fullPhone,
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
        accept_terms: true,
        intended_plan: intendedPlan || null,
        intended_cycle: intendedCycle,
        language,
      });
      setOtpExpiresIn(res.otp_expires_in || 600);
      setResendCooldown(res.resend_cooldown || 60);
      setOtpDigits(['', '', '', '', '', '']);
      setStep(3);
      setTimeout(() => otpRefs.current[0]?.focus(), 100);
    } catch (err) {
      setError(err.message || t('register.err_generic', "Impossible de créer le compte."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOtpDigitChange = (idx, raw) => {
    const cleaned = raw.replace(/\D/g, '');
    if (cleaned.length > 1) {
      // Paste support
      const chars = cleaned.slice(0, 6).split('');
      const next = [...otpDigits];
      chars.forEach((ch, offset) => {
        if (idx + offset < 6) next[idx + offset] = ch;
      });
      setOtpDigits(next);
      const focusIdx = Math.min(5, idx + chars.length);
      otpRefs.current[focusIdx]?.focus();
      return;
    }
    const next = [...otpDigits];
    next[idx] = cleaned;
    setOtpDigits(next);
    if (cleaned && idx < 5) {
      otpRefs.current[idx + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (idx, e) => {
    if (e.key === 'Backspace' && !otpDigits[idx] && idx > 0) {
      otpRefs.current[idx - 1]?.focus();
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    const code = otpDigits.join('');
    if (code.length !== 6) {
      setError(t('register.err_otp_length', 'Veuillez saisir les 6 chiffres du code reçu.'));
      return;
    }
    setSubmitting(true);
    try {
      const res = await clientApi.verifyOtp(form.email.trim().toLowerCase(), code);
      applyAuthData(res);
      if (onVerifiedNavigate) {
        onVerifiedNavigate(res);
      }
    } catch (err) {
      setError(err.message || t('register.err_otp_invalid', 'Code OTP invalide.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || submitting) return;
    setError('');
    setSubmitting(true);
    try {
      const res = await clientApi.resendOtp(form.email.trim().toLowerCase(), language);
      setOtpExpiresIn(res.otp_expires_in || 600);
      setResendCooldown(res.resend_cooldown || 60);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col transition-colors">
      {/* Top Bar */}
      <div className="px-6 py-4 flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800/80 bg-white/80 dark:bg-slate-950/80 backdrop-blur-sm">
        <button
          onClick={onBackToLanding}
          className="flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('register.back_site', 'Retour au site')}</span>
        </button>

        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-xl bg-gradient-to-tr from-emerald-600 to-indigo-600 flex items-center justify-center text-white shadow-sm">
            <Activity className="h-4 w-4" />
          </div>
          <span className="font-extrabold text-sm text-slate-900 dark:text-white">Open Analytics AI</span>
        </div>

        <div className="w-24" />
      </div>

      {/* Main Centered Container */}
      <div className="flex-1 flex flex-col items-center justify-center px-4 py-10">
        {/* Stepper 1 — 2 — 3 (matching screenshots) */}
        <div className="mb-6 flex flex-col items-center gap-3">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
            {t('register.create_account_header', 'Créer un compte')}
          </p>
          <div className="flex items-center gap-2">
            {[1, 2, 3].map((s, i) => {
              const done = step > s;
              const active = step === s;
              return (
                <React.Fragment key={s}>
                  <div
                    className={`h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                      done
                        ? 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/30'
                        : active
                        ? 'bg-emerald-600 text-white ring-4 ring-emerald-500/20 shadow-md'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    {done ? <Check className="h-4 w-4" /> : s}
                  </div>
                  {i < 2 && (
                    <div
                      className={`w-10 h-0.5 transition-colors ${
                        step > s ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-800'
                      }`}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Intended Plan Memory Banner */}
        {intendedPlan && (
          <div className="w-full max-w-lg mb-4 px-4 py-2.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 flex items-center gap-2.5 text-xs text-indigo-700 dark:text-indigo-300">
            <Sparkles className="h-4 w-4 text-indigo-500 shrink-0" />
            <span>
              {t('register.intended_plan_banner', 'Offre mémorisée :')}{' '}
              <strong className="uppercase">{intendedPlan}</strong> ({intendedCycle === 'yearly' ? t('register.yearly', 'Annuel') : t('register.monthly', 'Mensuel')}) —{' '}
              {t('register.intended_plan_after', 'elle sera pré-sélectionnée après vérification email.')}
            </span>
          </div>
        )}

        {/* Main Card */}
        <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-200/60 dark:shadow-none relative">
          {/* Language Switcher Pill inside card top-right */}
          <button
            type="button"
            onClick={toggleLanguage}
            className="absolute top-6 right-6 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-xs font-bold text-slate-600 dark:text-slate-300 transition-colors"
          >
            <Globe className="h-3.5 w-3.5 text-slate-400" />
            <span className="uppercase">{language}</span>
          </button>

          {error && (
            <div className="mb-5 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-xs font-medium flex items-start gap-2">
              <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* ================= STEP 1 : ORGANIZATION INFORMATION ================= */}
          {step === 1 && (
            <form onSubmit={handleStep1Continue} className="space-y-4">
              <div className="pr-16">
                <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {t('register.step1_title', 'Informations Organisation')}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {t('register.step1_subtitle', 'Parlez-nous de votre structure pour adapter la devise et les quotas.')}
                </p>
              </div>

              {/* Organization Name */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <Building2 className="h-3.5 w-3.5 text-slate-400" />
                  <span>{t('register.org_name', "Nom de l'organisation")}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={form.org_name}
                  onChange={(e) => setForm((f) => ({ ...f, org_name: e.target.value }))}
                  placeholder="Ex: ACME Analytics"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500 transition"
                />
              </div>

              {/* Contact Email + live availability check */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <Mail className="h-3.5 w-3.5 text-slate-400" />
                  <span>{t('register.contact_email', 'Email professionnel')}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="contact@entreprise.com"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500 transition"
                />
                {emailStatus === 'checking' && (
                  <p className="mt-1 text-[11px] text-slate-400">{t('register.email_checking', 'Vérification...')}</p>
                )}
                {emailStatus === 'available' && (
                  <p className="mt-1 text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t('register.email_available', 'Adresse email disponible')}
                  </p>
                )}
                {emailStatus === 'taken' && (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400 flex items-center gap-1 font-medium">
                    <XCircle className="h-3.5 w-3.5" />
                    {t('register.email_taken', 'Cet email possède déjà un compte.')}
                  </p>
                )}
              </div>

              {/* Organization Type */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('register.org_type', "Type d'organisation")} <span className="text-rose-500">*</span>
                </label>
                <select
                  value={form.org_type}
                  onChange={(e) => setForm((f) => ({ ...f, org_type: e.target.value }))}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {ORG_TYPES.map((ot) => (
                    <option key={ot.value} value={ot.value}>
                      {language === 'en' ? ot.en : ot.fr}
                    </option>
                  ))}
                </select>
              </div>

              {/* Country Selector */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <Globe className="h-3.5 w-3.5 text-slate-400" />
                  <span>{t('register.country', 'Sélectionnez votre pays')}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <select
                  value={form.country}
                  disabled={loadingCountries}
                  onChange={(e) => handleCountryChange(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {countries.map((c) => (
                    <option key={c.code} value={c.code}>
                      {language === 'en' ? c.name_en : c.name_fr} ({c.currency})
                    </option>
                  ))}
                </select>
              </div>

              {/* State / Region & City */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>{t('register.state_region', 'Département / Région')}</span>
                  </label>
                  <input
                    type="text"
                    list="oak-region-list"
                    value={form.state_region}
                    onChange={(e) => setForm((f) => ({ ...f, state_region: e.target.value }))}
                    placeholder={selectedCountry.regions?.[0] || 'Région'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <datalist id="oak-region-list">
                    {(selectedCountry.regions || []).map((r) => (
                      <option key={r} value={r} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>{t('register.city', 'Ville')}</span>
                  </label>
                  <input
                    type="text"
                    list="oak-city-list"
                    value={form.city}
                    onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                    placeholder={selectedCountry.sample_cities?.[0] || 'Ville'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <datalist id="oak-city-list">
                    {(selectedCountry.sample_cities || []).map((ct) => (
                      <option key={ct} value={ct} />
                    ))}
                  </datalist>
                </div>
              </div>

              {/* Contact Phone */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <Phone className="h-3.5 w-3.5 text-slate-400" />
                  <span>{t('register.phone', 'Téléphone de contact')}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <div className="px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold text-slate-700 dark:text-slate-300 shrink-0">
                    {selectedCountry.dial_code}
                  </div>
                  <div className="relative flex-1">
                    <input
                      type="tel"
                      required
                      value={form.phone}
                      onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                      placeholder="01 65 56 56 65"
                      className={`w-full px-3.5 py-2.5 pr-9 rounded-xl bg-slate-50 dark:bg-slate-800 border text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 transition ${
                        phoneValid
                          ? 'border-emerald-400 focus:ring-emerald-500'
                          : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-500'
                      }`}
                    />
                    {phoneValid && (
                      <CheckCircle2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-emerald-500" />
                    )}
                  </div>
                </div>
              </div>

              {/* Auto Currency Box */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <Coins className="h-3.5 w-3.5 text-slate-400" />
                  <span>{t('register.currency', 'Devise')}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <div className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm font-mono font-bold text-slate-700 dark:text-slate-200">
                  {selectedCountry.currency}
                </div>
                <p className="mt-1 text-[11px] text-slate-400 flex items-center gap-1">
                  <Globe className="h-3 w-3" />
                  {t('register.currency_note', 'Devise adaptée automatiquement au pays sélectionné')} ({selectedCountry.currency_symbol})
                </p>
              </div>

              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-2 transition-all"
              >
                <span>{t('register.continue', 'Continuer')}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          )}

          {/* ================= STEP 2 : OWNER INFORMATION ================= */}
          {step === 2 && (
            <form onSubmit={handleSendCode} className="space-y-4">
              <div className="pr-16">
                <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {t('register.step2_title', 'Informations Propriétaire')}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {t('register.step2_subtitle', 'Vos coordonnées personnelles en tant que propriétaire du compte')}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    <User className="h-3.5 w-3.5 text-slate-400" />
                    <span>{t('register.first_name', 'Prénom')}</span>
                    <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.first_name}
                    onChange={(e) => setForm((f) => ({ ...f, first_name: e.target.value }))}
                    placeholder="Ex: Jésutola"
                    autoFocus
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    <User className="h-3.5 w-3.5 text-slate-400" />
                    <span>{t('register.last_name', 'Nom')}</span>
                    <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.last_name}
                    onChange={(e) => setForm((f) => ({ ...f, last_name: e.target.value }))}
                    placeholder="Ex: Ola"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              {/* Pre-filled locked email */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <Mail className="h-3.5 w-3.5 text-slate-400" />
                  <span>{t('register.contact_email', 'Email professionnel')}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  disabled
                  value={form.email}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-sm text-slate-500 dark:text-slate-400 cursor-not-allowed"
                />
              </div>

              {/* Password + Strength Bar + 5 rules */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <Lock className="h-3.5 w-3.5 text-slate-400" />
                  <span>{t('register.password', 'Mot de passe')}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showPwd ? 'text' : 'password'}
                    required
                    value={form.password}
                    onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                    placeholder="••••••••••••"
                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                {/* 5-segment progress bar */}
                <div className="mt-2 grid grid-cols-5 gap-1">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div
                      key={i}
                      className={`h-1 rounded-full transition-colors ${
                        pwdScore >= i
                          ? pwdStrong
                            ? 'bg-emerald-500'
                            : pwdScore >= 3
                            ? 'bg-amber-400'
                            : 'bg-rose-400'
                          : 'bg-slate-200 dark:bg-slate-700'
                      }`}
                    />
                  ))}
                </div>

                {/* 5 checklist items */}
                <div className="mt-2.5 space-y-1 text-[11px]">
                  {[
                    { ok: pwdChecks.min8, label: t('register.pwd_8', '8+ caractères') },
                    { ok: pwdChecks.lower, label: t('register.pwd_lower', 'Lettre minuscule (a-z)') },
                    { ok: pwdChecks.upper, label: t('register.pwd_upper', 'Lettre majuscule (A-Z)') },
                    { ok: pwdChecks.number, label: t('register.pwd_num', 'Chiffre (0-9)') },
                    { ok: pwdChecks.special, label: t('register.pwd_special', 'Caractère spécial (!@#$%^&*)') },
                  ].map((r, idx) => (
                    <div
                      key={idx}
                      className={`flex items-center gap-1.5 ${
                        r.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                      <span>{r.label}</span>
                    </div>
                  ))}
                  {pwdStrong && (
                    <p className="pt-1 font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                      <Check className="h-3.5 w-3.5" />
                      {t('register.pwd_strong', 'Mot de passe robuste')}
                    </p>
                  )}
                </div>
              </div>

              {/* Confirm Password */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('register.confirm_password', 'Confirmer le mot de passe')} <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPwd ? 'text' : 'password'}
                    required
                    value={form.confirm_password}
                    onChange={(e) => setForm((f) => ({ ...f, confirm_password: e.target.value }))}
                    placeholder="••••••••••••"
                    className={`w-full px-3.5 py-2.5 pr-10 rounded-xl bg-slate-50 dark:bg-slate-800 border text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 ${
                      form.confirm_password && form.confirm_password === form.password
                        ? 'border-emerald-400 focus:ring-emerald-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-500'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPwd((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showConfirmPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {/* Terms Checkbox */}
              <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-600 dark:text-slate-300 pt-1">
                <input
                  type="checkbox"
                  checked={form.accept_terms}
                  onChange={(e) => setForm((f) => ({ ...f, accept_terms: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>
                  {t('register.agree_terms', "J'accepte les")}{' '}
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    {t('register.terms_link', "Conditions d'Utilisation")}
                  </span>{' '}
                  {t('register.and', 'et la')}{' '}
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    {t('register.privacy_link', 'Politique de Confidentialité')}
                  </span>
                </span>
              </label>

              {/* Back + Send Code */}
              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep(1);
                  }}
                  className="py-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors"
                >
                  {t('register.back', 'Retour')}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-xs shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-1.5 transition-all"
                >
                  {submitting ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <span>{t('register.send_code', 'Envoyer le code')}</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* ================= STEP 3 : VERIFY YOUR EMAIL (OTP) ================= */}
          {step === 3 && (
            <form onSubmit={handleVerifyOtp} className="space-y-6 text-center">
              <div className="pr-12 text-left">
                <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {t('register.step3_title', 'Vérifiez votre email')}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {t('register.step3_subtitle', 'Saisissez le code à 6 chiffres envoyé à votre adresse email')}
                </p>
              </div>

              <div className="inline-flex items-center justify-center h-14 w-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                <Mail className="h-7 w-7" />
              </div>

              <div className="space-y-1">
                <p className="text-xs text-slate-500">{t('register.otp_sent_to', 'Code de vérification envoyé à')}</p>
                <p className="text-sm font-bold text-slate-900 dark:text-white">{form.email}</p>
                <p className="text-xs text-slate-400 font-mono">
                  {t('register.otp_expires', 'Le code expire dans')} {formatTimer(otpExpiresIn)}
                </p>
              </div>

              {/* 6-digit OTP boxes */}
              <div className="flex items-center justify-center gap-2 sm:gap-3">
                {otpDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      otpRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={digit}
                    onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                    className="w-11 h-12 sm:w-12 sm:h-14 text-center text-lg font-extrabold font-mono rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-slate-200 dark:border-slate-700 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/20 text-slate-900 dark:text-white outline-none transition"
                  />
                ))}
              </div>

              {/* Resend Timer */}
              <div>
                {resendCooldown > 0 ? (
                  <p className="text-xs text-slate-400 font-mono">
                    {t('register.resend_in', 'Renvoyer dans')} {formatTimer(resendCooldown)}
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={handleResendOtp}
                    disabled={submitting}
                    className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                  >
                    {t('register.resend_now', 'Renvoyer un nouveau code')}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep(2);
                  }}
                  className="py-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors"
                >
                  {t('register.back', 'Retour')}
                </button>
                <button
                  type="submit"
                  disabled={submitting || otpDigits.join('').length !== 6}
                  className="py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-xs shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-1.5 transition-all"
                >
                  {submitting ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <span>{t('register.verify_btn', 'Vérifier')}</span>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* Bottom Login Link */}
          <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {t('register.already_account', 'Vous avez déjà un compte ?')}{' '}
            <button onClick={onGoToLogin} className="text-emerald-600 dark:text-emerald-400 font-bold hover:underline">
              {t('register.login_here', 'Se connecter ici')}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}
