import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Circle,
  Clock,
  Cpu,
  Key,
  Layers,
  Settings,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useLanguage } from '../../../i18n/LanguageContext';
import { useClientAuth } from '../ClientAuthContext';
import { clientApi } from '../clientApi';

function KpiStatCard({ title, value, subtext, icon: Icon, accent = 'indigo', progress = null }) {
  const palette = {
    indigo: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/70 dark:text-indigo-400',
    sky: 'bg-sky-50 text-sky-600 dark:bg-sky-950/70 dark:text-sky-400',
    emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400',
    violet: 'bg-violet-50 text-violet-600 dark:bg-violet-950/70 dark:text-violet-400',
  };

  return (
    <div className="group rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-indigo-200 dark:hover:border-indigo-800/70 transition-all">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{title}</p>
          <p className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white font-mono">
            {value}
          </p>
        </div>
        <div className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${palette[accent] || palette.indigo}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>

      {progress !== null && (
        <div className="mt-3 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full rounded-full bg-indigo-600 transition-all duration-500"
            style={{ width: `${Math.min(100, Math.max(progress > 0 ? 4 : 0, progress))}%` }}
          />
        </div>
      )}

      <p className="mt-2.5 text-[11px] font-medium text-slate-400 dark:text-slate-500 truncate">
        {subtext}
      </p>
    </div>
  );
}

