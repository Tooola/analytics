import React, { useEffect, useState } from 'react';
import { Archive, CheckCircle2, Edit3, Package, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { masterApi } from '../masterApi';
import { useConfirm } from '../../../shared/components/ConfirmDialog';

export default function MasterAddons() {
  const { language } = useLanguage();
  const confirm = useConfirm();
  const isFr = language === 'fr';
  const [addons, setAddons] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    feature: '',
    label_fr: '',
    label_en: '',
    unit_fr: '',
    unit_en: '',
    unit_quantity: 1,
    default_price_usd: 10,
    available_plans: ['starter', 'enterprise'],
    is_active: true,
  });
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const loadData = async () => {
    try {
      setAddons((await masterApi.getAddons()) || []);
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const openEdit = (a) => {
    setForm({
      feature: a.feature,
      label_fr: a.label_fr,
      label_en: a.label_en,
      unit_fr: a.unit_fr || '',
      unit_en: a.unit_en || '',
      unit_quantity: a.unit_quantity,
      default_price_usd: a.default_price_usd,
      available_plans: a.available_plans || ['starter', 'enterprise'],
      is_active: a.is_active,
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    if (form.feature) {
      const accepted = await confirm({
        title: isFr ? 'Modifier le prix ou les limites de cet add-on ?' : 'Update this add-on?',
        message: isFr
          ? 'Les nouveaux achats utiliseront immédiatement ces informations.'
          : 'New purchases will use these updated details immediately.',
        confirmLabel: isFr ? 'Appliquer les changements' : 'Apply changes',
      });
      if (!accepted) return;
    }
    try {
      await masterApi.upsertAddon({
        ...form,
        unit_quantity: Number(form.unit_quantity),
        default_price_usd: Number(form.default_price_usd),
      });
      setModalOpen(false);
      setFeedback(isFr ? 'Add-on enregistré.' : 'Add-on saved.');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const toggleArchive = async (addon) => {
    if (addon.is_active) {
      const accepted = await confirm({
        title: isFr ? 'Archiver cet add-on ?' : 'Archive this add-on?',
        message: isFr
          ? `« ${addon.label_fr} » ne sera plus proposé à l’achat. Les extensions déjà activées restent valides jusqu’à leur échéance.`
          : `“${addon.label_en}” will no longer be available for purchase. Existing add-ons remain active until expiry.`,
        confirmLabel: isFr ? 'Archiver l’add-on' : 'Archive add-on',
        danger: true,
      });
      if (!accepted) return;
    }
    try {
      if (addon.is_active) {
        await masterApi.archiveAddon(addon.feature);
        setFeedback(isFr ? 'Add-on archivé.' : 'Add-on archived.');
      } else {
        await masterApi.restoreAddon(addon.feature);
        setFeedback(isFr ? 'Add-on restauré.' : 'Add-on restored.');
      }
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const permanentlyDelete = async (addon) => {
    const accepted = await confirm({
      title: isFr ? 'Supprimer définitivement cet add-on ?' : 'Permanently delete this add-on?',
      message: isFr
        ? 'Cette action est irréversible et n’est possible que si aucun client ne possède cet add-on.'
        : 'This action cannot be undone and is available only when no customer has this add-on.',
      requireText: addon.feature,
      confirmLabel: isFr ? 'Supprimer définitivement' : 'Permanently delete',
      danger: true,
    });
    if (!accepted) return;
    try {
      await masterApi.deleteAddon(addon.feature);
      setFeedback(isFr ? 'Add-on supprimé définitivement.' : 'Add-on permanently deleted.');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const togglePlan = (slug) => {
    setForm((prev) => ({
      ...prev,
      available_plans: prev.available_plans.includes(slug)
        ? prev.available_plans.filter((s) => s !== slug)
        : [...prev.available_plans, slug],
    }));
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
            EXTENSIONS & CAPACITÉ
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
            {isFr ? 'Catalogue Add-ons' : 'Add-ons Catalog'}
          </h1>
        </div>
        <button
          onClick={() =>
            openEdit({
              feature: '',
              label_fr: '',
              label_en: '',
              unit_fr: '',
              unit_en: '',
              unit_quantity: 100,
              default_price_usd: 9,
              available_plans: ['starter', 'enterprise'],
              is_active: true,
            })
          }
          className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
        >
          <Plus className="h-4 w-4" />
          <span>{isFr ? 'Ajouter un Add-on' : 'New Add-on'}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-xl bg-red-50 text-red-600 text-xs">{error}</div>}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {addons.map((a) => (
          <div
            key={a.id}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex items-start justify-between gap-4"
          >
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-indigo-600" />
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {isFr ? a.label_fr : a.label_en}
                </h3>
                {!a.is_active && <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 text-[9px] font-bold">{isFr ? 'Archivé' : 'Archived'}</span>}
              </div>
              <p className="text-xs text-slate-500 font-mono">
                {a.feature} • +{a.unit_quantity} ({isFr ? a.unit_fr : a.unit_en})
              </p>
              <p className="text-sm font-extrabold font-mono text-indigo-600">
                ${a.default_price_usd} USD / pack
              </p>
              <div className="flex gap-1.5 pt-1">
                {(a.available_plans || []).map((p) => (
                  <span key={p} className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-bold uppercase">
                    {p}
                  </span>
                ))}
              </div>
            </div>
            <div className="flex items-start gap-1">
              <button onClick={() => openEdit(a)} title={isFr ? 'Modifier' : 'Edit'} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-indigo-600">
                <Edit3 className="h-4 w-4" />
              </button>
              <button onClick={() => toggleArchive(a)} title={a.is_active ? (isFr ? 'Archiver' : 'Archive') : (isFr ? 'Restaurer' : 'Restore')} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-amber-600">
                {a.is_active ? <Archive className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />}
              </button>
              <button onClick={() => permanentlyDelete(a)} title={isFr ? 'Supprimer définitivement' : 'Permanently delete'} className="p-2 rounded-lg hover:bg-red-50 dark:hover:bg-red-950 text-red-600">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold">{isFr ? 'Configurer Add-on' : 'Configure Add-on'}</h2>
              <button onClick={() => setModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="grid grid-cols-2 gap-3 text-xs">
              <div className="col-span-2">
                <label className="text-[10px] font-bold uppercase text-slate-400">Clé feature *</label>
                <input
                  required
                  placeholder="extraRequests / extraApps / extraMembers / extendedHistory"
                  value={form.feature}
                  onChange={(e) => setForm({ ...form, feature: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Label FR *</label>
                <input
                  required
                  value={form.label_fr}
                  onChange={(e) => setForm({ ...form, label_fr: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Label EN *</label>
                <input
                  required
                  value={form.label_en}
                  onChange={(e) => setForm({ ...form, label_en: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Quantité pack</label>
                <input
                  type="number"
                  min={1}
                  value={form.unit_quantity}
                  onChange={(e) => setForm({ ...form, unit_quantity: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Prix (USD)</label>
                <input
                  type="number"
                  step="0.01"
                  value={form.default_price_usd}
                  onChange={(e) => setForm({ ...form, default_price_usd: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div className="col-span-2 flex flex-wrap gap-3">
                {['free', 'starter', 'enterprise', 'custom'].map((slug) => (
                  <label key={slug} className="inline-flex items-center gap-1.5 font-semibold">
                    <input
                      type="checkbox"
                      checked={form.available_plans.includes(slug)}
                      onChange={() => togglePlan(slug)}
                    />
                    <span className="uppercase">{slug}</span>
                  </label>
                ))}
              </div>
              <label className="col-span-2 inline-flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
                <span>{isFr ? 'Add-on actif (visible dans le portail client)' : 'Add-on active (visible in client portal)'}</span>
              </label>
              <div className="col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold">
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
