import React, { useEffect, useState } from 'react';
import { Check, Clock, Sparkles, SlidersHorizontal, Zap } from 'lucide-react';
import { formatMoney } from '../utils/currency';

const DEFAULT_DURATION_PRESETS = [14, 30, 60, 90];

export const DEFAULT_ONETIME_CONFIG = {
  duration_days: 30,
  extra_requests: 0,
  extra_apps: 0,
  extra_members: 0,
  extra_history_days: 0,
};

/**
 * Reusable One-Time Pass section & resource configurator.
 * Displays the exact resources of each paid plan, applies a remarkable discount,
 * and scales the total price server-side whenever allocated resources increase.
 */
export default function OneTimeConfigurator({
  plans = [],
  language = 'fr',
  selectedPlanSlug,
  onSelectPlanSlug,
  config = DEFAULT_ONETIME_CONFIG,
  onChangeConfig,
  fetchQuote,
  onSubmit,
  submitLabel,
  submitting = false,
  disabled = false,
  compact = false,
  durationPresets = DEFAULT_DURATION_PRESETS,
  badgeText = '',
  activeOneTimeSlug = '',
  activeDurationDays = 0,
  showResourceSteppers = true,
  paymentMethods = null,
  provider = '',
  onChangeProvider = null,
  phone = '',
  onChangePhone = null,
}) {
  const isFr = language !== 'en';
  const eligiblePlans = plans.filter((p) => Boolean(p.one_time_enabled) && !p.is_free && !p.is_custom);
  const activeSlug =
    eligiblePlans.some((p) => p.slug === selectedPlanSlug)
      ? selectedPlanSlug
      : (eligiblePlans[0]?.slug || '');
  const activePlan = eligiblePlans.find((p) => p.slug === activeSlug) || null;

  const [quote, setQuote] = useState(null);
  const [quoting, setQuoting] = useState(false);

  useEffect(() => {
    if (!activePlan) return;
    if (!config.duration_days && activePlan.one_time_duration_days) {
      onChangeConfig?.({ ...config, duration_days: activePlan.one_time_duration_days });
    }
  }, [activePlan?.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!activePlan || !fetchQuote) return;
    let alive = true;
    const timer = window.setTimeout(async () => {
      setQuoting(true);
      try {
        const res = await fetchQuote({
          plan_slug: activePlan.slug,
          currency: activePlan.currency,
          duration_days: Number(config.duration_days || activePlan.one_time_duration_days || 30),
          extra_requests: Number(config.extra_requests || 0),
          extra_apps: Number(config.extra_apps || 0),
          extra_members: Number(config.extra_members || 0),
          extra_history_days: Number(config.extra_history_days || 0),
        });
        if (alive && res) setQuote(res);
      } catch {
        if (alive) setQuote(null);
      } finally {
        if (alive) setQuoting(false);
      }
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [
    activePlan?.slug,
    activePlan?.currency,
    config.duration_days,
    config.extra_requests,
    config.extra_apps,
    config.extra_members,
    config.extra_history_days,
    fetchQuote,
  ]);

  const normalizedPresets =
    Array.isArray(durationPresets) && durationPresets.length > 0
      ? durationPresets
      : DEFAULT_DURATION_PRESETS;
  const maxDiscount = Math.round(Math.max(...eligiblePlans.map((p) => Number(p.one_time_discount_percent || 0))));

  const matchedQuote = quote && quote.plan_slug === activePlan?.slug && Number(quote.target_duration_days || quote.duration_days) === Number(config.duration_days || activePlan?.one_time_duration_days || 30) ? quote : null;

  const effectiveCurrency = matchedQuote?.currency || activePlan?.currency || 'USD';
  const effectiveSymbol = matchedQuote?.symbol || activePlan?.currency_symbol || '$';
  const effectiveDecimals = matchedQuote?.decimals ?? activePlan?.currency_decimals ?? 2;
  const allocatedLimits = matchedQuote?.allocated_limits || {
    max_requests: activePlan ? (activePlan.max_requests < 0 ? -1 : activePlan.max_requests + Number(config.extra_requests || 0)) : 0,
    max_requests_per_day: activePlan?.max_requests_per_day ?? -1,
    max_requests_per_week: activePlan?.max_requests_per_week ?? -1,
    max_apps: activePlan ? (activePlan.max_apps < 0 ? -1 : activePlan.max_apps + Number(config.extra_apps || 0)) : 0,
    max_members: activePlan ? (activePlan.max_members < 0 ? -1 : activePlan.max_members + Number(config.extra_members || 0)) : 0,
    history_days: activePlan ? (activePlan.history_days < 0 ? -1 : activePlan.history_days + Number(config.extra_history_days || 0)) : 0,
  };

  const netAmount = matchedQuote?.net_amount ?? activePlan?.one_time_price ?? activePlan?.monthly_price ?? 0;
  const grossAmount = matchedQuote?.gross_amount ?? activePlan?.one_time_gross_price ?? netAmount;
  const discountPercent = matchedQuote?.discount_percent ?? activePlan?.one_time_discount_percent ?? 0;
  const savingsAmount = matchedQuote?.savings_amount ?? activePlan?.one_time_savings ?? 0;
  const durationDays = Number(matchedQuote?.target_duration_days || matchedQuote?.duration_days || config.duration_days || activePlan?.one_time_duration_days || 30);
  const isCurrentActivePass = Boolean(activeOneTimeSlug && activeOneTimeSlug === activeSlug && Number(activeDurationDays || 0) > 0);
  const actionBlocked = Boolean(matchedQuote?.action_blocked) || (isCurrentActivePass && durationDays <= Number(activeDurationDays));
  const isExtension = !actionBlocked && (Boolean(matchedQuote?.is_active_pass_plan) || (isCurrentActivePass && durationDays > Number(activeDurationDays)));
  const billableDays = actionBlocked
    ? 0
    : Number(matchedQuote?.billable_days ?? (isExtension ? Math.max(0, durationDays - Number(activeDurationDays)) : durationDays));
  const hasInlinePayment = Array.isArray(paymentMethods) && paymentMethods.length > 0;
  const phoneInvalid = hasInlinePayment && provider === 'pawapay' && String(phone || '').replace(/\D/g, '').length < 8;

  if (!eligiblePlans.length) return null;
  const stepField = (key, delta, min = 0, max = 100000) => {
    const next = Math.max(min, Math.min(max, Number(config[key] || 0) + delta));
    onChangeConfig?.({ ...config, [key]: next });
  };

  return (
    <div className={`rounded-3xl border border-indigo-200/80 dark:border-indigo-900/70 bg-gradient-to-br from-indigo-50/60 via-white to-emerald-50/40 dark:from-slate-900 dark:via-slate-900 dark:to-indigo-950/30 ${compact ? 'p-5' : 'p-6 sm:p-8'} space-y-6 shadow-sm`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[11px] font-extrabold uppercase tracking-wider">
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              {badgeText ||
                (isFr
                  ? `Paiement Unique · Jusqu'à -${maxDiscount}% de remise`
                  : `One-Time Pass · Up to -${maxDiscount}% off`)}
            </span>
          </div>
          <h4 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
            {isFr
              ? 'Payez une seule fois, allouez vos ressources pour une durée fixe'
              : 'Pay once, allocate exact plan resources for a fixed period'}
          </h4>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {isFr
              ? 'Aucun renouvellement automatique. Retrouvez les ressources exactes de nos plans et ajustez la durée ou la capacité selon votre besoin — le prix évolue en direct selon les ressources allouées.'
              : 'Zero auto-renewal. Start with the exact resources of our plans and scale duration or capacity — pricing updates transparently as you allocate more resources.'}
          </p>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          <Clock className="h-4 w-4 text-indigo-500" />
          <span>{isFr ? 'Lecture seule préservée après expiration' : 'Read-only history kept after expiry'}</span>
        </div>
      </div>

      {/* Plan selection cards (exact resources of existing plans + remarkable discount) */}
      <div className={`grid grid-cols-1 ${eligiblePlans.length > 1 ? 'md:grid-cols-2' : ''} gap-4`}>
        {eligiblePlans.map((p) => {
          const isSelected = p.slug === activeSlug;
          return (
            <button
              type="button"
              key={p.slug}
              onClick={() => onSelectPlanSlug?.(p.slug)}
              className={`text-left rounded-2xl p-5 transition-all bg-white dark:bg-slate-950/70 border ${
                isSelected
                  ? 'border-2 border-indigo-600 ring-4 ring-indigo-500/15 shadow-md'
                  : 'border-slate-200 dark:border-slate-800 hover:border-indigo-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {isFr ? p.name_fr : p.name_en}
                  </span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isFr ? p.description_fr : p.description_en}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {activeOneTimeSlug && activeOneTimeSlug === p.slug && (
                    <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[9px] font-extrabold uppercase">
                      {isFr ? 'Pass actif' : 'Active Pass'}
                    </span>
                  )}
                  {Number(p.one_time_discount_percent || 0) > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-extrabold">
                      -{Math.round(p.one_time_discount_percent)}%
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-3 flex items-baseline gap-2 flex-wrap">
                <span className="text-2xl font-black text-indigo-600 dark:text-indigo-400 font-mono">
                  {formatMoney(p.one_time_price, p.currency, p.currency_symbol, p.currency_decimals, language)}
                </span>
                {p.one_time_gross_price > p.one_time_price && (
                  <span className="text-xs line-through text-slate-400 font-mono">
                    {formatMoney(p.one_time_gross_price, p.currency, p.currency_symbol, p.currency_decimals, language)}
                  </span>
                )}
                <span className="text-[11px] text-slate-500">
                  / {p.one_time_duration_days || 30} {isFr ? 'jours' : 'days'}
                </span>
              </div>

              <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                  {p.max_requests < 0 ? '∞' : p.max_requests} {isFr ? 'analyses' : 'analyses'}
                </span>
                <span className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                  {p.max_apps < 0 ? '∞' : p.max_apps} {isFr ? 'apps' : 'apps'}
                </span>
                <span className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                  {p.max_members < 0 ? '∞' : p.max_members} {isFr ? 'membres' : 'members'}
                </span>
                <span className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                  {p.max_requests_per_day > 0
                    ? `${p.max_requests_per_day}/${isFr ? 'j' : 'd'} · ${p.max_requests_per_week > 0 ? p.max_requests_per_week : '∞'}/${isFr ? 'sem' : 'wk'}`
                    : `${p.history_days < 0 ? '∞' : p.history_days}${isFr ? 'j hist.' : 'd hist.'}`}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Resource & Duration Allocator + Live Proportional Summary */}
      {activePlan && (
        <div className="rounded-2xl bg-white dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-600" />
                {showResourceSteppers
                  ? (isFr ? 'Ajuster la durée et les ressources allouées' : 'Adjust duration & allocated resources')
                  : (isFr ? 'Choisir la durée du Pass' : 'Choose Pass duration')}
              </span>
              <span className="text-[11px] text-slate-400">
                {isFr ? 'Tarification proportionnelle immédiate' : 'Real-time proportional pricing'}
              </span>
            </div>

            {/* Duration presets */}
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                {isFr ? 'Durée du Pass' : 'Pass Duration'}
              </p>
              <div className="flex flex-wrap gap-2">
                {normalizedPresets.map((days) => {
                  const selected = Number(config.duration_days || activePlan.one_time_duration_days || 30) === days;
                  const covered = isCurrentActivePass && days <= Number(activeDurationDays);
                  const delta = isCurrentActivePass && days > Number(activeDurationDays) ? days - Number(activeDurationDays) : 0;
                  return (
                    <button
                      type="button"
                      key={days}
                      onClick={() => onChangeConfig?.({ ...config, duration_days: days })}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors inline-flex items-center gap-1.5 ${
                        selected
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : covered
                          ? 'border-slate-200 dark:border-slate-800 text-slate-400 bg-slate-100/70 dark:bg-slate-900'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
                      }`}
                    >
                      <span>{days} {isFr ? 'jours' : 'days'}</span>
                      {covered && (
                        <span className={`text-[9px] uppercase px-1.5 py-0.5 rounded ${selected ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'}`}>
                          {isFr ? 'Inclus' : 'Active'}
                        </span>
                      )}
                      {delta > 0 && (
                        <span className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded ${selected ? 'bg-emerald-400/30 text-white' : 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'}`}>
                          +{delta}{isFr ? 'j' : 'd'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Extra resource steppers (hidden in Client Subscription; managed in Add-ons) */}
            {showResourceSteppers && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px]">
                {[
                  { key: 'extra_requests', label: isFr ? '+ Analyses' : '+ Analyses', step: 500, base: activePlan.max_requests, total: allocatedLimits.max_requests },
                  { key: 'extra_apps', label: isFr ? '+ Apps' : '+ Apps', step: 1, base: activePlan.max_apps, total: allocatedLimits.max_apps },
                  { key: 'extra_members', label: isFr ? '+ Membres' : '+ Members', step: 2, base: activePlan.max_members, total: allocatedLimits.max_members },
                  { key: 'extra_history_days', label: isFr ? '+ Hist. (j)' : '+ Hist. (d)', step: 90, base: activePlan.history_days, total: allocatedLimits.history_days },
                ].map((item) => (
                  <div key={item.key} className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 bg-slate-50/70 dark:bg-slate-900">
                    <p className="font-bold text-slate-600 dark:text-slate-300 truncate">{item.label}</p>
                    <p className="text-sm font-black font-mono text-slate-900 dark:text-white mt-0.5">
                      {item.total < 0 ? '∞' : item.total}
                    </p>
                    {item.base >= 0 && (
                      <div className="mt-1.5 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => stepField(item.key, -item.step)}
                          disabled={!Number(config[item.key] || 0)}
                          className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold disabled:opacity-40"
                        >
                          −
                        </button>
                        <span className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                          +{Number(config[item.key] || 0)}
                        </span>
                        <button
                          type="button"
                          onClick={() => stepField(item.key, item.step)}
                          className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                        >
                          +
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right Live Total Box */}
          <div className="lg:col-span-5 rounded-2xl bg-slate-900 dark:bg-slate-900 text-white p-5 space-y-3 border border-slate-800">
            <div className="flex items-center justify-between text-[11px]">
              <span className="uppercase tracking-wider font-bold text-indigo-300">
                {isExtension
                  ? (isFr ? 'Prolongation de votre Pass' : 'Pass Extension Summary')
                  : (isFr ? 'Récapitulatif Paiement Unique' : 'One-Time Pass Summary')}
              </span>
              {discountPercent > 0 && !actionBlocked && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-extrabold">
                  -{Math.round(discountPercent)}% {isFr ? 'remise' : 'off'}
                </span>
              )}
            </div>

            <div className="flex items-baseline gap-2.5 flex-wrap">
              <span className="text-3xl font-black font-mono text-white">
                {actionBlocked
                  ? (isFr ? 'Inclus' : 'Included')
                  : formatMoney(netAmount, effectiveCurrency, effectiveSymbol, effectiveDecimals, language)}
              </span>
              {!actionBlocked && grossAmount > netAmount && (
                <span className="text-sm line-through text-slate-400 font-mono">
                  {formatMoney(grossAmount, effectiveCurrency, effectiveSymbol, effectiveDecimals, language)}
                </span>
              )}
              {quoting && <span className="text-[10px] text-indigo-300 animate-pulse">…</span>}
            </div>

            <p className="text-[11px] text-slate-300">
              {actionBlocked
                ? (isFr
                  ? `Votre Pass actuel (${activeDurationDays}j) couvre déjà cette durée. Choisissez une durée supérieure ou sélectionnez un autre forfait.`
                  : `Your active Pass (${activeDurationDays}d) already covers this duration. Pick a longer duration or switch to another plan.`)
                : isExtension
                ? (isFr
                  ? `Extension de +${billableDays} jours seulement (Pass porté à ${durationDays}j)`
                  : `Extension of +${billableDays} extra days only (Pass extended to ${durationDays}d)`)
                : (isFr ? `Accès complet pendant ${durationDays} jours` : `Full access for ${durationDays} days`)}
              {!actionBlocked && savingsAmount > 0
                ? ` · ${isFr ? 'Économie' : 'Savings'}: ${formatMoney(savingsAmount, effectiveCurrency, effectiveSymbol, effectiveDecimals, language)}`
                : ''}
            </p>

            {allocatedLimits.max_requests_per_day > 0 && (
              <p className="text-[10px] text-slate-400">
                {isFr
                  ? `Cadence anti-pic : ${allocatedLimits.max_requests_per_day}/jour · ${allocatedLimits.max_requests_per_week}/semaine`
                  : `Pacing cap: ${allocatedLimits.max_requests_per_day}/day · ${allocatedLimits.max_requests_per_week}/week`}
              </p>
            )}

            {hasInlinePayment && !actionBlocked && (
              <div className="pt-2 border-t border-slate-800 space-y-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isFr ? 'Moyen de paiement' : 'Payment method'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {paymentMethods.map((method) => (
                    <button
                      type="button"
                      key={method.id}
                      disabled={disabled || submitting}
                      onClick={() => onChangeProvider?.(method.id)}
                      className={`rounded-xl border px-2.5 py-2 text-left transition-colors ${
                        provider === method.id
                          ? 'border-indigo-400 bg-indigo-600/25 text-white'
                          : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <span className="block text-[11px] font-bold truncate">{isFr ? method.name_fr : method.name_en}</span>
                    </button>
                  ))}
                </div>
                {provider === 'pawapay' && (
                  <input
                    value={phone}
                    onChange={(e) => onChangePhone?.(e.target.value)}
                    placeholder={isFr ? 'Numéro Mobile Money (+229…)' : 'Mobile Money number (+229…)'}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
                  />
                )}
              </div>
            )}

            <button
              type="button"
              disabled={disabled || submitting || quoting || actionBlocked || (hasInlinePayment && (!provider || phoneInvalid))}
              onClick={() => onSubmit?.(activePlan.slug, { ...config, duration_days: durationDays }, matchedQuote)}
              className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center justify-center gap-2 transition-colors shadow-lg shadow-indigo-600/25"
            >
              <Zap className="h-3.5 w-3.5" />
              <span>
                {actionBlocked
                  ? (isFr ? 'Pass actuel déjà actif' : 'Current Pass already active')
                  : submitting
                  ? (isFr ? 'Chargement…' : 'Loading…')
                  : hasInlinePayment
                  ? (isFr
                    ? `Confirmer & payer ${formatMoney(netAmount, effectiveCurrency, effectiveSymbol, effectiveDecimals, language)}`
                    : `Confirm & pay ${formatMoney(netAmount, effectiveCurrency, effectiveSymbol, effectiveDecimals, language)}`)
                  : (submitLabel || (isFr ? `Activer ce Pass ${durationDays}j` : `Activate ${durationDays}d Pass`))}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