export default function ClientOverview({ onNavigateTab }) {
  const { language } = useLanguage();
  const { member, org } = useClientAuth();
  const isFr = language === 'fr';

  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [rangeDays, setRangeDays] = useState(7);

  useEffect(() => {
    let active = true;
    clientApi
      .getOverview()
      .then((data) => {
        if (active) setOverview(data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const stats = overview?.stats || {
    requests_this_month: org?.requests_this_month ?? 0,
    max_requests: org?.max_requests ?? 50,
    apps_count: 0,
    max_apps: org?.max_apps ?? 1,
    datasets_count: 0,
    runs_count: 0,
    insights_count: 0,
    members_count: 1,
    max_members: org?.max_members ?? 1,
  };

  const quotaPct =
    stats.max_requests > 0
      ? Math.min(100, Math.round((stats.requests_this_month / stats.max_requests) * 100))
      : 0;

  const chartData = useMemo(() => {
    const raw = overview?.activity_series || [];
    if (!raw.length) {
      return Array.from({ length: rangeDays }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() - (rangeDays - 1 - i));
        return {
          label: d.toISOString().slice(5, 10),
          runs: 0,
          insights: 0,
        };
      });
    }
    return raw.slice(-rangeDays);
  }, [overview, rangeDays]);

  const checklist = overview?.checklist || {
    email_verified: Boolean(member?.email_verified),
    onboarding_completed: Boolean(org?.onboarding_completed),
    has_first_run: false,
    has_connected_app: false,
  };

  const checklistItems = [
    {
      id: 'email',
      label: isFr ? 'Compte & e-mail vérifiés' : 'Account & email verified',
      done: checklist.email_verified,
      actionTab: 'settings',
    },
    {
      id: 'onboarding',
      label: isFr ? 'Organisation & forfait activés' : 'Organization & plan active',
      done: checklist.onboarding_completed,
      actionTab: 'settings',
    },
    {
      id: 'first_run',
      label: isFr ? 'Exécuter un premier Test Rapide IA' : 'Run your first Quick AI Analysis',
      done: checklist.has_first_run,
      actionTab: 'quick-test',
      cta: isFr ? 'Tester' : 'Run',
    },
    {
      id: 'first_app',
      label: isFr ? 'Connecter une application via clé API' : 'Connect an app via API key',
      done: checklist.has_connected_app,
      actionTab: 'apps',
      cta: isFr ? 'Configurer' : 'Setup',
    },
  ];
  const doneCount = checklistItems.filter((item) => item.done).length;
  const setupPct = Math.round((doneCount / checklistItems.length) * 100);

  const recentRuns = overview?.recent_runs || [];
  const typeBreakdown = overview?.analysis_type_breakdown || [];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Top Executive Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="h-11 w-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20 shrink-0">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              {isFr ? 'CENTRE DE COMMANDE' : 'COMMAND CENTER'}
            </p>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              {isFr ? 'Tableau de bord' : 'Overview'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isFr
                ? `Vue d'ensemble de l'activité analytique et des opérations de ${org?.name || 'votre organisation'}.`
                : `Real-time overview of analytical activity and operations for ${org?.name || 'your organization'}.`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <button
            onClick={() => onNavigateTab('settings')}
            className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5"
          >
            <Settings className="h-3.5 w-3.5 text-slate-400" />
            <span>{isFr ? 'Paramètres' : 'Settings'}</span>
          </button>
          <button
            onClick={() => onNavigateTab('quick-test')}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-sm shadow-indigo-600/25 transition-all flex items-center gap-1.5"
          >
            <Zap className="h-3.5 w-3.5" />
            <span>{isFr ? 'Nouvelle analyse rapide' : 'New Quick Analysis'}</span>
          </button>
        </div>
      </div>

      {/* 4 Real Activity KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiStatCard
          title={isFr ? 'Analyses consommées (mois)' : 'Analyses used (month)'}
          value={`${stats.requests_this_month} / ${stats.max_requests < 0 ? '∞' : stats.max_requests}`}
          subtext={
            stats.max_requests < 0
              ? isFr
                ? 'Volume illimité actif'
                : 'Unlimited volume active'
              : isFr
              ? `${quotaPct}% du quota · ${org?.max_requests_per_day > 0 ? `${org?.requests_today ?? 0}/${org.max_requests_per_day} ajd` : ''} ${org?.max_requests_per_week > 0 ? `· ${org?.requests_this_week ?? 0}/${org.max_requests_per_week} sem` : ''}`.trim()
              : `${quotaPct}% used · ${org?.max_requests_per_day > 0 ? `${org?.requests_today ?? 0}/${org.max_requests_per_day} today` : ''} ${org?.max_requests_per_week > 0 ? `· ${org?.requests_this_week ?? 0}/${org.max_requests_per_week} wk` : ''}`.trim()
          }
          icon={TrendingUp}
          accent="indigo"
          progress={stats.max_requests > 0 ? quotaPct : null}
        />

        <KpiStatCard
          title={isFr ? 'Applications & Datasets' : 'Applications & Datasets'}
          value={stats.apps_count}
          subtext={
            isFr
              ? `${stats.datasets_count} dataset(s) • limite ${stats.max_apps < 0 ? '∞' : stats.max_apps}`
              : `${stats.datasets_count} dataset(s) • limit ${stats.max_apps < 0 ? '∞' : stats.max_apps}`
          }
          icon={Layers}
          accent="sky"
        />

        <KpiStatCard
          title={isFr ? 'Insights IA générés' : 'AI Insights Generated'}
          value={stats.insights_count}
          subtext={
            isFr
              ? `Sur ${stats.runs_count} exécution(s) enregistrée(s)`
              : `Across ${stats.runs_count} recorded run(s)`
          }
          icon={Sparkles}
          accent="violet"
        />

        <KpiStatCard
          title={isFr ? 'Moteur Analytique' : 'Analytics Engine'}
          value={overview?.engine?.status === 'operational' ? (isFr ? 'Actif' : 'Healthy') : (isFr ? 'Actif' : 'Healthy')}
          subtext={
            isFr
              ? `IA : ${(overview?.engine?.ai_provider || 'mock').toUpperCase()} • ${stats.members_count} membre(s)`
              : `AI: ${(overview?.engine?.ai_provider || 'mock').toUpperCase()} • ${stats.members_count} member(s)`
          }
          icon={Cpu}
          accent="emerald"
        />
      </div>

      {/* Main 2-column Row: Activity Chart (2/3) + Dark Activation Card (1/3) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Left 2/3: Activity Chart */}
        <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Activity className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                <span>{isFr ? 'Activité des analyses & insights' : 'Analyses & Insights Activity'}</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isFr
                  ? `Évolution quotidienne sur les ${rangeDays} derniers jours`
                  : `Daily evolution over the last ${rangeDays} days`}
              </p>
            </div>

            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
              {[7, 30].map((d) => (
                <button
                  key={d}
                  onClick={() => setRangeDays(d)}
                  className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all ${
                    rangeDays === d
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {d} {isFr ? 'jours' : 'days'}
                </button>
              ))}
            </div>
          </div>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                <defs>
                  <linearGradient id="clientRunsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#4f46e5" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="clientInsightsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="runs"
                  name={isFr ? 'Analyses' : 'Runs'}
                  stroke="#4f46e5"
                  strokeWidth={2.2}
                  fillOpacity={1}
                  fill="url(#clientRunsGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="insights"
                  name={isFr ? 'Insights' : 'Insights'}
                  stroke="#0ea5e9"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#clientInsightsGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {typeBreakdown.length > 0 && (
            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mr-1">
                {isFr ? 'Modules utilisés :' : 'Modules used:'}
              </span>
              {typeBreakdown.map((item) => (
                <span
                  key={item.type}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 capitalize"
                >
                  {item.type} <span className="font-mono text-indigo-600 dark:text-indigo-400">({item.count})</span>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Right 1/3: Dark Indigo Activation & Health Checklist (inspired by reference) */}
        <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white p-6 shadow-md border border-indigo-900/50 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-indigo-300 text-xs font-bold">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span>{isFr ? "Mise en route de l'espace" : 'Workspace Readiness'}</span>
              </div>
              <span className="text-xs font-mono font-bold text-indigo-200">{setupPct}%</span>
            </div>
            <p className="text-[11px] text-slate-300 mt-1.5 leading-relaxed">
              {isFr
                ? 'Suivez les étapes clés pour exploiter pleinement votre moteur décisionnel.'
                : 'Complete the key steps to unlock your full analytics workspace.'}
            </p>

            {/* Progress bar */}
            <div className="mt-4 h-2 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-400 to-sky-400 transition-all duration-500"
                style={{ width: `${setupPct}%` }}
              />
            </div>

            {/* Checklist Items */}
            <div className="mt-5 space-y-2.5">
              {checklistItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white/5 border border-white/10"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.done ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    ) : (
                      <Circle className="h-4 w-4 text-indigo-300/60 shrink-0" />
                    )}
                    <span className={`text-xs truncate ${item.done ? 'text-slate-200' : 'text-white font-medium'}`}>
                      {item.label}
                    </span>
                  </div>
                  {!item.done && item.cta && (
                    <button
                      onClick={() => onNavigateTab(item.actionTab)}
                      className="px-2.5 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-[11px] font-bold text-white shrink-0 transition-colors"
                    >
                      {item.cta}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <button
            onClick={() => onNavigateTab('quick-test')}
            className="mt-5 w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors"
          >
            <Zap className="h-3.5 w-3.5 text-amber-300" />
            <span>{isFr ? 'Lancer un Test Rapide maintenant' : 'Launch Quick Analysis now'}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom 2-column Row: Recent Runs + Operational Shortcuts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Recent Analyses */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Clock className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <span>{isFr ? 'Analyses récentes' : 'Recent Analyses'}</span>
            </h2>
            <button
              onClick={() => onNavigateTab('history')}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
            >
              <span>{isFr ? 'Voir tout' : 'View all'}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          {loading ? (
            <div className="py-10 text-center text-xs text-slate-400">
              {isFr ? 'Chargement des analyses...' : 'Loading recent analyses...'}
            </div>
          ) : recentRuns.length === 0 ? (
            <div className="py-8 px-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-2.5">
              <Activity className="h-7 w-7 text-indigo-400 mx-auto" />
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                {isFr
                  ? "Aucune analyse enregistrée pour cette organisation"
                  : 'No analyses recorded yet for this organization'}
              </p>
              <p className="text-[11px] text-slate-500 max-w-sm mx-auto">
                {isFr
                  ? 'Importez un jeu de données JSON ou CSV dans le Test Rapide pour générer vos premiers indicateurs et recommandations IA.'
                  : 'Submit a JSON or CSV dataset in Quick Test to generate your first statistical KPIs and AI insights.'}
              </p>
              <button
                onClick={() => onNavigateTab('quick-test')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>{isFr ? 'Ouvrir le Test Rapide' : 'Open Quick Test'}</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentRuns.map((run) => (
                <div key={run.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {run.dataset_name}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                      {run.analysis_types?.join(', ')} • {run.row_count} {isFr ? 'lignes' : 'rows'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 text-[11px] font-semibold">
                      {run.insights_count} insights
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold uppercase">
                      {run.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Operational Shortcuts */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
            <Layers className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <span>{isFr ? 'Accès rapides & Modules' : 'Quick Actions & Modules'}</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              {
                tab: 'quick-test',
                icon: Zap,
                title: isFr ? 'Test Rapide IA' : 'Quick AI Analysis',
                desc: isFr ? 'Analyser un JSON / CSV sans config' : 'Analyze JSON / CSV instantly',
                color: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/70 dark:text-indigo-400',
              },
              {
                tab: 'apps',
                icon: Key,
                title: isFr ? 'Applications & Clés API' : 'Apps & API Keys',
                desc: isFr ? 'Connecter vos services externes' : 'Integrate your external apps',
                color: 'bg-sky-50 text-sky-600 dark:bg-sky-950/70 dark:text-sky-400',
              },
              {
                tab: 'team',
                icon: Users,
                title: isFr ? 'Équipe & Permissions' : 'Team & Permissions',
                desc: isFr ? 'Inviter et gérer les rôles RBAC' : 'Invite members & RBAC roles',
                color: 'bg-violet-50 text-violet-600 dark:bg-violet-950/70 dark:text-violet-400',
              },
              {
                tab: 'settings',
                icon: Settings,
                title: isFr ? 'Paramètres & Forfait' : 'Settings & Plan',
                desc: isFr ? 'Profil, quotas, sécurité & compte' : 'Profile, quotas, security & account',
                color: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.tab}
                  onClick={() => onNavigateTab(card.tab)}
                  className="text-left p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-all flex items-start gap-3 group"
                >
                  <div className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${card.color}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                      {card.title}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                      {card.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
