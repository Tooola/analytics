import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  CreditCard,
  Globe,
  LogOut,
  Phone,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wallet,
  XCircle,
  Zap,
} from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { formatMoney } from '../../../shared/utils/currency';
import OneTimeConfigurator, { DEFAULT_ONETIME_CONFIG } from '../../../shared/components/OneTimeConfigurator';
import { clientApi } from '../clientApi';
import { useClientAuth } from '../ClientAuthContext';

/**
 * ClientOnboardingWizard — Étapes 4 & 5 après vérification email OTP :
 *   Étape 4 : Choix du Plan (devise locale de l'org, plan mémorisé pré-sélectionné silencieusement)
 *   Étape 5 : Méthode de Paiement (TOUTES les méthodes activées affichées sans restriction par pays)
 */
export default function ClientOnboardingWizard({ onCompleted, onBackToLanding }) {
  const { language, toggleLanguage, t } = useLanguage();
  const { applyAuthData, logout } = useClientAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const paymentReturnHandled = useRef(false);
  const onboardingLoaded = useRef(false);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [pendingPaymentRef, setPendingPaymentRef] = useState('');

  const [step, setStep] = useState(4);
  const [org, setOrg] = useState(null);
  const [plans, setPlans] = useState([]);
  const [oneTimeSettings, setOneTimeSettings] = useState({ enabled: true, duration_presets: [7, 14, 30, 60, 90] });
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [exchangeRateMeta, setExchangeRateMeta] = useState(null);

  const [selectedSlug, setSelectedSlug] = useState('free');
  const [billingCycle, setBillingCycle] = useState('monthly');
  const [oneTimeConfig, setOneTimeConfig] = useState(() => {
    try {
      const saved = sessionStorage.getItem('oak_intended_onetime_config');
      return saved ? { ...DEFAULT_ONETIME_CONFIG, ...JSON.parse(saved) } : DEFAULT_ONETIME_CONFIG;
    } catch {
      return DEFAULT_ONETIME_CONFIG;
    }
  });
  const [checkout, setCheckout] = useState(null);

  const [selectedProvider, setSelectedProvider] = useState('sandbox');
  const [momoPhone, setMomoPhone] = useState('');
  const [pendingProvider, setPendingProvider] = useState('');

  useEffect(() => {
    let active = true;
    const loadOnboarding = async () => {
      if (onboardingLoaded.current) return;
      setLoading(true);
      try {
        const data = await clientApi.getOnboardingState();
        if (!active) return;
        onboardingLoaded.current = true;
        setOrg(data.org);
        setPlans(data.plans || []);
        if (data.one_time_settings) setOneTimeSettings(data.one_time_settings);
        setPaymentMethods(data.payment_methods || []);
        setExchangeRateMeta({
          source: data.exchange_rate_source,
          asOf: data.exchange_rate_as_of,
        });
        setMomoPhone(data.org?.phone || '');

        let intended = data.org?.intended_plan_slug;
        let intendedCycle = data.org?.intended_billing_cycle;
        try {
          if (!intended) intended = sessionStorage.getItem('oak_intended_plan') || '';
          if (!intendedCycle) intendedCycle = sessionStorage.getItem('oak_intended_cycle') || 'monthly';
        } catch {
          /* ignore */
        }
        intendedCycle = intendedCycle || 'monthly';
        setBillingCycle(intendedCycle);
        setStep(data.org?.onboarding_step >= 5 ? 5 : 4);

        if (intended && (data.plans || []).some((p) => p.slug === intended)) {
          setSelectedSlug(intended);
          const plan = data.plans.find((p) => p.slug === intended);
          if (plan && !plan.is_free) {
            const price =
              intendedCycle === 'yearly'
                ? plan.yearly_price * 12
                : (intendedCycle === 'one_time' ? (plan.one_time_price || plan.monthly_price) : plan.monthly_price);
            setCheckout({
              plan,
              billing_cycle: intendedCycle,
              total_amount: price,
              total_usd:
                intendedCycle === 'yearly'
                  ? plan.yearly_price_usd * 12
                  : (intendedCycle === 'one_time' ? (plan.one_time_price_usd || plan.monthly_price_usd) : plan.monthly_price_usd),
              currency: plan.currency,
              symbol: plan.currency_symbol,
              decimals: plan.currency_decimals,
            });
          }
        } else {
          const starter = (data.plans || []).find((p) => p.slug === 'starter');
          setSelectedSlug(starter ? 'starter' : (data.plans?.[0]?.slug || 'free'));
        }

        if ((data.payment_methods || []).length > 0) {
          const preferredMethod = data.payment_methods.find((m) => m.id === (data.org?.country === 'BJ' ? 'pawapay' : 'paypal'))
            || data.payment_methods.find((m) => m.id === 'pawapay')
            || data.payment_methods[0];
          setSelectedProvider(preferredMethod.id);
        }

        if (!paymentReturnHandled.current) {
          const returnedVia = searchParams.get('payment');
          const paypalOrder = searchParams.get('token');
          const storedRef = sessionStorage.getItem('oak_pending_onboarding_payment');
          let result = null;

          if (returnedVia === 'cancelled') {
            paymentReturnHandled.current = true;
            sessionStorage.removeItem('oak_pending_onboarding_payment');
            setPendingPaymentRef('');
            setError(
              language === 'fr'
                ? 'Paiement annulé. Aucun forfait n’a été activé.'
                : 'Payment cancelled. No plan was activated.'
            );
          } else if (returnedVia === 'paypal' && paypalOrder) {
            paymentReturnHandled.current = true;
            setPendingProvider('paypal');
            setPendingPaymentRef(paypalOrder);
            result = await clientApi.captureOnboardingPaypal(paypalOrder);
          } else if (returnedVia === 'pawapay' && (searchParams.get('depositId') || storedRef)) {
            paymentReturnHandled.current = true;
            setPendingProvider('pawapay');
            const providerRef = searchParams.get('depositId') || storedRef;
            setPendingPaymentRef(providerRef);
            result = await clientApi.getOnboardingPaymentStatus(providerRef);
          }

          if (result?.completed) {
            sessionStorage.removeItem('oak_pending_onboarding_payment');
            applyAuthData(result);
            onCompleted?.();
          } else if (result?.status === 'pending') {
            setStep(5);
            setPendingPaymentRef(result.provider_ref || paypalOrder || storedRef || '');
            setError(
              language === 'fr'
                ? 'Paiement en attente de confirmation. Vérifiez son statut dans quelques instants.'
                : 'Payment is awaiting confirmation. Check its status again shortly.'
            );
          } else if (result?.status === 'failed') {
            sessionStorage.removeItem('oak_pending_onboarding_payment');
            setPendingPaymentRef('');
            setError(
              language === 'fr'
                ? 'Paiement annulé ou non finalisé. Aucun forfait n’a été activé.'
                : 'Payment cancelled or not completed. No plan was activated.'
            );
          }

          if (returnedVia) {
            navigate(location.pathname, { replace: true });
          }
        }

        if (data.org?.onboarding_completed) {
          onCompleted?.();
        }
      } catch (err) {
        if (active) setError(err.message || 'Impossible de charger votre onboarding.');
      } finally {
        if (active) setLoading(false);
      }
    };
    loadOnboarding();
    return () => {
      active = false;
    };
  }, [onCompleted, searchParams, applyAuthData, language, navigate, location.pathname]);

  const activePlan = plans.find((p) => p.slug === selectedSlug) || plans[0];

  const handlePlanContinue = async (overrideSlug = null, overrideConfig = null) => {
    const chosenSlug = overrideSlug || activePlan?.slug;
    const chosenPlan = plans.find((p) => p.slug === chosenSlug) || activePlan;
    if (!chosenPlan) return;
    if (overrideSlug) setSelectedSlug(overrideSlug);
    const activeOtConfig = overrideConfig || oneTimeConfig;
    setError('');
    setSubmitting(true);
    try {
      const extraPayload = billingCycle === 'one_time' ? activeOtConfig : {};
      const res = await clientApi.selectPlan(chosenPlan.slug, billingCycle, extraPayload);
      applyAuthData(res);
      if (res.completed) {
        sessionStorage.removeItem('oak_intended_plan');
        sessionStorage.removeItem('oak_intended_cycle');
        sessionStorage.removeItem('oak_intended_onetime_config');
        onCompleted?.();
      } else {
        setCheckout(res.checkout);
        if (res.payment_methods) setPaymentMethods(res.payment_methods);
        setStep(5);
      }
    } catch (err) {
      setError(err.message || 'Erreur lors de la sélection du plan.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompletePayment = async (e) => {
    e.preventDefault();
    if (!activePlan) return;
    setError('');
    setSubmitting(true);
    try {
      const res = await clientApi.completePayment({
        plan_slug: activePlan.slug,
        billing_cycle: billingCycle,
        provider: selectedProvider,
        phone: momoPhone.trim() || org?.phone || null,
        return_url: `${window.location.origin}/app/onboarding?payment=${selectedProvider}`,
        cancel_url: `${window.location.origin}/app/onboarding?payment=cancelled`,
        ...(billingCycle === 'one_time' ? oneTimeConfig : {}),
      });
      if (res.completed) {
        applyAuthData(res);
        sessionStorage.removeItem('oak_pending_onboarding_payment');
        sessionStorage.removeItem('oak_intended_plan');
        sessionStorage.removeItem('oak_intended_cycle');
        sessionStorage.removeItem('oak_intended_onetime_config');
        onCompleted?.();
      } else if (res.checkout_url) {
        if (res.provider_ref) {
          sessionStorage.setItem('oak_pending_onboarding_payment', res.provider_ref);
          setPendingPaymentRef(res.provider_ref);
          setPendingProvider(res.provider);
        }
        window.location.assign(res.checkout_url);
      } else {
        setError(
          language === 'fr'
            ? 'La passerelle n’a pas fourni de lien de paiement. Vérifiez la configuration ou réessayez.'
            : 'The payment provider did not return a checkout link. Check its configuration or try again.'
        );
      }
    } catch (err) {
      setError(err.message || 'Le paiement a échoué.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckPayment = async () => {
    if (!pendingPaymentRef) return;
    setError('');
    setSubmitting(true);
    try {
      const result =
        pendingProvider === 'paypal'
          ? await clientApi.captureOnboardingPaypal(pendingPaymentRef)
          : await clientApi.getOnboardingPaymentStatus(pendingPaymentRef);
      if (result.completed) {
        applyAuthData(result);
        sessionStorage.removeItem('oak_pending_onboarding_payment');
        sessionStorage.removeItem('oak_intended_plan');
        sessionStorage.removeItem('oak_intended_cycle');
        onCompleted?.();
      } else if (result.status === 'failed') {
        sessionStorage.removeItem('oak_pending_onboarding_payment');
        setPendingPaymentRef('');
        setError(
          language === 'fr'
            ? 'Le paiement a échoué. Vous pouvez réessayer.'
            : 'Payment failed. You can try again.'
        );
      } else {
        setError(
          language === 'fr'
            ? 'Le paiement est toujours en attente de confirmation.'
            : 'Payment is still awaiting confirmation.'
        );
      }
    } catch (err) {
      setError(err.message || 'Impossible de vérifier le paiement.');
    } finally {
      setSubmitting(false);
    }
  };

  const providerIcon = (id) => {
    if (id === 'paypal') return Wallet;
    if (id === 'pawapay') return Smartphone;
    return Zap;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <RefreshCw className="h-8 w-8 text-indigo-600 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col transition-colors">
      {/* Header */}
      <header className="px-6 py-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-xl bg-gradient-to-tr from-indigo-600 to-indigo-500 flex items-center justify-center text-white shadow-sm shadow-indigo-600/30">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <p className="font-extrabold text-sm text-slate-900 dark:text-white leading-none">Open Analytics AI</p>
            <p className="text-[11px] text-slate-400 mt-0.5">{org?.name} • {org?.country} ({org?.currency})</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={toggleLanguage}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300"
          >
            <Globe className="h-3.5 w-3.5 text-indigo-500" />
            <span className="uppercase">{language}</span>
          </button>
          <button
            onClick={() => {
              logout();
              onBackToLanding?.();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-500 hover:text-rose-600 transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{t('onboarding.logout', 'Quitter')}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 max-w-5xl w-full mx-auto px-4 py-10">
        {/* Stepper Pills — Indigo/Blue App Palette */}
        <div className="flex items-center justify-center gap-3 mb-8 flex-wrap">
          <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-xs font-bold">
            <CheckCircle2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <span>{t('onboarding.pill_verified', 'Compte & Email Vérifiés')}</span>
          </div>
          <div className="w-6 h-0.5 bg-slate-200 dark:bg-slate-800" />
          <button
            type="button"
            onClick={() => step === 5 && setStep(4)}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              step === 4
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/25'
                : 'bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 cursor-pointer'
            }`}
          >
            <CreditCard className="h-4 w-4" />
            <span>4. {t('onboarding.pill_plan', 'Choix du Plan')}</span>
          </button>
          <div className="w-6 h-0.5 bg-slate-200 dark:bg-slate-800" />
          <div
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              step === 5
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/25'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-400'
            }`}
          >
            <Wallet className="h-4 w-4" />
            <span>5. {t('onboarding.pill_payment', 'Méthode de Paiement')}</span>
          </div>
        </div>

        {error && (
          <div className="max-w-3xl mx-auto mb-6 p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-xs font-medium flex items-center gap-2">
            <XCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {pendingPaymentRef && step === 5 && (
          <div className="max-w-3xl mx-auto mb-6 flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
            <p className="text-xs text-amber-800 dark:text-amber-200">
              {language === 'fr'
                ? 'Une confirmation de paiement est attendue. Vous pouvez vérifier à nouveau son statut.'
                : 'Payment confirmation is pending. You can check its status again.'}
            </p>
            <button
              type="button"
              onClick={handleCheckPayment}
              disabled={submitting}
              className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-xs font-bold"
            >
              {language === 'fr' ? 'Vérifier le paiement' : 'Check payment'}
            </button>
          </div>
        )}

        {/* ================= STEP 4 : CHOOSE YOUR PLAN ================= */}
        {step === 4 && (
          <div className="space-y-8">
            <div className="text-center space-y-3">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
                {t('onboarding.step4_title', 'Choisissez votre plan')}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t('onboarding.step4_subtitle', 'Tarifs affichés automatiquement dans votre devise locale')}{' '}
                <strong className="text-slate-800 dark:text-white">({org?.currency})</strong>.
              </p>
              {exchangeRateMeta?.source && (
                <p className="text-[10px] text-slate-400">
                  {language === 'fr' ? 'Taux de référence' : 'Reference rate'} · {exchangeRateMeta.source}
                  {exchangeRateMeta.asOf
                    ? ` · ${new Date(exchangeRateMeta.asOf).toLocaleDateString(language === 'fr' ? 'fr-FR' : 'en-US')}`
                    : ''}
                </p>
              )}

              {/* Billing Cycle Toggle */}
              <div className="pt-2 inline-flex flex-wrap justify-center p-1 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm gap-1">
                <button
                  type="button"
                  onClick={() => setBillingCycle('monthly')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                    billingCycle === 'monthly'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t('landing.pricing_monthly', 'Facturation Mensuelle')}
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle('yearly')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    billingCycle === 'yearly'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>{t('landing.pricing_yearly', 'Facturation Annuelle')}</span>
                  <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-[10px] font-extrabold">
                    -17%
                  </span>
                </button>
                {oneTimeSettings?.enabled !== false && plans.some((p) => p.one_time_enabled && !p.is_free && !p.is_custom) && (
                  <button
                    type="button"
                    onClick={() => {
                      setBillingCycle('one_time');
                      if (activePlan?.is_free) {
                        const firstPaid = plans.find((p) => p.one_time_enabled && !p.is_free);
                        if (firstPaid) setSelectedSlug(firstPaid.slug);
                      }
                    }}
                    className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                      billingCycle === 'one_time'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span>{language === 'en' ? 'One-Time Pass' : 'Paiement Unique'}</span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold">
                      {language === 'en' ? 'Promo' : 'Remise'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {billingCycle === 'one_time' ? (
              <OneTimeConfigurator
                plans={plans}
                language={language}
                selectedPlanSlug={selectedSlug}
                onSelectPlanSlug={setSelectedSlug}
                config={oneTimeConfig}
                onChangeConfig={setOneTimeConfig}
                fetchQuote={clientApi.getPublicOneTimeQuote}
                durationPresets={oneTimeSettings?.duration_presets}
                badgeText={language === 'en' ? oneTimeSettings?.badge_text_en : oneTimeSettings?.badge_text_fr}
                submitting={submitting}
                submitLabel={
                  language === 'en'
                    ? 'Continue with this One-Time Pass'
                    : 'Continuer avec ce Paiement Unique'
                }
                onSubmit={(slug, cfg) => {
                  setOneTimeConfig(cfg);
                  handlePlanContinue(slug, cfg);
                }}
              />
            ) : (
            <>
            {/* Dynamic Plans Grid (silently pre-selected, no visible "Choix mémorisé" badge) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {plans.map((p) => {
                const isSelected = selectedSlug === p.slug;
                const price = billingCycle === 'yearly' ? p.yearly_price : p.monthly_price;

                return (
                  <div
                    key={p.slug}
                    onClick={() => setSelectedSlug(p.slug)}
                    className={`cursor-pointer rounded-3xl p-6 bg-white dark:bg-slate-900 transition-all relative flex flex-col justify-between ${
                      isSelected
                        ? 'border-2 border-indigo-600 ring-4 ring-indigo-500/15 shadow-xl'
                        : 'border border-slate-200 dark:border-slate-800 hover:border-indigo-300 shadow-sm'
                    }`}
                  >
                    {p.is_featured && (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-indigo-600 text-white shadow-md whitespace-nowrap">
                        {t('onboarding.badge_popular', 'Le Plus Populaire')}
                      </span>
                    )}

                    <div>
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                          {language === 'en' ? p.name_en : p.name_fr}
                        </h3>
                        <div
                          className={`h-5 w-5 rounded-full border-2 flex items-center justify-center ${
                            isSelected ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {isSelected && <Check className="h-3 w-3" />}
                        </div>
                      </div>

                      <p className="text-xs text-slate-500 mt-1">
                        {language === 'en' ? p.description_en : p.description_fr}
                      </p>

                      <div className="mt-5 flex items-baseline gap-1.5">
                        <span className="text-3xl font-black text-slate-900 dark:text-white font-mono">
                          {formatMoney(price, p.currency, p.currency_symbol, p.currency_decimals, language)}
                        </span>
                        <span className="text-xs text-slate-400">
                          / {t('onboarding.per_month', 'mois')}
                        </span>
                      </div>
                      {!p.is_free && billingCycle === 'yearly' && (
                        <p className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold mt-1">
                          {formatMoney(price * 12, p.currency, p.currency_symbol, p.currency_decimals, language)}{' '}
                          {t('onboarding.billed_yearly', 'facturés par an')}
                        </p>
                      )}

                      <div className="mt-6 space-y-2.5 text-xs text-slate-600 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-4">
                        <div className="flex items-center gap-2">
                          <Check className="h-4 w-4 text-indigo-500 shrink-0" />
                          <span>
                            <strong>{p.max_requests < 0 ? '∞' : p.max_requests}</strong>{' '}
                            {t('onboarding.feat_requests', 'analyses / mois')}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Check className="h-4 w-4 text-indigo-500 shrink-0" />
                          <span>
                            {p.max_apps < 0 ? '∞' : p.max_apps} {t('onboarding.feat_apps', 'Application(s)')}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Check className="h-4 w-4 text-indigo-500 shrink-0" />
                          <span>
                            {p.max_members < 0 ? '∞' : p.max_members} {t('onboarding.feat_members', 'Membre(s)')}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Check className="h-4 w-4 text-indigo-500 shrink-0" />
                          <span>
                            {t('onboarding.feat_history', 'Historique')} {p.history_days < 0 ? '∞' : `${p.history_days}j`}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-6 pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 flex items-center gap-1">
                      <ShieldCheck className="h-3.5 w-3.5 text-indigo-500" />
                      <span>{p.is_free ? t('onboarding.free_trial_note', 'Activation sans carte bancaire') : t('onboarding.paid_note', 'Changement / résiliation à tout moment')}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-center">
              <button
                type="button"
                onClick={() => handlePlanContinue()}
                disabled={submitting || !activePlan}
                className="px-8 py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-bold text-sm shadow-xl shadow-indigo-600/25 flex items-center gap-2 transition-all hover:scale-[1.01]"
              >
                {submitting ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : activePlan?.is_free ? (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>{t('onboarding.activate_free', 'Activer mon espace gratuit')}</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                ) : (
                  <>
                    <span>{t('onboarding.continue_to_payment', 'Continuer vers le paiement')}</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
            </>
            )}
          </div>
        )}

        {/* ================= STEP 5 : PAYMENT METHOD (FREE CHOICE) ================= */}
        {step === 5 && (
          <form onSubmit={handleCompletePayment} className="max-w-2xl mx-auto space-y-6">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-xl space-y-6">
              <div>
                <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {t('onboarding.step5_title', 'Finaliser le paiement')}
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  {t('onboarding.step5_subtitle', 'Choisissez librement votre méthode de paiement préférée.')}
                </p>
              </div>

              {checkout && (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs text-slate-500">{t('onboarding.summary_plan', 'Forfait sélectionné')}</p>
                    <p className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {language === 'en' ? checkout.plan?.name_en : checkout.plan?.name_fr} (
                      {checkout.billing_cycle === 'yearly'
                        ? t('register.yearly', 'Annuel')
                        : checkout.billing_cycle === 'one_time'
                        ? (language === 'en' ? `One-Time Pass · ${checkout.duration_days || 30}d` : `Paiement Unique · ${checkout.duration_days || 30}j`)
                        : t('register.monthly', 'Mensuel')})
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {org?.name} • {checkout.plan?.max_requests} {t('onboarding.feat_requests', 'analyses / mois')}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-2xl font-black text-indigo-600 dark:text-indigo-400 font-mono">
                      {formatMoney(checkout.total_amount, checkout.currency, checkout.symbol, checkout.decimals, language)}
                    </p>
                    {checkout.currency !== 'USD' && (
                      <p className="text-[11px] text-slate-400 font-mono">≈ {checkout.total_usd} USD</p>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  {t('onboarding.choose_method', 'Moyen de paiement')}
                </label>

                {paymentMethods.map((m) => {
                  const Icon = providerIcon(m.id);
                  const active = selectedProvider === m.id;
                  return (
                    <label
                      key={m.id}
                      className={`flex items-start gap-3.5 p-4 rounded-2xl border-2 cursor-pointer transition-all ${
                        active
                          ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/30 ring-2 ring-indigo-500/20'
                          : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="payment_method"
                        value={m.id}
                        checked={active}
                        onChange={() => setSelectedProvider(m.id)}
                        className="sr-only"
                      />
                      <div
                        className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                          active ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                        }`}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {language === 'en' ? m.name_en : m.name_fr}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {m.badge}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          {language === 'en' ? m.description_en : m.description_fr}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {selectedProvider === 'pawapay' && (
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    <span>{t('onboarding.momo_phone', 'Numéro Mobile Money (avec indicatif)')}</span>
                  </label>
                  <input
                    type="tel"
                    required
                    value={momoPhone}
                    onChange={(e) => setMomoPhone(e.target.value)}
                    placeholder="+229 01 65 56 56 65"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep(4);
                  }}
                  className="py-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>{t('onboarding.back_plan', 'Changer de plan')}</span>
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-bold text-xs shadow-lg shadow-indigo-600/25 flex items-center justify-center gap-1.5"
                >
                  {submitting ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4" />
                      <span>{t('onboarding.pay_now', 'Confirmer & Activer')}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
