import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Country, State, City } from 'country-state-city';
import {
  parsePhoneNumberFromString,
  getCountryCallingCode,
  AsYouType,
} from 'libphonenumber-js/max';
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
  Lock,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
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

function detectInitialCountryIso(allCountries) {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) {
      const matched = allCountries.find((c) =>
        (c.timezones || []).some((z) => z.zoneName === tz)
      );
      if (matched) return matched.isoCode;
    }
    const lang = navigator.language || '';
    if (lang.includes('-')) {
      const region = lang.split('-').pop().toUpperCase();
      if (allCountries.some((c) => c.isoCode === region)) return region;
    }
  } catch {
    /* fallback */
  }
  return 'BJ';
}

export default function ClientRegisterWizard({
  initialStep = 1,
  initialOtpEmail = '',
  defaultPlan = '',
  defaultCycle = 'monthly',
  mode = 'register',
  onBackToLanding,
  onGoToLogin,
  onVerifiedNavigate,
}) {
  const { language, toggleLanguage, t } = useLanguage();
  const { applyAuthData } = useClientAuth();

  // 'login' = second-factor step reached from the sign-in form (no stepper,
  // no "create account" copy, resend targets purpose="login").
  const isLoginMode = mode === 'login';

  const allCountries = useMemo(() => Country.getAllCountries(), []);
  const initialCountryIso = useMemo(
    () => detectInitialCountryIso(allCountries),
    [allCountries]
  );

  const [step, setStep] = useState(initialStep); // 1 = Org, 2 = Owner, 3 = OTP
  const [activeCurrencyCodes, setActiveCurrencyCodes] = useState(null);

  // Silent invisible memory of Landing choice (no UI notification shown)
  const [intendedPlan] = useState(defaultPlan || '');
  const [intendedCycle] = useState(
    defaultCycle === 'yearly' ? 'yearly' : defaultCycle === 'one_time' ? 'one_time' : 'monthly'
  );

  const initialStates = useMemo(
    () => State.getStatesOfCountry(initialCountryIso),
    [initialCountryIso]
  );
  const initialCities = useMemo(
    () =>
      initialStates[0]
        ? City.getCitiesOfState(initialCountryIso, initialStates[0].isoCode)
        : [],
    [initialCountryIso, initialStates]
  );

  const [form, setForm] = useState({
    org_name: '',
    email: initialOtpEmail || '',
    org_type: 'startup',
    country: initialCountryIso,
    state_code: initialStates[0]?.isoCode || '',
    state_region: initialStates[0]?.name || '',
    city: initialCities[0]?.name || '',
    phone: '',
    first_name: '',
    last_name: '',
    password: '',
    confirm_password: '',
    accept_terms: false,
  });

  const [emailStatus, setEmailStatus] = useState('idle');
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // OTP Step 3
  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
  const [otpExpiresIn, setOtpExpiresIn] = useState(600);
  const [resendCooldown, setResendCooldown] = useState(60);
  const otpRefs = useRef([]);

  useEffect(() => {
    publicApi
      .getCurrencies()
      .then((res) => {
        const codes = new Set((res?.currencies || []).map((c) => c.code));
        if (codes.size > 0) setActiveCurrencyCodes(codes);
      })
      .catch(() => {});
  }, []);

  // Derived Country / States / Cities from `country-state-city`
  const selectedCountry = useMemo(
    () => Country.getCountryByCode(form.country) || Country.getCountryByCode('BJ'),
    [form.country]
  );

  const statesForCountry = useMemo(
    () => State.getStatesOfCountry(selectedCountry?.isoCode || 'BJ'),
    [selectedCountry]
  );

  const citiesForState = useMemo(() => {
    if (form.state_code && selectedCountry) {
      const list = City.getCitiesOfState(selectedCountry.isoCode, form.state_code);
      if (list.length > 0) return list;
    }
    return selectedCountry ? City.getCitiesOfCountry(selectedCountry.isoCode) || [] : [];
  }, [selectedCountry, form.state_code]);

  const dialCode = useMemo(() => {
    try {
      return `+${getCountryCallingCode(selectedCountry.isoCode)}`;
    } catch {
      const clean = (selectedCountry?.phonecode || '229').replace(/^\+/, '');
      return `+${clean}`;
    }
  }, [selectedCountry]);

  // Display currency: country's ISO currency if rated on platform, else USD
  const resolvedCurrency = useMemo(() => {
    const raw = (selectedCountry?.currency || 'USD').toUpperCase();
    if (!activeCurrencyCodes) return raw;
    return activeCurrencyCodes.has(raw) ? raw : 'USD';
  }, [selectedCountry, activeCurrencyCodes]);

  // Worldwide phone validation via `libphonenumber-js/max`
  const phoneValidation = useMemo(() => {
    const raw = form.phone.trim();
    if (!raw) return { empty: true, valid: false, e164: '' };
    const parsed = parsePhoneNumberFromString(raw, selectedCountry.isoCode);
    if (!parsed) return { empty: false, valid: false, e164: '' };
    const valid =
      parsed.isValid() &&
      (!parsed.country || parsed.country === selectedCountry.isoCode);
    return {
      empty: false,
      valid,
      e164: valid ? parsed.number : '',
    };
  }, [form.phone, selectedCountry]);

  const handleCountryChange = (newIso) => {
    const nextStates = State.getStatesOfCountry(newIso);
    const firstState = nextStates[0];
    const nextCities = firstState ? City.getCitiesOfState(newIso, firstState.isoCode) : [];
    setForm((prev) => ({
      ...prev,
      country: newIso,
      state_code: firstState?.isoCode || '',
      state_region: firstState?.name || '',
      city: nextCities[0]?.name || '',
    }));
  };

  const handleStateChange = (stateNameOrCode) => {
    const matched = statesForCountry.find(
      (s) => s.isoCode === stateNameOrCode || s.name === stateNameOrCode
    );
    const nextCities =
      matched && selectedCountry
        ? City.getCitiesOfState(selectedCountry.isoCode, matched.isoCode)
        : [];
    setForm((prev) => ({
      ...prev,
      state_code: matched?.isoCode || '',
      state_region: matched ? matched.name : stateNameOrCode,
      city: nextCities[0]?.name || prev.city,
    }));
  };

  const handlePhoneChange = (val) => {
    // Live national formatting via AsYouType for the selected country
    const formatter = new AsYouType(selectedCountry.isoCode);
    const formatted = val.startsWith('+') ? val : formatter.input(val);
    setForm((f) => ({ ...f, phone: formatted }));
  };

  // Debounced live email availability check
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

  // Countdown timers for OTP
  useEffect(() => {
    if (step !== 3) return;
    const timer = setInterval(() => {
      setOtpExpiresIn((v) => (v > 0 ? v - 1 : 0));
      setResendCooldown((v) => (v > 0 ? v - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [step]);

  // Password strength rules
  const pwdChecks = {
    min8: form.password.length >= 8,
    lower: /[a-z]/.test(form.password),
    upper: /[A-Z]/.test(form.password),
    number: /[0-9]/.test(form.password),
    special: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(form.password),
  };
  const pwdScore = Object.values(pwdChecks).filter(Boolean).length;
  const pwdStrong = pwdScore === 5;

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
    if (!phoneValidation.valid) {
      setError(
        t('register.err_phone', "Numéro de téléphone invalide pour le pays sélectionné ({country}).").replace(
          '{country}',
          selectedCountry.name
        )
      );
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

    setSubmitting(true);
    try {
      const res = await clientApi.register({
        org_name: form.org_name.trim(),
        org_type: form.org_type,
        country: selectedCountry.isoCode,
        state_region: form.state_region.trim() || null,
        city: form.city.trim() || null,
        phone: phoneValidation.e164 || form.phone.trim(),
        currency: resolvedCurrency,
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
      const chars = cleaned.slice(0, 6).split('');
      const next = [...otpDigits];
      chars.forEach((ch, offset) => {
        if (idx + offset < 6) next[idx + offset] = ch;
      });
      setOtpDigits(next);
      otpRefs.current[Math.min(5, idx + chars.length)]?.focus();
      return;
    }
    const next = [...otpDigits];
    next[idx] = cleaned;
    setOtpDigits(next);
    if (cleaned && idx < 5) otpRefs.current[idx + 1]?.focus();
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
      onVerifiedNavigate && onVerifiedNavigate(res);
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
      const res = await clientApi.resendOtp(
        form.email.trim().toLowerCase(),
        language,
        isLoginMode ? 'login' : 'register_verify'
      );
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
          className="flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('register.back_site', 'Retour au site')}</span>
        </button>

        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-xl bg-gradient-to-tr from-indigo-600 to-indigo-500 flex items-center justify-center text-white shadow-sm shadow-indigo-600/30">
            <Activity className="h-4 w-4" />
          </div>
          <span className="font-extrabold text-sm text-slate-900 dark:text-white">Open Analytics AI</span>
        </div>

        <div className="w-24" />
      </div>

      {/* Main Centered Container */}
      <div className="flex-1 flex flex-col items-center justify-center px-4 py-10">
        {/* Stepper 1 — 2 — 3 (Indigo Branding) */}
        <div className="mb-6 flex flex-col items-center gap-3">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
            {isLoginMode
              ? t('register.login_header', 'Connexion sécurisée')
              : t('register.create_account_header', 'Créer un compte')}
          </p>
          {!isLoginMode && (
          <div className="flex items-center gap-2">
            {[1, 2, 3].map((s, i) => {
              const done = step > s;
              const active = step === s;
              return (
                <React.Fragment key={s}>
                  <div
                    className={`h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                      done
                        ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/30'
                        : active
                        ? 'bg-indigo-600 text-white ring-4 ring-indigo-500/20 shadow-md'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    {done ? <Check className="h-4 w-4" /> : s}
                  </div>
                  {i < 2 && (
                    <div
                      className={`w-10 h-0.5 transition-colors ${
                        step > s ? 'bg-indigo-600' : 'bg-slate-200 dark:bg-slate-800'
                      }`}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>
          )}
        </div>

        {/* Main Card (No visible intended_plan banner — silently memorized!) */}
        <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-200/60 dark:shadow-none relative">
          <button
            type="button"
            onClick={toggleLanguage}
            className="absolute top-6 right-6 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-xs font-bold text-slate-600 dark:text-slate-300 transition-colors"
          >
            <Globe className="h-3.5 w-3.5 text-indigo-500" />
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
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 transition"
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
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 transition"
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
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  {ORG_TYPES.map((ot) => (
                    <option key={ot.value} value={ot.value}>
                      {language === 'en' ? ot.en : ot.fr}
                    </option>
                  ))}
                </select>
              </div>

              {/* Worldwide Country Selector via `country-state-city` */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <Globe className="h-3.5 w-3.5 text-slate-400" />
                  <span>{t('register.country', 'Sélectionnez votre pays')}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <select
                  value={selectedCountry.isoCode}
                  onChange={(e) => handleCountryChange(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  {allCountries.map((c) => (
                    <option key={c.isoCode} value={c.isoCode}>
                      {c.flag} {c.name} ({c.currency})
                    </option>
                  ))}
                </select>
              </div>

              {/* State / Region & City from `country-state-city` */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>{t('register.state_region', 'Département / Région')}</span>
                  </label>
                  {statesForCountry.length > 0 ? (
                    <select
                      value={form.state_code || ''}
                      onChange={(e) => handleStateChange(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {statesForCountry.map((s) => (
                        <option key={s.isoCode} value={s.isoCode}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={form.state_region}
                      onChange={(e) => setForm((f) => ({ ...f, state_region: e.target.value }))}
                      placeholder={t('register.state_region', 'Département / Région')}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  )}
                </div>

                <div>
                  <label className="flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>{t('register.city', 'Ville')}</span>
                  </label>
                  {citiesForState.length > 0 ? (
                    <>
                      <input
                        type="text"
                        list="oak-city-list"
                        value={form.city}
                        onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                        placeholder={citiesForState[0]?.name || 'Ville'}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <datalist id="oak-city-list">
                        {citiesForState.slice(0, 120).map((ct) => (
                          <option key={`${ct.name}-${ct.latitude}`} value={ct.name} />
                        ))}
                      </datalist>
                    </>
                  ) : (
                    <input
                      type="text"
                      value={form.city}
                      onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                      placeholder={t('register.city', 'Ville')}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  )}
                </div>
              </div>

              {/* Contact Phone with `libphonenumber-js` auto dial code & worldwide validation */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <Phone className="h-3.5 w-3.5 text-slate-400" />
                  <span>{t('register.phone', 'Téléphone de contact')}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <div className="px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold text-slate-700 dark:text-slate-300 shrink-0 flex items-center gap-1.5">
                    <span>{selectedCountry.flag}</span>
                    <span>{dialCode}</span>
                  </div>
                  <div className="relative flex-1">
                    <input
                      type="tel"
                      required
                      value={form.phone}
                      onChange={(e) => handlePhoneChange(e.target.value)}
                      placeholder="Ex: 01 65 56 56 65"
                      className={`w-full px-3.5 py-2.5 pr-9 rounded-xl bg-slate-50 dark:bg-slate-800 border text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 transition ${
                        !phoneValidation.empty && phoneValidation.valid
                          ? 'border-emerald-400 focus:ring-indigo-500'
                          : !phoneValidation.empty && !phoneValidation.valid
                          ? 'border-rose-400 focus:ring-rose-500'
                          : 'border-slate-200 dark:border-slate-700 focus:ring-indigo-500'
                      }`}
                    />
                    {!phoneValidation.empty && phoneValidation.valid && (
                      <CheckCircle2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-emerald-500" />
                    )}
                    {!phoneValidation.empty && !phoneValidation.valid && (
                      <XCircle className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-rose-500" />
                    )}
                  </div>
                </div>
                {!phoneValidation.empty && !phoneValidation.valid && (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    {t('register.phone_invalid_hint', 'Format invalide pour')} {selectedCountry.name} ({dialCode}).
                  </p>
                )}
              </div>

              {/* Auto Currency Box */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <Coins className="h-3.5 w-3.5 text-slate-400" />
                  <span>{t('register.currency', 'Devise')}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <div className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm font-mono font-bold text-slate-700 dark:text-slate-200">
                  {resolvedCurrency}
                </div>
                <p className="mt-1 text-[11px] text-slate-400 flex items-center gap-1">
                  <Globe className="h-3 w-3" />
                  {t('register.currency_note', 'Devise adaptée automatiquement au pays sélectionné')}
                </p>
              </div>

              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm shadow-lg shadow-indigo-600/25 flex items-center justify-center gap-2 transition-all"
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
                    placeholder={language === 'fr' ? 'Votre prénom' : 'Your first name'}
                    autoFocus
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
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
                    placeholder={language === 'fr' ? 'Votre nom' : 'Your last name'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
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
                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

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
                        ? 'border-emerald-400 focus:ring-indigo-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-indigo-500'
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
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  {t('register.agree_terms', "J'accepte les")}{' '}
                  <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
                    {t('register.terms_link', "Conditions d'Utilisation")}
                  </span>{' '}
                  {t('register.and', 'et la')}{' '}
                  <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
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
                  className="py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-bold text-xs shadow-lg shadow-indigo-600/25 flex items-center justify-center gap-1.5 transition-all"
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
                  {isLoginMode
                    ? t('register.login_step3_title', 'Connexion sécurisée')
                    : t('register.step3_title', 'Vérifiez votre email')}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {isLoginMode
                    ? t(
                        'register.login_step3_subtitle',
                        'Saisissez le code à 6 chiffres envoyé pour confirmer votre connexion'
                      )
                    : t('register.step3_subtitle', 'Saisissez le code à 6 chiffres envoyé à votre adresse email')}
                </p>
              </div>

              <div className="inline-flex items-center justify-center h-14 w-14 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800">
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
                    className="w-11 h-12 sm:w-12 sm:h-14 text-center text-lg font-extrabold font-mono rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-slate-200 dark:border-slate-700 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/20 text-slate-900 dark:text-white outline-none transition"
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
                    className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    {t('register.resend_now', 'Renvoyer un nouveau code')}
                  </button>
                )}
              </div>

              <div className={isLoginMode ? 'pt-2' : 'grid grid-cols-2 gap-3 pt-2'}>
                {!isLoginMode && (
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
                )}
                <button
                  type="submit"
                  disabled={submitting || otpDigits.join('').length !== 6}
                  className="w-full px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-bold text-xs shadow-lg shadow-indigo-600/25 flex items-center justify-center gap-1.5 transition-all"
                >
                  {submitting ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <span>
                      {isLoginMode
                        ? t('register.login_verify_btn', 'Se connecter')
                        : t('register.verify_btn', 'Vérifier')}
                    </span>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* Bottom Login Link */}
          {!isLoginMode && (
          <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {t('register.already_account', 'Vous avez déjà un compte ?')}{' '}
            <button onClick={onGoToLogin} className="text-indigo-600 dark:text-indigo-400 font-bold hover:underline">
              {t('register.login_here', 'Se connecter ici')}
            </button>
          </p>
          )}
          {isLoginMode && (
          <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
            <button onClick={onGoToLogin} className="text-indigo-600 dark:text-indigo-400 font-bold hover:underline">
              {t('register.back_to_login', 'Retour à la connexion')}
            </button>
          </p>
          )}
        </div>
      </div>
    </div>
  );
}
