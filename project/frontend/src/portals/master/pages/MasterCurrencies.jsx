import React, { useEffect, useState } from 'react';
import { CheckCircle2, DollarSign, Edit3, Plus, RefreshCw, RotateCcw, Save, X } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { masterApi } from '../masterApi';
import { useConfirm } from '../../../shared/components/ConfirmDialog';

export default function MasterCurrencies() {
  const { language } = useLanguage();
  const confirm = useConfirm();
  const isFr = language === 'fr';
  const [rows, setRows] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    code: '',
    symbol: '',
    name_fr: '',
    name_en: '',
    rate_from_usd: 1,
    decimals: 2,
    is_active: true,
    is_manual_override: true,
  });
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const loadData = async () => {
    try {
      setRows((await masterApi.getCurrencies()) || []);
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const openEdit = (r) => {
    setForm({
      code: r.code,
      symbol: r.symbol,
      name_fr: r.name_fr,
      name_en: r.name_en,
      rate_from_usd: r.rate_from_usd,
      decimals: r.decimals,
      is_active: r.is_active,
      is_manual_override: Boolean(r.is_manual_override),
    });
    setModalOpen(true);
  };

  const openNew = () => {
    setForm({
      code: '',
      symbol: '',
      name_fr: '',
      name_en: '',
      rate_from_usd: 1,
      decimals: 2,
      is_active: true,
      is_manual_override: true,
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    const accepted = await confirm({
      title: isFr ? 'Enregistrer ce taux de change ?' : 'Save this exchange rate?',
      message: isFr
        ? `Le taux ${form.code || 'de cette devise'} pourra modifier les montants affichés aux organisations concernées.`
        : `The ${form.code || 'currency'} rate may change amounts displayed to affected organizations.`,
      confirmLabel: isFr ? 'Enregistrer le taux' : 'Save rate',
    });
    if (!accepted) return;
    try {
      await masterApi.upsertCurrency({
        ...form,
        rate_from_usd: Number(form.rate_from_usd),
        decimals: Number(form.decimals),
      });
      setModalOpen(false);
      setFeedback(isFr ? 'Devise enregistrée et taux mis à jour.' : 'Currency rate saved.');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRefreshMarketRates = async () => {
    setError('');
    setFeedback('');
    setRefreshing(true);
    try {
      const result = await masterApi.refreshCurrencies();
      await loadData();
      setFeedback(
        isFr
          ? `${result.updated} taux actualisés depuis ${result.source} (${result.rate_as_of ? new Date(result.rate_as_of).toLocaleString('fr-FR') : '—'}).`
          : `${result.updated} rates refreshed from ${result.source} (${result.rate_as_of ? new Date(result.rate_as_of).toLocaleString('en-US') : '—'}).`
      );
    } catch (err) {
      setError(err.message || (isFr ? 'Échec de l’actualisation des taux.' : 'Rate refresh failed.'));
    } finally {
      setRefreshing(false);
    }
  };

  const resetToMarketRate = async (code) => {
    const accepted = await confirm({
      title: isFr ? 'Revenir au taux du marché ?' : 'Restore the market rate?',
      message: isFr
        ? `Le remplacement manuel du taux ${code} sera retiré et le taux de marché sera réappliqué.`
        : `The manual override for ${code} will be removed and the market rate restored.`,
      confirmLabel: isFr ? 'Utiliser le taux du marché' : 'Use market rate',
    });
    if (!accepted) return;
    setError('');
    setFeedback('');
    try {
      await masterApi.useMarketCurrencyRate(code);
      await loadData();
      setFeedback(isFr ? `Le taux ${code} suit maintenant la source marché.` : `${code} now follows the market feed.`);
    } catch (err) {
      setError(err.message || (isFr ? 'Impossible de restaurer le taux marché.' : 'Could not restore the market rate.'));
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
            CONVERSION MULTI-DEVISES
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
            {isFr ? 'Devises & Taux de Change' : 'Currencies & Exchange Rates'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {isFr
              ? 'Taux de référence quotidiens ; les overrides manuels restent sous contrôle Master.'
              : 'Daily reference rates; manual overrides remain under Master control.'}
          </p>
          <p className="text-[10px] text-slate-400 mt-1">
            {isFr ? 'Source : ExchangeRate-API Open Access · cours indicatifs, pas une cotation temps réel.' : 'Source: ExchangeRate-API Open Access · indicative rates, not live exchange trading quotes.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleRefreshMarketRates}
            disabled={refreshing}
            className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-bold flex items-center gap-1.5"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? (isFr ? 'Actualisation…' : 'Refreshing…') : (isFr ? 'Actualiser les taux' : 'Refresh rates')}</span>
          </button>
          <button
            onClick={openNew}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus className="h-4 w-4" />
            <span>{isFr ? 'Ajouter une devise' : 'Add Currency'}</span>
          </button>
        </div>
      </div>

      {error && <div className="p-3 rounded-xl bg-red-50 text-red-600 text-xs">{error}</div>}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200/80 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500 font-bold">
            <tr>
              <th className="px-4 py-3">Code</th>
              <th className="px-4 py-3">{isFr ? 'Symbole' : 'Symbol'}</th>
              <th className="px-4 py-3">{isFr ? 'Nom' : 'Name'}</th>
              <th className="px-4 py-3">{isFr ? 'Taux (1 USD =)' : 'Rate (1 USD =)'}</th>
              <th className="px-4 py-3">{isFr ? 'Décimales' : 'Decimals'}</th>
              <th className="px-4 py-3">{isFr ? 'Statut' : 'Status'}</th>
              <th className="px-4 py-3">{isFr ? 'Source / mise à jour' : 'Source / updated'}</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="px-4 py-3 font-mono font-bold text-indigo-600">{r.code}</td>
                <td className="px-4 py-3 font-mono">{r.symbol}</td>
                <td className="px-4 py-3">{isFr ? r.name_fr : r.name_en}</td>
                <td className="px-4 py-3 font-mono font-bold">{r.rate_from_usd}</td>
                <td className="px-4 py-3 font-mono">{r.decimals}</td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${r.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                    {r.is_active ? 'Actif' : 'Inactif'}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${r.is_manual_override ? 'bg-amber-50 text-amber-700' : 'bg-sky-50 text-sky-700'}`}>
                    {r.is_manual_override ? (isFr ? 'Override manuel' : 'Manual override') : (r.rate_source || 'seed')}
                  </span>
                  <p className="text-[10px] text-slate-400 mt-1">
                    {r.rate_as_of ? new Date(r.rate_as_of).toLocaleString(isFr ? 'fr-FR' : 'en-US') : (isFr ? 'Date inconnue' : 'Unknown date')}
                  </p>
                </td>
                <td className="px-4 py-3 text-right">
                  {r.is_manual_override && (
                    <button
                      onClick={() => resetToMarketRate(r.code)}
                      title={isFr ? 'Reprendre le taux marché' : 'Use market rate'}
                      className="p-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950 text-emerald-600"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => openEdit(r)}
                    className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-indigo-600"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold flex items-center gap-2">
                <DollarSign className="h-4 w-4 text-indigo-600" />
                <span>{form.code || (isFr ? 'Nouvelle devise' : 'New Currency')}</span>
              </h2>
              <button onClick={() => setModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Code ISO *</label>
                <input
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Symbole *</label>
                <input
                  required
                  value={form.symbol}
                  onChange={(e) => setForm({ ...form, symbol: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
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
                <label className="text-[10px] font-bold uppercase text-slate-400">Taux (1 USD =)</label>
                <input
                  required
                  type="number"
                  step="0.0001"
                  value={form.rate_from_usd}
                  onChange={(e) => setForm({ ...form, rate_from_usd: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Décimales</label>
                <input
                  required
                  type="number"
                  min={0}
                  max={4}
                  value={form.decimals}
                  onChange={(e) => setForm({ ...form, decimals: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              </div>
              <label className="col-span-2 inline-flex items-center gap-2 font-semibold pt-1">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                />
                <span>{isFr ? 'Devise active' : 'Active currency'}</span>
              </label>
              <label className="col-span-2 inline-flex items-center gap-2 font-semibold pt-1">
                <input
                  type="checkbox"
                  checked={Boolean(form.is_manual_override)}
                  onChange={(e) => setForm({ ...form, is_manual_override: e.target.checked })}
                />
                <span>{isFr ? 'Garder ce taux comme override manuel' : 'Keep this as a manual rate override'}</span>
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
