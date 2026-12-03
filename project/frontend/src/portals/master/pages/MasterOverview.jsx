import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Building2,
  Cpu,
  CreditCard,
  Database,
  DollarSign,
  Inbox,
  Layers,
  ShieldCheck,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { masterApi } from '../masterApi';

function StatBox({ label, value, sub, icon: Icon, tone = 'indigo' }) {
  const tones = {
    indigo: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/70 dark:text-indigo-400',
    emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400',
    sky: 'bg-sky-50 text-sky-600 dark:bg-sky-950/70 dark:text-sky-400',
    amber: 'bg-amber-50 text-amber-600 dark:bg-amber-950/70 dark:text-amber-400',
    violet: 'bg-violet-50 text-violet-600 dark:bg-violet-950/70 dark:text-violet-400',
  };
  return (
    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
          <p className="mt-2 text-2xl font-extrabold font-mono text-slate-900 dark:text-white">{value}</p>
        </div>
        <div className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${tones[tone]}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
      <p className="mt-2.5 text-[11px] text-slate-400">{sub}</p>
    </div>
  );
}

export default function MasterOverview({ onNavigate }) {
  const { language } = useLanguage();
  const isFr = language === 'fr';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    masterApi
      .getOverview()
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const k = data?.kpis || {};
  const recentOrgs = data?.recent_orgs || [];
  const recentPayments = data?.recent_payments || [];
  const planDist = data?.plan_distribution || [];
  const displayCurrency = k.display_currency || 'USD';
  const displayLocale = isFr ? 'fr-FR' : 'en-US';
  const formatLocalMoney = (value) => {
    try {
      return new Intl.NumberFormat(displayLocale, {
        style: 'currency',
        currency: displayCurrency,
        maximumFractionDigits: k.display_currency_decimals ?? 2,
      }).format(Number(value) || 0);
    } catch {
      return `${k.display_currency_symbol || ''}${Number(value || 0).toLocaleString(displayLocale)} ${displayCurrency}`;
    }
  };
  const paymentStatusLabel = (value) => {
    const status = String(value || '').toLowerCase();
    const labels = {
      succeeded: isFr ? 'Réussi' : 'Succeeded',
      completed: isFr ? 'Terminé' : 'Completed',
      pending: isFr ? 'En attente' : 'Pending',
      failed: isFr ? 'Échoué' : 'Failed',
    };
    return labels[status] || status.replace(/_/g, ' ');
  };
  const orgStatusLabel = (value) => {
    const status = String(value || '').toLowerCase();
    const labels = {
      active: isFr ? 'Actif' : 'Active',
      trial: isFr ? 'Essai' : 'Trial',
      onboarding: isFr ? 'Inscription' : 'Onboarding',
      pending_verification: isFr ? 'Vérification en attente' : 'Pending verification',
      suspended: isFr ? 'Suspendue' : 'Suspended',
      past_due: isFr ? 'Paiement en retard' : 'Past due',
      cancelled: isFr ? 'Annulée' : 'Cancelled',
    };
    return labels[status] || status.replace(/_/g, ' ');
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="h-11 w-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20 shrink-0">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              ITTIQ MASTER CONSOLE
            </p>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {isFr ? 'Pilotage Global SaaS & Moteur' : 'Global SaaS & Engine Overview'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {isFr
                ? 'Supervision temps réel des organisations, revenus, quotas, connecteurs et configuration plateforme.'
                : 'Real-time supervision of tenant organizations, revenue, quotas, apps, and platform configuration.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigate('organizations')}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5"
          >
            <Building2 className="h-3.5 w-3.5 text-indigo-500" />
            <span>{isFr ? 'Organisations' : 'Organizations'}</span>
          </button>
          <button
            onClick={() => onNavigate('settings')}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-sm shadow-indigo-600/25 transition-colors flex items-center gap-1.5"
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>{isFr ? 'Configuration SMTP / Paiements' : 'SMTP & Payments Config'}</span>
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatBox
          label={isFr ? 'Organisations inscrites' : 'Registered Organizations'}
          value={loading ? '—' : k.total_orgs ?? 0}
          sub={isFr
            ? `${k.active_orgs ?? 0} actives • ${k.trial_orgs ?? 0} en essai • ${k.suspended_orgs ?? 0} suspendues`
            : `${k.active_orgs ?? 0} active • ${k.trial_orgs ?? 0} on trial • ${k.suspended_orgs ?? 0} suspended`}
          icon={Building2}
          tone="indigo"
        />
        <StatBox
          label={`${isFr ? 'MRR estimé' : 'Estimated MRR'} (${displayCurrency})`}
          value={loading ? '—' : formatLocalMoney(k.mrr_local)}
          sub={`${isFr ? 'Revenus encaissés (cumul)' : 'Collected revenue (lifetime)'} : ${formatLocalMoney(k.revenue_total_local)} · ≈ $${Number(k.mrr_usd || 0).toLocaleString('en-US')} USD · ${k.display_country || '—'}`}
          icon={DollarSign}
          tone="emerald"
        />
        <StatBox
          label={isFr ? 'Applications & Analyses' : 'Apps & Analysis Runs'}
          value={loading ? '—' : k.total_runs ?? 0}
          sub={`${k.total_apps ?? 0} apps • ${k.total_insights ?? 0} insights IA`}
          icon={Layers}
          tone="sky"
        />
        <StatBox
          label={isFr ? 'Leads & Membres' : 'Leads & Members'}
          value={loading ? '—' : `${k.new_leads_count ?? 0} leads`}
          sub={isFr
            ? `${k.total_members ?? 0} membres clients • IA : ${(k.ai_provider || 'mock').toUpperCase()}`
            : `${k.total_members ?? 0} client members • AI: ${(k.ai_provider || 'mock').toUpperCase()}`}
          icon={Users}
          tone="violet"
        />
      </div>

      {/* Plan Distribution & Quick Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-600" />
            <span>{isFr ? 'Répartition des forfaits' : 'Plan Distribution'}</span>
          </h2>
          {planDist.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">
              {isFr ? 'Aucune organisation créée pour le moment.' : 'No organizations created yet.'}
            </p>
          ) : (
            <div className="space-y-3">
              {planDist.map((item) => {
                const total = Math.max(1, k.total_orgs || 1);
                const pct = Math.round((item.count / total) * 100);
                return (
                  <div key={item.plan} className="space-y-1">
                    <div className="flex justify-between text-xs font-semibold">
                      <span className="uppercase text-slate-700 dark:text-slate-200">{item.plan}</span>
                      <span className="font-mono text-slate-500">
                        {item.count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div className="h-full rounded-full bg-indigo-600" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Shortcut Grid */}
        <div className="lg:col-span-2 rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white p-6 border border-indigo-900/50 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-400" />
                <span>{isFr ? 'Actions rapides Master Admin' : 'Master Admin Quick Controls'}</span>
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                {isFr
                  ? 'Toute modification de prix, quota, devise, CMS ou SMTP prend effet en temps réel.'
                  : 'Every change to plans, quotas, rates, CMS, or SMTP applies immediately.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { tab: 'organizations', icon: Building2, title: isFr ? 'Créer une Org / VIP' : 'Create Org / VIP' },
              { tab: 'plans', icon: CreditCard, title: isFr ? 'Plans & Tarifs USD' : 'Plans & Pricing' },
              { tab: 'currencies', icon: DollarSign, title: isFr ? 'Devises & Taux' : 'Currencies & Rates' },
              { tab: 'payments', icon: Inbox, title: isFr ? 'Paiements & Leads' : 'Payments & Leads' },
              { tab: 'cms', icon: Database, title: isFr ? 'CMS Landing FR/EN' : 'Landing CMS FR/EN' },
              { tab: 'quick-test', icon: Zap, title: isFr ? 'Moteur Test Rapide' : 'Engine Quick Test' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.tab}
                  onClick={() => onNavigate(item.tab)}
                  className="p-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-left flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="flex items-center gap-2 text-xs font-bold">
                    <Icon className="h-4 w-4 text-indigo-300 shrink-0" />
                    <span>{item.title}</span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Recent Orgs & Recent Payments */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold">{isFr ? 'Dernières organisations' : 'Recent Organizations'}</h3>
            <button onClick={() => onNavigate('organizations')} className="text-xs font-semibold text-indigo-600 hover:underline">
              {isFr ? 'Gérer' : 'Manage'} →
            </button>
          </div>
          {recentOrgs.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              {isFr ? 'Aucune organisation inscrite.' : 'No organizations yet.'}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentOrgs.map((o) => (
                <div key={o.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{o.name}</p>
                    <p className="text-[11px] text-slate-400">
                      {o.country} ({o.currency}) • {o.requests_this_month}/{o.max_requests < 0 ? '∞' : o.max_requests} {isFr ? 'req.' : 'req.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 text-[10px] font-bold uppercase">
                      {o.plan_slug}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-bold uppercase">
                      {orgStatusLabel(o.status)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold">{isFr ? 'Derniers paiements' : 'Recent Payments'}</h3>
            <button onClick={() => onNavigate('payments')} className="text-xs font-semibold text-indigo-600 hover:underline">
              {isFr ? 'Voir tout' : 'View all'} →
            </button>
          </div>
          {recentPayments.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              {isFr ? 'Aucune transaction enregistrée.' : 'No payments recorded yet.'}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentPayments.map((p) => (
                <div key={p.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{p.org_name}</p>
                    <p className="text-[11px] text-slate-400 uppercase">
                      {p.provider} • {p.plan_slug}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono font-bold text-slate-900 dark:text-white">
                      {formatLocalMoney(p.display_amount)}
                    </p>
                    <p className="text-[9px] text-slate-400">{p.amount} {p.currency}</p>
                    <span className={`text-[10px] font-bold uppercase ${p.status === 'failed' ? 'text-red-600' : p.status === 'pending' ? 'text-amber-600' : 'text-emerald-600'}`}>{paymentStatusLabel(p.status)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
