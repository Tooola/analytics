import React, { useEffect, useState } from 'react';
import { CheckCircle2, CreditCard, Inbox, Mail, Plus, Send, X } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { masterApi } from '../masterApi';
import { useConfirm } from '../../../shared/components/ConfirmDialog';

export default function MasterPaymentsLeads({ forcedTab = null }) {
  const { language } = useLanguage();
  const confirm = useConfirm();
  const isFr = language === 'fr';

  const [tab, setTab] = useState(forcedTab || 'payments');
  const activeView = forcedTab || tab;
  const [payments, setPayments] = useState([]);
  const [leads, setLeads] = useState([]);
  const [orgs, setOrgs] = useState([]);
  const [plans, setPlans] = useState([]);
  const [currencyRates, setCurrencyRates] = useState([]);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualForm, setManualForm] = useState({
    org_id: '',
    plan_slug: 'enterprise',
    billing_cycle: 'monthly',
    amount: 59000,
    currency: 'XOF',
    amount_usd: 99,
    notes: '',
  });
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [replyLead, setReplyLead] = useState(null);
  const [replyForm, setReplyForm] = useState({ subject: '', message: '', language: 'fr' });
  const [replyBusy, setReplyBusy] = useState(false);

  const convertUsdToCurrency = (amountUsd, code) => {
    const rate = currencyRates.find((item) => item.code === code);
    if (!rate) return Number(amountUsd || 0);
    const raw = Number(amountUsd || 0) * Number(rate.rate_from_usd || 1);
    if (!rate.decimals) {
      return code === 'XOF' || code === 'XAF'
        ? Math.round(raw / 100) * 100
        : Math.round(raw);
    }
    return Number(raw.toFixed(rate.decimals));
  };

  const loadAll = async () => {
    try {
      const [pList, lList, oList, plList, cList] = await Promise.all([
        masterApi.getPayments(),
        masterApi.getLeads(),
        masterApi.getOrganizations(),
        masterApi.getPlans(),
        masterApi.getCurrencies(),
      ]);
      setPayments(pList || []);
      setLeads(lList || []);
      setOrgs(oList || []);
      setPlans(plList || []);
      setCurrencyRates(cList || []);
      if (oList?.length && !manualForm.org_id) {
        const currency = oList[0].currency || 'USD';
        const rate = (cList || []).find((item) => item.code === currency);
        const raw = Number(manualForm.amount_usd || 0) * Number(rate?.rate_from_usd || 1);
        const amount = !rate?.decimals && (currency === 'XOF' || currency === 'XAF')
          ? Math.round(raw / 100) * 100
          : Number(raw.toFixed(rate?.decimals ?? 2));
        setManualForm((prev) => ({ ...prev, org_id: oList[0].id, currency, amount }));
      }
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleManualSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const organization = orgs.find((item) => item.id === manualForm.org_id);
    const accepted = await confirm({
      title: isFr ? 'Enregistrer ce paiement manuel ?' : 'Record this manual payment?',
      message: isFr
        ? `Le forfait ${manualForm.plan_slug} sera activé pour ${organization?.name || 'cette organisation'} après enregistrement de ${Number(manualForm.amount).toLocaleString('fr-FR')} ${manualForm.currency}.`
        : `The ${manualForm.plan_slug} plan will be activated for ${organization?.name || 'this organization'} after recording ${Number(manualForm.amount).toLocaleString('en-US')} ${manualForm.currency}.`,
      confirmLabel: isFr ? 'Enregistrer et activer' : 'Record and activate',
    });
    if (!accepted) return;
    try {
      await masterApi.recordManualPayment({
        ...manualForm,
        amount: Number(manualForm.amount),
        amount_usd: Number(manualForm.amount_usd),
      });
      setManualOpen(false);
      setFeedback(isFr ? 'Paiement manuel enregistré et abonnement activé.' : 'Manual payment recorded.');
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleLeadStatus = async (leadId, status) => {
    await masterApi.updateLead(leadId, { status });
    await loadAll();
  };

  const openReply = (lead) => {
    setReplyLead(lead);
    setReplyForm({
      subject: '',
      message: '',
      language: isFr ? 'fr' : 'en',
    });
    setError('');
    setFeedback('');
  };

  const handleReplySubmit = async (e) => {
    e.preventDefault();
    if (!replyLead) return;
    const accepted = await confirm({
      title: isFr ? 'Envoyer cette réponse ?' : 'Send this reply?',
      message: isFr
        ? `Le message sera envoyé à ${replyLead.email}.`
        : `The message will be sent to ${replyLead.email}.`,
      confirmLabel: isFr ? 'Envoyer l’e-mail' : 'Send email',
    });
    if (!accepted) return;
    setReplyBusy(true);
    setError('');
    try {
      await masterApi.replyToLead(replyLead.id, {
        subject: replyForm.subject.trim() || null,
        message: replyForm.message,
        language: replyForm.language,
        mark_contacted: true,
      });
      setReplyLead(null);
      setFeedback(isFr ? `Réponse envoyée à ${replyLead.email}.` : `Reply sent to ${replyLead.email}.`);
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setReplyBusy(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
            {activeView === 'leads' ? 'PIPELINE COMMERCIAL' : 'FACTURATION'}
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
            {forcedTab === 'payments'
              ? (isFr ? 'Paiements & Transactions' : 'Payments & Transactions')
              : forcedTab === 'leads'
              ? (isFr ? 'Leads Contact & Demandes Sur-Mesure' : 'Contact Leads & Custom Inquiries')
              : (isFr ? 'Paiements & Demandes Sur-Mesure' : 'Payments & Enterprise Leads')}
          </h1>
        </div>
        {activeView === 'payments' && (
          <button
            onClick={() => setManualOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus className="h-4 w-4" />
            <span>{isFr ? 'Enregistrer paiement manuel' : 'Record Manual Payment'}</span>
          </button>
        )}
      </div>

      {/* Sub-tabs (shown only when not pinned by MasterPortalShell) */}
      {!forcedTab && (
      <div className="inline-flex p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 gap-1">
        <button
          onClick={() => setTab('payments')}
          className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
            activeView === 'payments' ? 'bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300' : 'text-slate-500'
          }`}
        >
          <CreditCard className="h-3.5 w-3.5" />
          <span>{isFr ? 'Transactions' : 'Payments'} ({payments.length})</span>
        </button>
        <button
          onClick={() => setTab('leads')}
          className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
            activeView === 'leads' ? 'bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300' : 'text-slate-500'
          }`}
        >
          <Inbox className="h-3.5 w-3.5" />
          <span>{isFr ? 'Leads Contact' : 'Contact Leads'} ({leads.length})</span>
        </button>
      </div>
      )}

      {error && <div className="p-3 rounded-xl bg-red-50 text-red-600 text-xs">{error}</div>}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{feedback}</span>
        </div>
      )}

      {activeView === 'payments' ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200/80 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500 font-bold">
              <tr>
                <th className="px-4 py-3">Organisation</th>
                <th className="px-4 py-3">Provider / Réf</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Montant</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    {isFr ? 'Aucune transaction.' : 'No payments.'}
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-bold">{p.org_name}</td>
                    <td className="px-4 py-3 font-mono">
                      <span className="uppercase font-bold text-indigo-600">{p.provider}</span> • {p.provider_ref}
                    </td>
                    <td className="px-4 py-3 uppercase">{p.plan_slug} ({p.billing_cycle})</td>
                    <td className="px-4 py-3 font-mono font-bold">
                      {p.amount} {p.currency} <span className="text-slate-400">(${p.amount_usd})</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold uppercase">
                        {p.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-400">
                      {p.created_at ? new Date(p.created_at).toLocaleDateString() : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-3">
          {leads.length === 0 ? (
            <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400">
              {isFr ? 'Aucune demande reçue depuis la Landing Page.' : 'No contact leads yet.'}
            </div>
          ) : (
            leads.map((l) => (
              <div
                key={l.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-wrap items-start justify-between gap-4"
              >
                <div className="space-y-1 max-w-2xl">
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {l.name} — <span className="text-indigo-600">{l.company || 'N/A'}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {l.email} • Volume estimé : <strong>{l.volume_estimate || '—'}</strong>
                  </p>
                  {l.message && <p className="text-xs text-slate-600 dark:text-slate-300 pt-1">{l.message}</p>}
                  {l.notes && (
                    <p className="text-[11px] text-slate-500 pt-1 whitespace-pre-wrap border-t border-slate-100 dark:border-slate-800 mt-2">
                      {l.notes}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openReply(l)}
                    className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold flex items-center gap-1.5"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    {isFr ? 'Répondre' : 'Reply'}
                  </button>
                  <select
                    value={l.status}
                    onChange={(e) => handleLeadStatus(l.id, e.target.value)}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-bold uppercase"
                  >
                    <option value="new">New</option>
                    <option value="contacted">Contacted</option>
                    <option value="converted">Converted</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {replyLead && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold">{isFr ? 'Répondre au lead' : 'Reply to lead'}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {replyLead.name} · {replyLead.email}
                </p>
              </div>
              <button onClick={() => setReplyLead(null)} aria-label="Fermer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleReplySubmit} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <label className="text-[10px] font-bold uppercase text-slate-400">
                  {isFr ? 'Langue' : 'Language'}
                  <select
                    value={replyForm.language}
                    onChange={(e) => setReplyForm({ ...replyForm, language: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                  >
                    <option value="fr">Français</option>
                    <option value="en">English</option>
                  </select>
                </label>
                <label className="text-[10px] font-bold uppercase text-slate-400">
                  {isFr ? 'Objet (optionnel)' : 'Subject (optional)'}
                  <input
                    value={replyForm.subject}
                    onChange={(e) => setReplyForm({ ...replyForm, subject: e.target.value })}
                    placeholder={isFr ? 'Modèle par défaut' : 'Default template'}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                  />
                </label>
              </div>
              <label className="block text-[10px] font-bold uppercase text-slate-400">
                {isFr ? 'Message' : 'Message'}
                <textarea
                  required
                  rows={8}
                  value={replyForm.message}
                  onChange={(e) => setReplyForm({ ...replyForm, message: e.target.value })}
                  placeholder={isFr ? 'Bonjour, merci pour votre demande…' : 'Hello, thank you for your request…'}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </label>
              <p className="text-[10px] text-slate-500">
                {isFr
                  ? 'Le lead passera au statut « Contacté » et une note sera ajoutée à son historique.'
                  : 'The lead will move to “Contacted” and a note will be added to its history.'}
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReplyLead(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  {isFr ? 'Annuler' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={replyBusy}
                  className="px-5 py-2 rounded-xl bg-indigo-600 text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {replyBusy ? '…' : isFr ? 'Envoyer la réponse' : 'Send reply'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {manualOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold">{isFr ? 'Enregistrer paiement manuel' : 'Manual Payment'}</h2>
              <button onClick={() => setManualOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleManualSubmit} className="space-y-3 text-xs">
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Organisation *' : 'Organization *'}</label>
                <select
                  required
                  value={manualForm.org_id}
                  onChange={(e) => {
                    const selected = orgs.find((item) => item.id === e.target.value);
                    const currency = selected?.currency || 'USD';
                    setManualForm((prev) => ({
                      ...prev,
                      org_id: e.target.value,
                      currency,
                      amount: convertUsdToCurrency(prev.amount_usd, currency),
                    }));
                  }}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({o.currency})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Forfait *' : 'Plan *'}</label>
                  <select
                    value={manualForm.plan_slug}
                    onChange={(e) => setManualForm({ ...manualForm, plan_slug: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={p.slug}>
                        {isFr ? p.name_fr : p.name_en}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Cycle' : 'Billing cycle'}</label>
                  <select
                    value={manualForm.billing_cycle}
                    onChange={(e) => setManualForm({ ...manualForm, billing_cycle: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                  >
                    <option value="monthly">{isFr ? 'Mensuel' : 'Monthly'}</option>
                    <option value="yearly">{isFr ? 'Annuel' : 'Yearly'}</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  required
                  placeholder={isFr ? 'Montant' : 'Amount'}
                  value={manualForm.amount}
                  onChange={(e) => {
                    const value = e.target.value;
                    const rate = Number(currencyRates.find((item) => item.code === manualForm.currency)?.rate_from_usd || 1);
                    setManualForm((prev) => ({
                      ...prev,
                      amount: value,
                      amount_usd: value === '' ? '' : (Number(value) / rate).toFixed(2),
                    }));
                  }}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
                <select
                  required
                  aria-label={isFr ? 'Devise du paiement' : 'Payment currency'}
                  value={manualForm.currency}
                  onChange={(e) => setManualForm((prev) => ({
                    ...prev,
                    currency: e.target.value,
                    amount: convertUsdToCurrency(prev.amount_usd, e.target.value),
                  }))}
                  className="px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono text-[11px]"
                >
                  {currencyRates.map((item) => <option key={item.code} value={item.code}>{item.code}</option>)}
                  {!currencyRates.some((item) => item.code === manualForm.currency) && <option value={manualForm.currency}>{manualForm.currency}</option>}
                </select>
                <input
                  type="number"
                  required
                  placeholder="USD"
                  value={manualForm.amount_usd}
                  onChange={(e) => setManualForm({ ...manualForm, amount_usd: e.target.value })}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <input
                placeholder={isFr ? 'Notes (virement, référence du reçu…) ' : 'Notes (bank transfer, receipt reference…)'}
                value={manualForm.notes}
                onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setManualOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold">
                  {isFr ? 'Annuler' : 'Cancel'}
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-indigo-600 text-white font-bold">
                  {isFr ? 'Activer et enregistrer' : 'Activate and record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
