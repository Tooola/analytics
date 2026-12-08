import React, { useEffect, useState } from 'react';
import { Archive, CheckCircle2, CreditCard, Edit3, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { masterApi } from '../masterApi';
import { useConfirm } from '../../../shared/components/ConfirmDialog';

export default function MasterPlans() {
  const { language } = useLanguage();
  const confirm = useConfirm();
  const isFr = language === 'fr';
  const [plans, setPlans] = useState([]);
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({});
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const loadPlans = async () => {
    try {
      const data = await masterApi.getPlans();
      setPlans(data || []);
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadPlans();
  }, []);

  const openEdit = (p) => {
    setCreating(false);
    setEditing(p);
    setForm({
      slug: p.slug,
      name_fr: p.name_fr,
      name_en: p.name_en,
      description_fr: p.description_fr || '',
      description_en: p.description_en || '',
      tier: p.tier,
      monthly_price_usd: p.monthly_price_usd,
      yearly_price_usd: p.yearly_price_usd,
      max_requests: p.max_requests,
      max_requests_per_day: p.max_requests_per_day ?? -1,
      max_requests_per_week: p.max_requests_per_week ?? -1,
      max_apps: p.max_apps,
      max_members: p.max_members,
      history_days: p.history_days,
      trial_days: p.trial_days,
      one_time_enabled: Boolean(p.one_time_enabled),
      one_time_discount_percent: p.one_time_discount_percent ?? 25,
      one_time_duration_days: p.one_time_duration_days ?? 30,
      addon_extraRequests: p.addon_prices?.extraRequests ?? 4,
      addon_extraApps: p.addon_prices?.extraApps ?? 5,
      addon_extraMembers: p.addon_prices?.extraMembers ?? 5,
      addon_extendedHistory: p.addon_prices?.extendedHistory ?? 8,
      ai_enabled: p.ai_enabled,
      ai_priority: p.ai_priority,
      support_level: p.support_level,
      is_free: p.is_free,
      is_custom: p.is_custom,
      is_public: p.is_public,
      is_featured: p.is_featured,
      is_active: p.is_active,
      display_order: p.display_order,
    });
  };

  const openCreate = () => {
    setEditing(null);
    setCreating(true);
    setForm({
      slug: '',
      name_fr: '',
      name_en: '',
      description_fr: '',
      description_en: '',
      tier: 'starter',
      monthly_price_usd: 49,
      yearly_price_usd: 40,
      max_requests: 2000,
      max_requests_per_day: 120,
      max_requests_per_week: 600,
      max_apps: 5,
      max_members: 10,
      history_days: 180,
      trial_days: 14,
      one_time_enabled: true,
      one_time_discount_percent: 25,
      one_time_duration_days: 30,
      addon_extraRequests: 4,
      addon_extraApps: 5,
      addon_extraMembers: 5,
      addon_extendedHistory: 8,
      ai_enabled: true,
      ai_priority: false,
      support_level: 'priority',
      is_free: false,
      is_custom: false,
      is_public: true,
      is_featured: false,
      is_active: true,
      display_order: 25,
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const payload = {
        ...form,
        monthly_price_usd: Number(form.monthly_price_usd),
        yearly_price_usd: Number(form.yearly_price_usd),
        max_requests: Number(form.max_requests),
        max_requests_per_day: Number(form.max_requests_per_day ?? -1),
        max_requests_per_week: Number(form.max_requests_per_week ?? -1),
        max_apps: Number(form.max_apps),
        max_members: Number(form.max_members),
        history_days: Number(form.history_days),
        trial_days: Number(form.trial_days),
        one_time_enabled: Boolean(form.one_time_enabled),
        one_time_discount_percent: Number(form.one_time_discount_percent ?? 0),
        one_time_duration_days: Number(form.one_time_duration_days ?? 30),
        addon_prices: {
          extraRequests: Number(form.addon_extraRequests ?? 4),
          extraApps: Number(form.addon_extraApps ?? 5),
          extraMembers: Number(form.addon_extraMembers ?? 5),
          extendedHistory: Number(form.addon_extendedHistory ?? 8),
        },
        display_order: Number(form.display_order),
      };
      if (!creating) {
        const accepted = await confirm({
          title: isFr ? 'Appliquer les modifications du forfait ?' : 'Apply plan changes?',
          message: isFr
            ? 'Les nouveaux prix et quotas seront utilisés pour les prochains abonnements et affichés dans les parcours clients.'
            : 'The updated price and quotas will be used for future subscriptions and shown in customer flows.',
          confirmLabel: isFr ? 'Appliquer les changements' : 'Apply changes',
        });
        if (!accepted) return;
      }
      if (creating) {
        await masterApi.createPlan(payload);
        setFeedback(isFr ? 'Plan créé avec succès.' : 'Plan created.');
      } else {
        await masterApi.updatePlan(editing.id, payload);
        setFeedback(isFr ? 'Plan mis à jour (répercuté sur Landing & Onboarding).' : 'Plan updated cleanly.');
      }
      setEditing(null);
      setCreating(false);
      await loadPlans();
    } catch (err) {
      setError(err.message);
    }
  };

  const toggleArchive = async (plan) => {
    if (plan.is_active) {
      const accepted = await confirm({
        title: isFr ? 'Archiver ce forfait ?' : 'Archive this plan?',
        message: isFr
          ? `« ${plan.name_fr} » ne sera plus proposé aux nouvelles organisations. Les abonnements existants seront conservés.`
          : `“${plan.name_en}” will no longer be offered to new organizations. Existing subscriptions will be preserved.`,
        confirmLabel: isFr ? 'Archiver le forfait' : 'Archive plan',
        danger: true,
      });
      if (!accepted) return;
    }
    try {
      if (plan.is_active) {
        await masterApi.archivePlan(plan.id);
        setFeedback(isFr ? `Plan « ${plan.name_fr} » archivé.` : `Plan “${plan.name_en}” archived.`);
      } else {
        await masterApi.restorePlan(plan.id);
        setFeedback(isFr ? `Plan « ${plan.name_fr} » restauré.` : `Plan “${plan.name_en}” restored.`);
      }
      await loadPlans();
    } catch (err) {
      setError(err.message);
    }
  };

  const permanentlyDelete = async (plan) => {
    const accepted = await confirm({
      title: isFr ? 'Supprimer définitivement ce forfait ?' : 'Permanently delete this plan?',
      message: isFr
        ? 'Cette action est irréversible. Les organisations qui utilisent ce forfait peuvent empêcher sa suppression.'
        : 'This action cannot be undone. Organizations currently using this plan may prevent deletion.',
      requireText: plan.slug,
      confirmLabel: isFr ? 'Supprimer définitivement' : 'Permanently delete',
      danger: true,
    });
    if (!accepted) return;
    try {
      await masterApi.deletePlan(plan.id);
      setFeedback(isFr ? 'Plan supprimé définitivement.' : 'Plan permanently deleted.');
      await loadPlans();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
            CATALOGUE & QUOTAS
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
            {isFr ? 'Plans Tarifaires & Quotas' : 'Pricing Plans & Quotas'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {isFr
              ? 'Les prix USD sont automatiquement convertis selon la devise du pays sur la Landing Page et l’Onboarding.'
              : 'USD base prices are converted dynamically per visitor country across Landing & Onboarding.'}
          </p>
        </div>
        <button
          onClick={openCreate}
          className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
        >
          <Plus className="h-4 w-4" />
          <span>{isFr ? 'Nouveau plan' : 'New Plan'}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-xl bg-red-50 text-red-600 text-xs">{error}</div>}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {plans.map((p) => (
          <div
            key={p.id}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between space-y-4 shadow-xs"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-mono uppercase text-slate-400">{p.slug}</span>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    {isFr ? p.name_fr : p.name_en}
                  </h3>
                </div>
                <div className="flex gap-1">
                  <button
                    onClick={() => openEdit(p)}
                    title={isFr ? 'Modifier le plan' : 'Edit plan'}
                    className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-indigo-600"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => toggleArchive(p)}
                    disabled={p.is_free}
                    title={p.is_active ? (isFr ? 'Archiver' : 'Archive') : (isFr ? 'Restaurer' : 'Restore')}
                    className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-amber-600 disabled:opacity-40"
                  >
                    {p.is_active ? <Archive className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />}
                  </button>
                  <button
                    onClick={() => permanentlyDelete(p)}
                    title={isFr ? 'Suppression définitive' : 'Permanent deletion'}
                    className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950 text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                <p className="text-xl font-extrabold font-mono text-indigo-600 dark:text-indigo-400">
                  {p.is_custom ? 'Sur-Mesure' : `$${p.monthly_price_usd}/m`}
                </p>
                {!p.is_custom && (
                  <p className="text-[11px] text-slate-400 font-mono">
                    Annuel : ${p.yearly_price_usd}/mois
                  </p>
                )}
              </div>

              <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300 font-mono">
                <p>Req/mois : <strong>{p.max_requests < 0 ? '∞' : p.max_requests}</strong></p>
                <p>Cadence : <strong>{p.max_requests_per_day > 0 ? `${p.max_requests_per_day}/j` : '∞/j'} · {p.max_requests_per_week > 0 ? `${p.max_requests_per_week}/sem` : '∞/sem'}</strong></p>
                <p>Apps max : <strong>{p.max_apps < 0 ? '∞' : p.max_apps}</strong></p>
                <p>Membres : <strong>{p.max_members < 0 ? '∞' : p.max_members}</strong></p>
                <p>Historique : <strong>{p.history_days < 0 ? '∞' : `${p.history_days}j`}</strong></p>
                {p.one_time_enabled && !p.is_free && !p.is_custom && (
                  <p className="text-emerald-600 dark:text-emerald-400">One-Time : <strong>-{Math.round(p.one_time_discount_percent || 0)}% ({p.one_time_duration_days || 30}j)</strong></p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-[10px] font-bold uppercase">
              {p.is_active ? (
                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">{isFr ? 'Actif' : 'Active'}</span>
              ) : (
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600">{isFr ? 'Archivé' : 'Archived'}</span>
              )}
              {p.is_public ? (
                <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">Public</span>
              ) : (
                <span className="px-2 py-0.5 rounded bg-violet-50 text-violet-700">VIP Back-Office</span>
              )}
              {p.is_featured && <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700">Featured</span>}
            </div>
          </div>
        ))}
      </div>

      {(editing || creating) && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-indigo-600" />
                <span>{creating ? (isFr ? 'Créer un plan' : 'Create Plan') : `Modifier : ${editing.slug}`}</span>
              </h2>
              <button
                onClick={() => {
                  setEditing(null);
                  setCreating(false);
                }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {creating && (
                <input
                  required
                  placeholder="slug (ex: growth)"
                  value={form.slug}
                  onChange={(e) => setForm({ ...form, slug: e.target.value })}
                  className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              )}
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Nom FR *</label>
                <input
                  required
                  value={form.name_fr}
                  onChange={(e) => setForm({ ...form, name_fr: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Name EN *</label>
                <input
                  required
                  value={form.name_en}
                  onChange={(e) => setForm({ ...form, name_en: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Prix Mensuel (USD)</label>
                <input
                  type="number"
                  step="0.01"
                  value={form.monthly_price_usd}
                  onChange={(e) => setForm({ ...form, monthly_price_usd: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Prix Annuel / mois (USD)</label>
                <input
                  type="number"
                  step="0.01"
                  value={form.yearly_price_usd}
                  onChange={(e) => setForm({ ...form, yearly_price_usd: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Requêtes / mois (-1 = ∞)</label>
                <input
                  type="number"
                  value={form.max_requests}
                  onChange={(e) => setForm({ ...form, max_requests: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Max / jour (-1 = ∞)</label>
                <input
                  type="number"
                  value={form.max_requests_per_day}
                  onChange={(e) => setForm({ ...form, max_requests_per_day: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Max / semaine (-1 = ∞)</label>
                <input
                  type="number"
                  value={form.max_requests_per_week}
                  onChange={(e) => setForm({ ...form, max_requests_per_week: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Apps max (-1 = ∞)</label>
                <input
                  type="number"
                  value={form.max_apps}
                  onChange={(e) => setForm({ ...form, max_apps: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Membres max (-1 = ∞)</label>
                <input
                  type="number"
                  value={form.max_members}
                  onChange={(e) => setForm({ ...form, max_members: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Rétention (jours, -1 = ∞)</label>
                <input
                  type="number"
                  value={form.history_days}
                  onChange={(e) => setForm({ ...form, history_days: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Remise One-Time (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="90"
                  value={form.one_time_discount_percent}
                  onChange={(e) => setForm({ ...form, one_time_discount_percent: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Durée One-Time défaut (jours)</label>
                <input
                  type="number"
                  min="1"
                  max="365"
                  value={form.one_time_duration_days}
                  onChange={(e) => setForm({ ...form, one_time_duration_days: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>

              <div className="sm:col-span-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Tarifs ressources supplémentaires One-Time (USD / mois de base)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="text-[10px] text-slate-400">+500 analyses ($)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={form.addon_extraRequests}
                      onChange={(e) => setForm({ ...form, addon_extraRequests: e.target.value })}
                      className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-transparent"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400">+1 app ($)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={form.addon_extraApps}
                      onChange={(e) => setForm({ ...form, addon_extraApps: e.target.value })}
                      className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-transparent"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400">+2 membres ($)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={form.addon_extraMembers}
                      onChange={(e) => setForm({ ...form, addon_extraMembers: e.target.value })}
                      className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-transparent"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400">+90j hist. ($)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={form.addon_extendedHistory}
                      onChange={(e) => setForm({ ...form, addon_extendedHistory: e.target.value })}
                      className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-transparent"
                    />
                  </div>
                </div>
              </div>

              <div className="sm:col-span-2 flex flex-wrap gap-4 pt-2">
                {[
                  ['is_active', 'Actif'],
                  ['is_public', 'Public (Landing)'],
                  ['is_featured', 'Mis en avant'],
                  ['is_custom', 'VIP / Sur-mesure'],
                  ['one_time_enabled', 'Activer en Paiement Unique'],
                ].map(([key, label]) => (
                  <label key={key} className="inline-flex items-center gap-2 font-semibold">
                    <input
                      type="checkbox"
                      checked={Boolean(form[key])}
                      onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              <div className="sm:col-span-2 flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(null);
                    setCreating(false);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  {isFr ? 'Annuler' : 'Cancel'}
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-indigo-600 text-white font-bold flex items-center gap-1.5">
                  <Save className="h-3.5 w-3.5" />
                  <span>{isFr ? 'Enregistrer' : 'Save'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
