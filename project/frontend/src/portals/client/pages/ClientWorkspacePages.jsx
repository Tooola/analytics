import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Archive,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Copy,
  CreditCard,
  Download,
  FileText,
  KeyRound,
  LoaderCircle,
  PackagePlus,
  Plus,
  RefreshCw,
  RotateCw,
  Send,
  Shield,
  SlidersHorizontal,
  Users,
  X,
  Zap,
} from 'lucide-react';
import AnalysisStudio, { ExportPresentationBar } from './AnalysisStudio';
import BiReport from '../../../components/BiReport';
import { useLanguage } from '../../../i18n/LanguageContext';
import { useClientAuth } from '../ClientAuthContext';
import { clientApi } from '../clientApi';
import { formatMoney } from '../../../shared/utils/currency';
import OneTimeConfigurator, { DEFAULT_ONETIME_CONFIG } from '../../../shared/components/OneTimeConfigurator';
import { useConfirm } from '../../../shared/components/ConfirmDialog';

const cardClass =
  'rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-sm';
const inputClass =
  'w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500';

function PageHeading({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
          <Icon className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">{title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{description}</p>
        </div>
      </div>
      {action}
    </div>
  );
}

function Notice({ error, children }) {
  if (!error && !children) return null;
  return (
    <div
      role={error ? 'alert' : 'status'}
      className={`mb-4 p-3 rounded-xl border text-xs flex items-start gap-2 ${
        error
          ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
          : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
      }`}
    >
      {error ? <AlertCircle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
      <span>{error || children}</span>
    </div>
  );
}

function Loading({ label }) {
  return (
    <div className={`${cardClass} py-12 flex items-center justify-center gap-2 text-xs text-slate-500`}>
      <LoaderCircle className="h-4 w-4 animate-spin text-indigo-500" />
      {label}
    </div>
  );
}

function EmptyState({ children }) {
  return <div className={`${cardClass} py-12 text-center text-xs text-slate-500`}>{children}</div>;
}

function humanizeCode(value) {
  const text = String(value || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '—';
}

function usePortalCopy() {
  const { language } = useLanguage();
  const isFr = language === 'fr';
  return {
    isFr,
    load: isFr ? 'Chargement…' : 'Loading…',
    refresh: isFr ? 'Actualiser' : 'Refresh',
    error: isFr ? 'Une erreur est survenue.' : 'Something went wrong.',
  };
}

export function OrgQuickTest() {
  return <AnalysisStudio />;
}

export function OrgApps() {
  const { isFr, load, refresh, error: defaultError } = usePortalCopy();
  const { member } = useClientAuth();
  const confirm = useConfirm();
  const [apps, setApps] = useState([]);
  const [maxApps, setMaxApps] = useState(0);
  const [scopedAccess, setScopedAccess] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [revealedKey, setRevealedKey] = useState('');
  const [guideDoc, setGuideDoc] = useState(null);
  const [copiedGuide, setCopiedGuide] = useState(false);

  const canCreate = Boolean(member?.permissions?.create_apps);
  const canRotate = Boolean(member?.permissions?.regenerate_api_keys);

  const loadApps = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await clientApi.getApps();
      setApps(data.apps || []);
      setMaxApps(data.max_apps ?? 0);
      setScopedAccess(Boolean(data.scoped));
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setLoading(false);
    }
  }, [defaultError]);
  useEffect(() => {
    loadApps();
  }, [loadApps]);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await clientApi.createApp({ name, description });
      setRevealedKey(result.api_key || '');
      if (result.integration_guide) setGuideDoc(result.integration_guide);
      setNotice(isFr ? 'Application créée. Copiez la clé maintenant : elle ne sera plus affichée.' : 'App created. Copy this key now; it will not be shown again.');
      setName('');
      setDescription('');
      await loadApps();
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setBusy(false);
    }
  };

  const rotate = async (app) => {
    const accepted = await confirm({
      title: isFr ? 'Régénérer la clé API ?' : 'Rotate API key?',
      message: isFr
        ? `L’ancienne clé de « ${app.name} » sera immédiatement révoquée. Les intégrations qui l’utilisent devront être mises à jour.`
        : `The old key for “${app.name}” will be revoked immediately. Integrations using it must be updated.`,
      confirmLabel: isFr ? 'Régénérer la clé' : 'Rotate key',
      danger: true,
    });
    if (!accepted) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await clientApi.rotateAppKey(app.id);
      setRevealedKey(result.api_key || '');
      if (result.integration_guide) setGuideDoc(result.integration_guide);
      setNotice(isFr ? 'Nouvelle clé créée. Copiez-la maintenant.' : 'New key created. Copy it now.');
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setBusy(false);
    }
  };

  const openGuide = async (app) => {
    setBusy(true);
    setError('');
    try {
      const doc = await clientApi.getAppIntegrationGuide(app.id, isFr ? 'fr' : 'en');
      setGuideDoc(doc);
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setBusy(false);
    }
  };

  const downloadGuide = (doc) => {
    if (!doc?.markdown) return;
    const blob = new Blob([doc.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = doc.apps?.[0]?.slug || 'integration';
    a.download = `guide-${slug}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const remove = async (app) => {
    const accepted = await confirm({
      title: isFr ? 'Archiver cette application ?' : 'Archive this application?',
      message: isFr
        ? `« ${app.name} » sera désactivée; son historique et son emplacement de quota seront conservés.`
        : `“${app.name}” will be disabled; its history and quota slot will be retained.`,
      confirmLabel: isFr ? 'Archiver' : 'Archive',
      danger: true,
    });
    if (!accepted) return;
    setBusy(true);
    setError('');
    try {
      await clientApi.deleteApp(app.id);
      setNotice(isFr ? 'Application archivée. Son historique et son emplacement de quota sont conservés.' : 'Application archived. Its history and quota slot are retained.');
      await loadApps();
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (app) => {
    setBusy(true);
    setError('');
    try {
      await clientApi.restoreApp(app.id);
      setNotice(isFr ? 'Application restaurée.' : 'Application restored.');
      await loadApps();
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto">
      <PageHeading
        icon={KeyRound}
        title={isFr ? 'Applications & clés API' : 'Applications & API keys'}
        description={isFr ? 'Les applications archivées gardent leur historique et continuent de compter dans la limite du forfait.' : 'Archived apps keep their history and still count toward your plan limit.'}
        action={
          <button onClick={loadApps} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold">
            <RefreshCw className="h-3.5 w-3.5" /> {refresh}
          </button>
        }
      />
      <Notice error={error} />
      <Notice>{notice}</Notice>

      {scopedAccess && (
        <div className="mb-4 p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 text-xs text-indigo-800 dark:text-indigo-200">
          {isFr
            ? 'Accès restreint : vous visualisez uniquement les applications assignées à votre compte.'
            : 'Scoped access: you can only view and manage applications assigned to your account.'}
        </div>
      )}

      {revealedKey && (
        <div className={`${cardClass} mb-5 border-indigo-300 dark:border-indigo-800`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">{isFr ? 'Clé API — affichée une seule fois' : 'API key — shown only once'}</p>
              <code className="block mt-2 break-all text-xs text-indigo-700 dark:text-indigo-300">{revealedKey}</code>
            </div>
            <button
              onClick={() => navigator.clipboard?.writeText(revealedKey)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold"
            >
              <Copy className="h-3.5 w-3.5" /> {isFr ? 'Copier' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      {guideDoc && (
        <div className={`${cardClass} mb-5 border-indigo-200 dark:border-indigo-900 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-indigo-600" />
                <span>{guideDoc.title}</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {isFr
                  ? 'Document d’intégration prêt à copier ou partager à votre équipe technique.'
                  : 'Ready-to-share integration guide for your technical team.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(guideDoc.markdown || '');
                  setCopiedGuide(true);
                  window.setTimeout(() => setCopiedGuide(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
              >
                {copiedGuide ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedGuide ? (isFr ? 'Copié' : 'Copied') : (isFr ? 'Copier Markdown' : 'Copy Markdown')}</span>
              </button>
              <button
                type="button"
                onClick={() => downloadGuide(guideDoc)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                <Download className="h-3.5 w-3.5" /> .md
              </button>
              <button
                type="button"
                onClick={() => setGuideDoc(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <pre className="p-4 rounded-xl bg-slate-950 text-slate-200 text-[11px] font-mono overflow-x-auto max-h-80 leading-relaxed whitespace-pre-wrap">
            {guideDoc.markdown}
          </pre>
        </div>
      )}

      {canCreate && (
        <form onSubmit={create} className={`${cardClass} mb-5 grid grid-cols-1 md:grid-cols-[1fr_1.5fr_auto] gap-3 items-end`}>
          <label className="text-[11px] font-semibold text-slate-500">
            {isFr ? 'Nom de l’application' : 'Application name'}
            <input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={`${inputClass} mt-1`} />
          </label>
          <label className="text-[11px] font-semibold text-slate-500">
            {isFr ? 'Description (facultative)' : 'Description (optional)'}
            <input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} className={`${inputClass} mt-1`} />
          </label>
          <button disabled={busy} className="inline-flex justify-center items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 disabled:opacity-50 text-white text-xs font-bold">
            <Plus className="h-4 w-4" /> {isFr ? 'Créer' : 'Create'}
          </button>
        </form>
      )}

      {loading ? <Loading label={load} /> : apps.length === 0 ? (
        <EmptyState>{isFr ? 'Aucune application connectée pour le moment.' : 'No applications connected yet.'}</EmptyState>
      ) : (
        <div className="space-y-3">
          <p className="text-[11px] text-slate-500">{apps.length} / {maxApps < 0 ? '∞' : maxApps} {isFr ? 'application(s)' : 'application(s)'}</p>
          {apps.map((app) => (
            <div key={app.id} className={`${cardClass} flex flex-wrap items-center justify-between gap-4`}>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">{app.name}</h2>
                  {app.status === 'archived' && <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[9px] uppercase font-bold text-slate-500">{isFr ? 'Archivée' : 'Archived'}</span>}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">{app.description || (isFr ? 'Sans description' : 'No description')} • {app.slug}</p>
                <p className="text-[11px] text-slate-400 mt-1">{app.datasets_count} datasets · {app.runs_count} {isFr ? 'analyses' : 'runs'} · {app.has_key ? (isFr ? 'Clé active' : 'Key active') : (isFr ? 'Sans clé' : 'No key')}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => openGuide(app)}
                  title={isFr ? 'Guide d’intégration' : 'Integration guide'}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-[11px] font-semibold disabled:opacity-50"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>{isFr ? 'Guide' : 'Guide'}</span>
                </button>
                {canRotate && app.status !== 'archived' && (
                  <button disabled={busy} onClick={() => rotate(app)} title={isFr ? 'Régénérer la clé' : 'Rotate key'} className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-50">
                    <RotateCw className="h-4 w-4" />
                  </button>
                )}
                {canCreate && app.status === 'archived' && (
                  <button disabled={busy} onClick={() => restore(app)} className="px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold disabled:opacity-50">
                    {isFr ? 'Restaurer' : 'Restore'}
                  </button>
                )}
                {canCreate && app.status !== 'archived' && (
                  <button disabled={busy} onClick={() => remove(app)} title={isFr ? 'Archiver' : 'Archive'} className="p-2 rounded-lg border border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300 disabled:opacity-50">
                    <Archive className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function OrgHistory() {
  const { isFr, load, error: defaultError } = usePortalCopy();
  const { member } = useClientAuth();
  const [runs, setRuns] = useState([]);
  const [historyDays, setHistoryDays] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    let active = true;
    clientApi.getHistory(100).then((data) => {
      if (!active) return;
      setRuns(data.runs || []);
      setHistoryDays(data.history_days ?? 0);
    }).catch((err) => {
      if (active) setError(err.message || defaultError);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [defaultError]);

  const openRun = async (id) => {
    setError('');
    try {
      setSelected(await clientApi.getHistoryDetail(id));
    } catch (err) {
      setError(err.message || defaultError);
    }
  };

  return (
    <div className="max-w-6xl mx-auto">
      <PageHeading icon={Clock3} title={isFr ? 'Historique des analyses' : 'Analysis history'} description={isFr ? `Historique isolé à votre organisation${historyDays > 0 ? ` · rétention ${historyDays} jours` : ''}.` : `Organization-scoped history${historyDays > 0 ? ` · ${historyDays}-day retention` : ''}.`} />
      <Notice error={error} />
      {loading ? <Loading label={load} /> : runs.length === 0 ? <EmptyState>{isFr ? 'Aucune analyse dans la période conservée.' : 'No analyses in the retained period.'}</EmptyState> : (
         <div className={`${cardClass} overflow-x-auto`}>
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-slate-800">
              <tr><th className="pb-3">{isFr ? 'Analyse' : 'Analysis'}</th><th className="pb-3">{isFr ? 'Modules' : 'Modules'}</th><th className="pb-3">{isFr ? 'Lignes' : 'Rows'}</th><th className="pb-3">{isFr ? 'État' : 'Status'}</th><th className="pb-3">{isFr ? 'Date' : 'Date'}</th><th className="pb-3" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {runs.map((run) => (
                <tr key={run.id}>
                  <td className="py-3 font-semibold text-slate-800 dark:text-slate-200">{run.dataset_name}</td>
                  <td className="py-3 text-slate-500">{run.analysis_types?.join(', ') || '—'}</td>
                  <td className="py-3 font-mono">{run.row_count}</td>
                  <td className="py-3"><span className="px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800">{run.status}</span></td>
                  <td className="py-3 text-slate-500">{run.created_at ? new Date(run.created_at).toLocaleString(isFr ? 'fr-FR' : 'en-US') : '—'}</td>
                  <td className="py-3 text-right"><button onClick={() => openRun(run.id)} className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline">{isFr ? 'Détails' : 'Details'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {selected && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 p-2 sm:p-4 flex items-end sm:items-center justify-center" onClick={() => setSelected(null)}>
          <section className={`${cardClass} max-w-6xl w-full max-h-[96dvh] sm:max-h-[90vh] overflow-auto`} onClick={(e) => e.stopPropagation()}>
            <div className="sticky top-0 z-10 -mx-5 -mt-5 mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 bg-white/95 px-5 py-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
              <div><h2 className="font-bold text-slate-900 dark:text-white">{selected.dataset_name}</h2><p className="text-xs text-slate-500 mt-1">{selected.analysis_types?.join(', ')} · {selected.row_count} {isFr ? 'lignes' : 'rows'}</p></div>
              <button onClick={() => setSelected(null)} className="shrink-0 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-indigo-600 dark:border-slate-700">{isFr ? 'Fermer' : 'Close'}</button>
            </div>
            <ExportPresentationBar
              runId={selected.id}
              defaultTitle={selected.dataset_name}
              canExport={Boolean(member?.permissions?.export_presentation)}
              source="history"
              exportState={selected.export_state || null}
              onExportStateChange={(next) => setSelected((prev) => (prev ? { ...prev, export_state: next } : prev))}
              onNavigateTab={(tabId) => {
                setSelected(null);
                window.dispatchEvent(new CustomEvent('oak:client_navigate_tab', { detail: { tab: tabId } }));
              }}
            />
            <div className="mt-4" />
            <BiReport
              report={{
                ...selected,
                label: selected.dataset_name,
                analysis_types: (selected.analysis_types || []).join(','),
                success: selected.status === 'completed',
              }}
              rawData={[]}
            />
          </section>
        </div>
      )}
    </div>
  );
}

export function OrgAudit() {
  const { isFr, load, error: defaultError } = usePortalCopy();
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    clientApi.getAuditLogs(100)
      .then((data) => { if (active) setEvents(data.events || []); })
      .catch((err) => { if (active) setError(err.message || defaultError); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [defaultError]);

  return (
    <div className="max-w-6xl mx-auto">
      <PageHeading
        icon={FileText}
        title={isFr ? 'Journal d’activité' : 'Organization activity'}
        description={isFr ? 'Actions importantes effectuées dans votre organisation.' : 'Important actions performed in your organization.'}
      />
      <Notice error={error} />
      {loading ? <Loading label={load} /> : events.length === 0 ? (
        <EmptyState>{isFr ? 'Aucune activité enregistrée pour le moment.' : 'No activity recorded yet.'}</EmptyState>
      ) : (
        <div className="space-y-2">
          {events.map((event) => (
            <article key={event.id} className={`${cardClass} flex flex-wrap items-start justify-between gap-3`}>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 dark:text-white">{event.summary}</p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {event.actor_name} ({event.actor_email}) · {humanizeCode(event.action)} · {humanizeCode(event.resource_type)}
                  {event.resource_id ? ` #${event.resource_id}` : ''}
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-[10px] text-slate-500">{event.created_at ? new Date(event.created_at).toLocaleString(isFr ? 'fr-FR' : 'en-US') : '—'}</p>
                {event.ip_address && <p className="text-[10px] text-slate-400 mt-1">{isFr ? 'IP' : 'IP'}: {event.ip_address}</p>}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function OrgTeam() {
  const { isFr, load, error: defaultError } = usePortalCopy();
  const { member } = useClientAuth();
  const confirm = useConfirm();
  const [team, setTeam] = useState({ members: [], invitations: [], apps: [], max_members: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('developer');
  const [allAppsAccess, setAllAppsAccess] = useState(true);
  const [selectedAppIds, setSelectedAppIds] = useState([]);
  const [sendGuideOnInvite, setSendGuideOnInvite] = useState(true);
  const [scopeMember, setScopeMember] = useState(null);
  const [scopeAll, setScopeAll] = useState(true);
  const [scopeAppIds, setScopeAppIds] = useState([]);
  const canInvite = Boolean(member?.permissions?.invite_members);
  const canEdit = Boolean(member?.permissions?.edit_member_roles);
  const orgApps = team.apps || [];

  const loadTeam = useCallback(async () => {
    setLoading(true);
    setError('');
    try { setTeam(await clientApi.getTeam()); }
    catch (err) { setError(err.message || defaultError); }
    finally { setLoading(false); }
  }, [defaultError]);
  useEffect(() => { loadTeam(); }, [loadTeam]);

  const handleRoleChange = (nextRole) => {
    setRole(nextRole);
    setSendGuideOnInvite(nextRole === 'developer');
  };

  const toggleInviteApp = (appId) => {
    setSelectedAppIds((prev) =>
      prev.includes(appId) ? prev.filter((id) => id !== appId) : [...prev, appId]
    );
  };

  const invite = async (e) => {
    e.preventDefault();
    if (!allAppsAccess && selectedAppIds.length === 0) {
      setError(
        isFr
          ? 'Sélectionnez au moins une application ou activez « Toutes les applications ».'
          : 'Select at least one application or enable “All applications”.'
      );
      return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await clientApi.inviteMember({
        email,
        role,
        language: isFr ? 'fr' : 'en',
        all_apps_access: allAppsAccess,
        app_ids: allAppsAccess ? [] : selectedAppIds,
        send_integration_guide: sendGuideOnInvite,
      });
      setEmail('');
      setNotice(
        res.guide_sent
          ? (isFr
              ? 'Invitation et guide d’intégration envoyés par e-mail.'
              : 'Invitation and integration guide sent by email.')
          : (isFr ? 'Invitation envoyée par e-mail.' : 'Invitation sent by email.')
      );
      await loadTeam();
    } catch (err) { setError(err.message || defaultError); }
    finally { setBusy(false); }
  };

  const openScopeEditor = (target) => {
    setScopeMember(target);
    setScopeAll(Boolean(target.all_apps_access));
    setScopeAppIds(target.app_ids || []);
  };

  const saveMemberScope = async () => {
    if (!scopeMember) return;
    if (!scopeAll && scopeAppIds.length === 0) {
      setError(
        isFr
          ? 'Sélectionnez au moins une application ou autorisez toutes les applications.'
          : 'Select at least one application or grant all applications access.'
      );
      return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      await clientApi.updateMember(scopeMember.id, {
        all_apps_access: scopeAll,
        app_ids: scopeAll ? [] : scopeAppIds,
      });
      setScopeMember(null);
      setNotice(isFr ? 'Accès aux applications mis à jour.' : 'Application access updated.');
      await loadTeam();
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setBusy(false);
    }
  };

  const sendGuideToMember = async (target) => {
    setBusy(true); setError(''); setNotice('');
    try {
      await clientApi.sendMemberIntegrationGuide(target.id, isFr ? 'fr' : 'en');
      setNotice(
        isFr
          ? `Guide d’intégration envoyé à ${target.email}.`
          : `Integration guide sent to ${target.email}.`
      );
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setBusy(false);
    }
  };

  const sendGuideToInvitation = async (inv) => {
    setBusy(true); setError(''); setNotice('');
    try {
      await clientApi.sendInvitationIntegrationGuide(inv.id, isFr ? 'fr' : 'en');
      setNotice(
        isFr
          ? `Guide d’intégration envoyé à ${inv.email}.`
          : `Integration guide sent to ${inv.email}.`
      );
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setBusy(false);
    }
  };

  const appNamesSummary = (item) => {
    if (item.role === 'owner' || item.all_apps_access) {
      return isFr ? 'Toutes les apps' : 'All apps';
    }
    const ids = item.app_ids || [];
    if (ids.length === 0) return isFr ? 'Aucune app' : 'No app';
    return ids
      .map((id) => orgApps.find((a) => a.id === id)?.name || id.slice(0, 8))
      .join(', ');
  };

  const updateMember = async (target, changes) => {
    if (changes.is_active === false) {
      const accepted = await confirm({
        title: isFr ? 'Désactiver ce membre ?' : 'Disable this member?',
        message: isFr
          ? `${target.full_name} perdra immédiatement l’accès à l’organisation.`
          : `${target.full_name} will immediately lose access to the organization.`,
        confirmLabel: isFr ? 'Désactiver' : 'Disable',
        danger: true,
      });
      if (!accepted) return;
    }
    setBusy(true); setError('');
    try { await clientApi.updateMember(target.id, changes); await loadTeam(); }
    catch (err) { setError(err.message || defaultError); }
    finally { setBusy(false); }
  };

  const removeMember = async (target) => {
    const accepted = await confirm({
      title: isFr ? 'Retirer ce membre ?' : 'Remove this member?',
      message: isFr
        ? `${target.full_name} perdra l’accès à l’organisation.`
        : `${target.full_name} will lose access to the organization.`,
      confirmLabel: isFr ? 'Retirer' : 'Remove',
      danger: true,
    });
    if (!accepted) return;
    setBusy(true); setError('');
    try { await clientApi.deleteMember(target.id); await loadTeam(); }
    catch (err) { setError(err.message || defaultError); }
    finally { setBusy(false); }
  };

  const cancelInvite = async (inv) => {
    const accepted = await confirm({
      title: isFr ? 'Annuler cette invitation ?' : 'Cancel this invitation?',
      message: isFr ? `Le lien envoyé à ${inv.email} ne fonctionnera plus.` : `The invitation link sent to ${inv.email} will stop working.`,
      confirmLabel: isFr ? 'Annuler l’invitation' : 'Cancel invitation',
      danger: true,
    });
    if (!accepted) return;
    setBusy(true); setError('');
    try { await clientApi.cancelInvitation(inv.id); await loadTeam(); }
    catch (err) { setError(err.message || defaultError); }
    finally { setBusy(false); }
  };

  return (
    <div className="max-w-6xl mx-auto">
      <PageHeading icon={Users} title={isFr ? 'Équipe & membres' : 'Team & members'} description={isFr ? 'Invitez vos collaborateurs et attribuez leurs rôles organisationnels.' : 'Invite collaborators and manage their organization roles.'} />
      <Notice error={error}>{notice}</Notice>
      {canInvite && (
        <form onSubmit={invite} className={`${cardClass} mb-5 space-y-4`}>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex-1 min-w-[220px] text-[11px] font-semibold text-slate-500">
              {isFr ? 'E-mail du membre' : 'Member email'}
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={`${inputClass} mt-1`} />
            </label>
            <label className="min-w-[150px] text-[11px] font-semibold text-slate-500">
              {isFr ? 'Rôle' : 'Role'}
              <select value={role} onChange={(e) => handleRoleChange(e.target.value)} className={`${inputClass} mt-1`}>
                <option value="admin">Admin</option>
                <option value="developer">Developer</option>
                <option value="viewer">Viewer</option>
              </select>
            </label>
            <button disabled={busy} className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold">
              {isFr ? 'Envoyer une invitation' : 'Send invitation'}
            </button>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allAppsAccess}
                    onChange={(e) => setAllAppsAccess(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>{isFr ? 'Accès à toutes les applications' : 'Access to all applications'}</span>
                </label>

                <label className="inline-flex items-center gap-2 font-semibold text-indigo-600 dark:text-indigo-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendGuideOnInvite}
                    onChange={(e) => setSendGuideOnInvite(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>
                    {isFr
                      ? 'Transférer le guide d’intégration dans le mail (adapté au rôle)'
                      : 'Include role-based integration guide in email'}
                  </span>
                </label>
              </div>
            </div>

            {!allAppsAccess && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-2">
                  {isFr ? 'Applications autorisées pour ce membre :' : 'Applications assigned to this member:'}
                </p>
                {orgApps.length === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    {isFr ? 'Aucune application active pour le moment.' : 'No active applications yet.'}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {orgApps.map((app) => {
                      const active = selectedAppIds.includes(app.id);
                      return (
                        <label
                          key={app.id}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                            active
                              ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-400 text-indigo-700 dark:text-indigo-300 font-bold'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => toggleInviteApp(app.id)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>{app.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </form>
      )}
      {scopeMember && (
        <div className={`${cardClass} mb-5 border-indigo-300 dark:border-indigo-800 space-y-3 text-xs`}>
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900 dark:text-white">
              {isFr ? `Applications autorisées — ${scopeMember.full_name}` : `Application access — ${scopeMember.full_name}`}
            </h3>
            <button type="button" onClick={() => setScopeMember(null)} className="p-1 text-slate-400 hover:text-slate-600">
              <X className="h-4 w-4" />
            </button>
          </div>
          <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={scopeAll}
              onChange={(e) => setScopeAll(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>{isFr ? 'Accès à toutes les applications' : 'Access to all applications'}</span>
          </label>
          {!scopeAll && (
            <div className="flex flex-wrap gap-2">
              {orgApps.map((app) => {
                const active = scopeAppIds.includes(app.id);
                return (
                  <label
                    key={app.id}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] cursor-pointer ${
                      active
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-400 text-indigo-700 dark:text-indigo-300 font-bold'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() =>
                        setScopeAppIds((prev) =>
                          prev.includes(app.id) ? prev.filter((id) => id !== app.id) : [...prev, app.id]
                        )
                      }
                    />
                    <span>{app.name}</span>
                  </label>
                );
              })}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setScopeMember(null)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">
              {isFr ? 'Annuler' : 'Cancel'}
            </button>
            <button type="button" disabled={busy} onClick={saveMemberScope} className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-bold">
              {isFr ? 'Enregistrer' : 'Save'}
            </button>
          </div>
        </div>
      )}
      {loading ? <Loading label={load} /> : (
        <div className="space-y-5">
          <div className={`${cardClass} overflow-x-auto`}>
            <div className="flex items-center justify-between gap-3 mb-4"><h2 className="font-bold text-sm text-slate-900 dark:text-white">{isFr ? 'Membres actifs' : 'Active members'}</h2><span className="text-[11px] text-slate-500">{team.active_count} / {team.max_members < 0 ? '∞' : team.max_members}</span></div>
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-100 dark:border-slate-800"><tr><th className="pb-3">{isFr ? 'Membre' : 'Member'}</th><th className="pb-3">E-mail</th><th className="pb-3">{isFr ? 'Rôle' : 'Role'}</th><th className="pb-3">{isFr ? 'Applications' : 'Apps'}</th><th className="pb-3">{isFr ? 'État' : 'Status'}</th><th /></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {team.members.map((person) => (
                  <tr key={person.id}>
                    <td className="py-3 font-semibold">{person.full_name}</td><td className="py-3 text-slate-500">{person.email}</td>
                    <td className="py-3">{canEdit && person.role !== 'owner' ? <select disabled={busy} value={person.role} onChange={(e) => updateMember(person, { role: e.target.value })} className="px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"><option value="admin">Admin</option><option value="developer">Developer</option><option value="viewer">Viewer</option></select> : person.role}</td>
                    <td className="py-3">
                      <span className="text-[11px] text-slate-600 dark:text-slate-300">{appNamesSummary(person)}</span>
                      {canEdit && person.role !== 'owner' && (
                        <button type="button" onClick={() => openScopeEditor(person)} className="ml-2 text-[11px] font-semibold text-indigo-600 hover:underline">
                          {isFr ? 'Gérer' : 'Edit'}
                        </button>
                      )}
                    </td>
                    <td className="py-3">{person.is_active ? (isFr ? 'Actif' : 'Active') : (isFr ? 'Désactivé' : 'Disabled')}</td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {canInvite && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => sendGuideToMember(person)}
                            title={isFr ? 'Envoyer le guide d’intégration par e-mail' : 'Send integration guide by email'}
                            className="inline-flex items-center gap-1 text-indigo-600 hover:underline disabled:opacity-50"
                          >
                            <Send className="h-3 w-3" /> {isFr ? 'Guide' : 'Guide'}
                          </button>
                        )}
                        {canEdit && person.role !== 'owner' && (
                          <>
                            <button disabled={busy} onClick={() => updateMember(person, { is_active: !person.is_active })} className="text-indigo-600">{person.is_active ? (isFr ? 'Désactiver' : 'Disable') : (isFr ? 'Activer' : 'Enable')}</button>
                            <button disabled={busy} onClick={() => removeMember(person)} className="text-red-600">{isFr ? 'Retirer' : 'Remove'}</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {team.invitations?.length > 0 && (
            <div className={`${cardClass} overflow-x-auto`}>
              <h2 className="font-bold text-sm text-slate-900 dark:text-white mb-4">{isFr ? 'Invitations en attente' : 'Pending invitations'}</h2>
              <table className="w-full min-w-[540px] text-left text-xs">
                <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-100 dark:border-slate-800"><tr><th className="pb-3">E-mail</th><th className="pb-3">{isFr ? 'Rôle' : 'Role'}</th><th className="pb-3">{isFr ? 'Applications' : 'Apps'}</th><th className="pb-3">{isFr ? 'Expire le' : 'Expires'}</th><th /></tr></thead>
                 <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{team.invitations.map((inv) => <tr key={inv.id}><td className="py-3">{inv.email}</td><td className="py-3">{inv.role}</td><td className="py-3 text-slate-600 dark:text-slate-300">{appNamesSummary(inv)}</td><td className="py-3 text-slate-500">{inv.expires_at ? new Date(inv.expires_at).toLocaleDateString(isFr ? 'fr-FR' : 'en-US') : '—'}</td><td className="py-3 text-right">{canInvite && <div className="inline-flex items-center gap-3"><button type="button" disabled={busy} onClick={() => sendGuideToInvitation(inv)} className="inline-flex items-center gap-1 text-indigo-600 hover:underline"><Send className="h-3 w-3" /> {isFr ? 'Guide' : 'Guide'}</button><button onClick={() => cancelInvite(inv)} className="text-red-600">{isFr ? 'Annuler' : 'Cancel'}</button></div>}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function OrgRoles() {
  const { isFr, load, error: defaultError } = usePortalCopy();
  const { member } = useClientAuth();
  const [catalog, setCatalog] = useState([]);
  const [matrix, setMatrix] = useState({});
  const [savedMatrix, setSavedMatrix] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingPermission, setSavingPermission] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const canManage = member?.role === 'owner' && Boolean(member?.permissions?.manage_rbac);

  useEffect(() => {
    clientApi.getRoleMatrix().then((data) => {
      setCatalog(data.permissions_catalog || []);
      setMatrix(data.matrix || {});
      setSavedMatrix(data.matrix || {});
    }).catch((err) => setError(err.message || defaultError)).finally(() => setLoading(false));
  }, [defaultError]);

  const toggle = (role, perm) => setMatrix((prev) => ({
    ...prev,
    [role]: { ...(prev[role] || {}), [perm]: !prev[role]?.[perm] },
  }));
  const savePermission = async (permissionKey) => {
    setSavingPermission(permissionKey); setError(''); setNotice('');
    const next = Object.fromEntries(
      ['admin', 'developer', 'viewer'].map((role) => [
        role,
        {
          ...(savedMatrix[role] || {}),
          [permissionKey]: Boolean(matrix[role]?.[permissionKey]),
        },
      ])
    );
    try {
      await clientApi.updateRoleMatrix(next);
      setSavedMatrix(next);
      const permission = catalog.find((item) => item.key === permissionKey);
      setNotice(
        isFr
          ? `Permission « ${permission?.fr || permissionKey} » enregistrée.`
          : `Permission “${permission?.en || permissionKey}” saved.`
      );
    } catch (err) { setError(err.message || defaultError); }
    finally { setSavingPermission(''); }
  };

  const permissionGroups = [
    { id: 'workspace', label: isFr ? 'Espace de travail' : 'Workspace', keys: ['view_dashboard', 'use_quick_test', 'view_history'] },
    { id: 'applications', label: isFr ? 'Applications & API' : 'Apps & API', keys: ['create_apps', 'view_api_keys', 'regenerate_api_keys'] },
    { id: 'team', label: isFr ? 'Équipe' : 'Team', keys: ['invite_members', 'edit_member_roles'] },
    { id: 'billing', label: isFr ? 'Abonnement & facturation' : 'Subscription & billing', keys: ['view_billing', 'buy_addons', 'change_plan'] },
    { id: 'organization', label: isFr ? 'Organisation & sécurité' : 'Organization & security', keys: ['edit_org_settings', 'view_audit_logs'] },
  ];

  return (
    <div className="max-w-6xl mx-auto">
      <PageHeading icon={Shield} title={isFr ? 'Rôles & permissions' : 'Roles & permissions'} description={isFr ? 'L’Owner configure les permissions des rôles Admin, Developer et Viewer.' : 'The Owner configures permissions for Admin, Developer, and Viewer roles.'} />
      <Notice error={error}>{notice}</Notice>
      {!canManage && <div className="mb-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-xs">{isFr ? 'La matrice est consultable uniquement par le propriétaire de l’organisation.' : 'Only the organization owner can manage this matrix.'}</div>}
      {loading ? <Loading label={load} /> : (
        <div className="space-y-3">
          {permissionGroups.map((group, groupIndex) => {
            const permissions = catalog.filter((permission) => group.keys.includes(permission.key));
            if (!permissions.length) return null;
            return (
              <details key={group.id} open={groupIndex === 0} className={`${cardClass} group/permissionGroup`}>
                <summary className="cursor-pointer list-none flex items-center justify-between gap-3">
                  <span className="text-sm font-bold text-slate-900 dark:text-white">{group.label}</span>
                  <span className="flex items-center gap-2">
                    <span className="text-[10px] text-slate-400">{permissions.length} {isFr ? 'permissions' : 'permissions'}</span>
                    <ChevronDown className="h-4 w-4 text-slate-400 transition-transform group-open/permissionGroup:rotate-180" />
                  </span>
                </summary>
                <div className="mt-4 space-y-3">
                  {permissions.map((permission) => {
                    const changed = ['admin', 'developer', 'viewer'].some(
                      (role) => Boolean(matrix[role]?.[permission.key]) !== Boolean(savedMatrix[role]?.[permission.key])
                    );
                    return (
                      <details key={permission.key} className="group/permissionItem rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                        <summary className="cursor-pointer list-none flex items-center justify-between gap-3">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">{isFr ? permission.fr : permission.en}</span>
                          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open/permissionItem:rotate-180" />
                        </summary>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap gap-3">
                            {['admin', 'developer', 'viewer'].map((role) => (
                              <label key={role} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 text-[11px] capitalize">
                                <input
                                  type="checkbox"
                                  disabled={!canManage || savingPermission === permission.key}
                                  checked={Boolean(matrix[role]?.[permission.key])}
                                  onChange={() => toggle(role, permission.key)}
                                  className="h-3.5 w-3.5 accent-indigo-600"
                                />
                                {role}
                              </label>
                            ))}
                          </div>
                          {canManage && (
                            <button
                              disabled={!changed || Boolean(savingPermission)}
                              onClick={() => savePermission(permission.key)}
                              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 text-white text-[11px] font-bold"
                            >
                              {savingPermission === permission.key
                                ? (isFr ? 'Enregistrement…' : 'Saving…')
                                : (isFr ? 'Enregistrer' : 'Save')}
                            </button>
                          )}
                        </div>
                      </details>
                    );
                  })}
                </div>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function OrgSubscription() {
  const { isFr, load, error: defaultError } = usePortalCopy();
  const { org, member, applyAuthData } = useClientAuth();
  const confirm = useConfirm();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cycle, setCycle] = useState(org?.billing_cycle || 'monthly');
  const [oneTimeConfig, setOneTimeConfig] = useState(() => ({
    ...DEFAULT_ONETIME_CONFIG,
    duration_days: org?.active_one_time_duration_days > 0 ? org.active_one_time_duration_days : DEFAULT_ONETIME_CONFIG.duration_days,
  }));
  const [oneTimePlanSlug, setOneTimePlanSlug] = useState(org?.plan_slug || '');
  const [provider, setProvider] = useState('pawapay');
  const [phone, setPhone] = useState(org?.phone || '');
  const [selectedPlan, setSelectedPlan] = useState(null);
  const canChange = Boolean(member?.permissions?.change_plan);

  useEffect(() => {
    if (org?.billing_cycle) {
      setCycle(org.billing_cycle);
    }
    if (org?.plan_slug) {
      setOneTimePlanSlug((prev) => prev || org.plan_slug);
    }
    if (org?.billing_cycle === 'one_time' && org?.active_one_time_duration_days > 0) {
      setOneTimeConfig((prev) => ({ ...prev, duration_days: org.active_one_time_duration_days }));
    }
  }, [org?.billing_cycle, org?.plan_slug, org?.active_one_time_duration_days]);

  const loadData = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await clientApi.getSubscription();
      setData(response);
      const preferredMethod = response.payment_methods?.find((method) => method.id === (org?.country === 'BJ' ? 'pawapay' : 'paypal'))
        || response.payment_methods?.find((method) => method.id === 'pawapay')
        || response.payment_methods?.[0];
      if (preferredMethod) setProvider(preferredMethod.id);
    } catch (err) { setError(err.message || defaultError); }
    finally { setLoading(false); }
  }, [defaultError, org?.country]);
  useEffect(() => {
    loadData();
    const refreshAfterPayment = () => loadData();
    window.addEventListener('oak:client_payment_updated', refreshAfterPayment);
    return () => window.removeEventListener('oak:client_payment_updated', refreshAfterPayment);
  }, [loadData]);

  const changePlan = async (plan, overrideCfg = null, overrideQuote = null) => {
    if (plan.is_free) {
      const accepted = await confirm({
        title: isFr ? 'Passer au forfait gratuit ?' : 'Switch to the free plan?',
        message: isFr
          ? 'Les limites du forfait gratuit s’appliqueront immédiatement ou à la fin de votre période payée.'
          : 'Free-plan limits will apply immediately or when your paid period ends.',
        confirmLabel: isFr ? 'Passer au forfait gratuit' : 'Switch to Free',
        danger: true,
      });
      if (!accepted) return;
    } else if (cycle === 'one_time') {
      const activeCfg = overrideCfg || oneTimeConfig;
      const q = overrideQuote;
      const targetDays = q?.target_duration_days || activeCfg.duration_days || plan.one_time_duration_days || 30;
      const billableDays = q?.billable_days ?? targetDays;
      const isExt = Boolean(q?.is_active_pass_plan);
      const selectedMethod = (data?.payment_methods || []).find((m) => m.id === provider);
      const netStr = formatMoney(q?.net_amount ?? plan.one_time_price ?? plan.monthly_price, plan.currency, plan.currency_symbol, plan.currency_decimals, isFr ? 'fr' : 'en');
      const grossStr = (q?.gross_amount && q.gross_amount > q.net_amount)
        ? formatMoney(q.gross_amount, plan.currency, plan.currency_symbol, plan.currency_decimals, isFr ? 'fr' : 'en')
        : '';
      const accepted = await confirm({
        title: isExt
          ? (isFr ? 'Confirmer la prolongation du Pass ?' : 'Confirm Pass extension?')
          : (isFr ? 'Confirmer l’activation du Pass ?' : 'Confirm One-Time Pass?'),
        message: isFr
          ? 'Vérifiez le récapitulatif ci-dessous avant la redirection vers le paiement.'
          : 'Review your order summary below before continuing to payment.',
        confirmLabel: isFr ? `Payer ${netStr}` : `Pay ${netStr}`,
        receipt: {
          badge: isExt
            ? (isFr ? 'Prolongation Pass Unique' : 'Pass Extension')
            : (isFr ? 'Pass Paiement Unique' : 'One-Time Pass'),
          discountNote: (q?.discount_percent || plan.one_time_discount_percent)
            ? `-${Math.round(q?.discount_percent || plan.one_time_discount_percent)}%`
            : '',
          rows: [
            { label: isFr ? 'Forfait' : 'Plan', value: isFr ? plan.name_fr : plan.name_en },
            {
              label: isExt ? (isFr ? 'Durée ajoutée' : 'Extension added') : (isFr ? 'Durée du Pass' : 'Pass duration'),
              value: isExt
                ? `+${billableDays} ${isFr ? 'jours' : 'days'} (${isFr ? 'total' : 'total'} ${targetDays}j)`
                : `${targetDays} ${isFr ? 'jours' : 'days'}`,
            },
          ],
          paymentMethod: `${isFr ? selectedMethod?.name_fr : selectedMethod?.name_en || provider}${provider === 'pawapay' && phone ? ` · ${phone}` : ''}`,
          totalLabel: isFr ? 'Total à payer' : 'Total due',
          totalValue: netStr,
          strikethroughTotal: grossStr,
        },
      });
      if (!accepted) return;
    }
    const effectiveCfg = overrideCfg || oneTimeConfig;
    setBusy(true); setError('');
    try {
      const result = await clientApi.changeSubscription({
        plan_slug: plan.slug,
        billing_cycle: cycle,
        provider,
        phone,
        return_url: `${window.location.origin}/app?payment=${provider}`,
        cancel_url: `${window.location.origin}/app?payment=cancelled`,
        ...(cycle === 'one_time' ? effectiveCfg : {}),
      });
      if (result.completed) {
        applyAuthData(result);
        setSelectedPlan(null);
        await loadData();
      } else if (result.scheduled) {
        applyAuthData(result);
        setSelectedPlan(null);
        setNotice(
          isFr
            ? `Le passage au forfait ${result.org?.scheduled_plan_slug || plan.slug} est programmé au ${new Date(result.scheduled_at).toLocaleDateString('fr-FR')}.`
            : `Downgrade to ${result.org?.scheduled_plan_slug || plan.slug} is scheduled for ${new Date(result.scheduled_at).toLocaleDateString('en-US')}.`
        );
        await loadData();
      } else if (result.checkout_url) {
        if (result.provider_ref) {
          sessionStorage.setItem('oak_pending_client_payment', result.provider_ref);
          sessionStorage.setItem('oak_pending_client_payment_type', 'subscription');
        }
        sessionStorage.setItem('oak_pending_client_provider', provider);
        window.location.assign(result.checkout_url);
      } else {
        setError(isFr ? 'Le fournisseur n’a pas retourné de lien de paiement.' : 'The provider did not return a checkout link.');
      }
    } catch (err) { setError(err.message || defaultError); }
    finally { setBusy(false); }
  };

  const choosePlan = (plan, isDowngrade) => {
    const activePaidPeriod = org?.sub_valid_until && Date.parse(org.sub_valid_until) > Date.now();
    if (plan.is_free || (isDowngrade && activePaidPeriod)) {
      changePlan(plan);
      return;
    }
    setError('');
    setNotice('');
    setSelectedPlan(plan);
  };

  const cancelScheduledChange = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await clientApi.cancelScheduledSubscriptionChange();
      applyAuthData(result);
      setNotice(isFr ? 'Le changement programmé a été annulé.' : 'The scheduled change was cancelled.');
      await loadData();
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setBusy(false);
    }
  };

  const plans = data?.plans || [];
  const planRank = { free: 0, starter: 1, enterprise: 2, custom: 3 };
  const currentPlan = plans.find((plan) => plan.slug === org?.plan_slug);
  return (
    <div className="max-w-7xl mx-auto">
      <PageHeading icon={CreditCard} title={isFr ? 'Abonnement' : 'Subscription'} description={isFr ? `Forfait et capacités de ${org?.name || 'votre organisation'}.` : `Plan and limits for ${org?.name || 'your organization'}.`} />
      <Notice error={error} />
      <Notice>{notice}</Notice>
      {loading ? <Loading label={load} /> : (
        <>
          {org?.scheduled_plan_slug && (
            <div className="mb-5 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-amber-800 dark:text-amber-200">
                {isFr
                  ? `Votre forfait passera à ${org.scheduled_plan_slug} le ${org.scheduled_effective_at ? new Date(org.scheduled_effective_at).toLocaleDateString('fr-FR') : 'à la fin de la période payée'}.`
                  : `Your plan will change to ${org.scheduled_plan_slug} on ${org.scheduled_effective_at ? new Date(org.scheduled_effective_at).toLocaleDateString('en-US') : 'the end of the paid period'}.`}
              </p>
              <button disabled={busy} onClick={cancelScheduledChange} className="px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs font-bold disabled:opacity-50">
                {isFr ? 'Annuler le changement' : 'Cancel scheduled change'}
              </button>
            </div>
          )}
          <div className={`${cardClass} mb-5 flex flex-wrap items-center justify-between gap-4`}>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">{isFr ? 'Forfait actuel' : 'Current plan'}</p>
                {org?.billing_cycle === 'one_time' ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold uppercase tracking-wider">
                    {isFr ? 'Pass Paiement Unique · Sans renouvellement' : 'One-Time Pass · Non-recurring'}
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 text-[10px] font-extrabold uppercase tracking-wider">
                    {org?.billing_cycle === 'yearly'
                      ? (isFr ? 'Abonnement Annuel' : 'Yearly Subscription')
                      : (isFr ? 'Abonnement Mensuel' : 'Monthly Subscription')}
                  </span>
                )}
              </div>
              <p className="text-lg font-extrabold text-slate-900 dark:text-white uppercase">
                {org?.plan_name || org?.plan_slug}
                {org?.billing_cycle === 'one_time' ? (isFr ? ' — Pass Temporaire' : ' — Temporary Pass') : ''}
              </p>
              <p className="text-xs text-slate-500">
                {org?.status} · {org?.currency}
                {org?.sub_valid_until
                  ? ` · ${org?.billing_cycle === 'one_time' ? (isFr ? 'expire le' : 'expires') : (isFr ? 'fin de période' : 'period ends')} ${new Date(org.sub_valid_until).toLocaleDateString(isFr ? 'fr-FR' : 'en-US')}`
                  : ''}
                {typeof org?.days_remaining === 'number' ? ` (${org.days_remaining}${isFr ? 'j restants' : 'd left'})` : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px]">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
                {org?.max_requests < 0 ? '∞' : org?.max_requests} {isFr ? 'analyses' : 'analyses'}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
                {org?.max_apps < 0 ? '∞' : org?.max_apps} {isFr ? 'apps' : 'apps'}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
                {org?.max_members < 0 ? '∞' : org?.max_members} {isFr ? 'membres' : 'members'}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
                {org?.history_days < 0 ? '∞' : `${org?.history_days}${isFr ? 'j hist.' : 'd hist.'}`}
              </span>
            </div>
          </div>
          <div className="flex justify-center mb-5">
            <div className="inline-flex flex-wrap justify-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              {['monthly', 'yearly', 'one_time'].map((item) => (
                <button
                  key={item}
                  onClick={() => {
                    setCycle(item);
                    setSelectedPlan(null);
                  }}
                  className={`px-4 py-2 rounded-lg text-xs font-bold ${
                    cycle === item
                      ? (item === 'one_time' ? 'bg-emerald-600 text-white shadow-sm' : 'bg-white dark:bg-slate-900 text-indigo-600 shadow-sm')
                      : 'text-slate-500'
                  }`}
                >
                  {item === 'monthly'
                    ? (isFr ? 'Mensuel' : 'Monthly')
                    : item === 'yearly'
                    ? (isFr ? 'Annuel' : 'Yearly')
                    : (isFr ? 'Paiement Unique (Remise)' : 'One-Time Pass (Promo)')}
                </button>
              ))}
            </div>
          </div>
          {cycle !== 'one_time' && selectedPlan && (
            <section className={`${cardClass} mb-5 border-indigo-300 dark:border-indigo-800 ring-1 ring-indigo-500/10`}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">{isFr ? 'Étape suivante · moyen de paiement' : 'Next step · payment method'}</p>
                  <h2 className="mt-1 text-base font-extrabold text-slate-900 dark:text-white">{isFr ? selectedPlan.name_fr : selectedPlan.name_en}</h2>
                  <p className="mt-1 text-sm font-bold text-indigo-600 dark:text-indigo-400">
                    {formatMoney(cycle === 'yearly' ? selectedPlan.yearly_price : selectedPlan.monthly_price, selectedPlan.currency, selectedPlan.currency_symbol, selectedPlan.currency_decimals, isFr ? 'fr' : 'en')}
                    <span className="text-[11px] font-medium text-slate-400">
                      {` / ${cycle === 'yearly' ? (isFr ? 'an' : 'year') : (isFr ? 'mois' : 'month')}`}
                    </span>
                  </p>
                </div>
                <button type="button" onClick={() => setSelectedPlan(null)} className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white">
                  {isFr ? 'Changer de forfait' : 'Choose another plan'}
                </button>
              </div>
              <div className="mt-4">
                <p className="mb-2 text-[11px] font-bold text-slate-700 dark:text-slate-300">{isFr ? 'Choisissez votre moyen de paiement' : 'Choose a payment method'}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(data?.payment_methods || []).map((method) => (
                    <button type="button" key={method.id} disabled={!canChange || busy} onClick={() => setProvider(method.id)} className={`rounded-xl border p-3 text-left transition-colors ${provider === method.id ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40' : 'border-slate-200 dark:border-slate-700 hover:border-indigo-300'}`}>
                      <span className="block text-xs font-bold text-slate-800 dark:text-slate-100">{isFr ? method.name_fr : method.name_en}</span>
                      <span className="mt-1 block text-[10px] text-slate-500">{isFr ? method.description_fr : method.description_en}</span>
                    </button>
                  ))}
                </div>
                {provider === 'pawapay' && (
                  <label className="mt-3 block max-w-sm text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    {isFr ? 'Numéro Mobile Money avec indicatif pays' : 'Mobile Money number with country code'}
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+229…" className={`${inputClass} mt-1`} />
                  </label>
                )}
              </div>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => setSelectedPlan(null)} className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300">
                  {isFr ? 'Annuler' : 'Cancel'}
                </button>
                <button type="button" disabled={!canChange || busy || !provider || (provider === 'pawapay' && phone.replace(/\D/g, '').length < 8)} onClick={() => changePlan(selectedPlan)} className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold">
                  {busy ? (isFr ? 'Redirection…' : 'Redirecting…') : (isFr ? 'Continuer vers le paiement' : 'Continue to payment')}
                </button>
              </div>
            </section>
          )}
          {cycle === 'one_time' ? (
            <OneTimeConfigurator
              plans={plans}
              language={isFr ? 'fr' : 'en'}
              selectedPlanSlug={oneTimePlanSlug || plans.find((p) => p.one_time_enabled && !p.is_free)?.slug || ''}
              onSelectPlanSlug={(slug) => setOneTimePlanSlug(slug)}
              config={oneTimeConfig}
              onChangeConfig={setOneTimeConfig}
              fetchQuote={clientApi.getOneTimeQuote}
              durationPresets={data?.one_time_settings?.duration_presets}
              badgeText={isFr ? data?.one_time_settings?.badge_text_fr : data?.one_time_settings?.badge_text_en}
              activeOneTimeSlug={org?.billing_cycle === 'one_time' && !org?.is_read_only ? org?.plan_slug : ''}
              activeDurationDays={org?.billing_cycle === 'one_time' && !org?.is_read_only ? (org?.active_one_time_duration_days || 0) : 0}
              showResourceSteppers={false}
              paymentMethods={data?.payment_methods || []}
              provider={provider}
              onChangeProvider={setProvider}
              phone={phone}
              onChangePhone={setPhone}
              submitting={busy}
              disabled={!canChange}
              compact
              onSubmit={(slug, cfg, quote) => {
                setOneTimeConfig(cfg);
                const match = plans.find((p) => p.slug === slug);
                if (match) changePlan(match, cfg, quote);
              }}
            />
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {plans.map((plan) => {
              const price = cycle === 'yearly' ? plan.yearly_price : plan.monthly_price;
              const current = plan.slug === org?.plan_slug && (org?.billing_cycle || 'monthly') === cycle;
              const needsRenewal = current && (org?.status === 'past_due' || org?.status === 'expired');
              const isDowngrade = (planRank[plan.tier] ?? 1) < (planRank[currentPlan?.tier] ?? planRank[org?.plan_slug] ?? 1);
              const scheduled = org?.scheduled_plan_slug === plan.slug;
              return <article key={plan.slug} className={`${cardClass} flex flex-col ${current ? 'ring-2 ring-indigo-500/60' : ''}`}>
                <div className="flex items-start justify-between gap-2"><div><h2 className="font-extrabold text-slate-900 dark:text-white">{isFr ? plan.name_fr : plan.name_en}</h2><p className="text-[11px] text-slate-500 mt-1">{isFr ? plan.description_fr : plan.description_en}</p></div>{current && <span className="text-[9px] uppercase font-bold bg-indigo-50 dark:bg-indigo-950 text-indigo-600 px-2 py-1 rounded">{isFr ? 'Actuel' : 'Current'}</span>}</div>
                <p className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-5">{plan.is_free ? (isFr ? 'Gratuit' : 'Free') : formatMoney(price, plan.currency, plan.currency_symbol, plan.currency_decimals, isFr ? 'fr' : 'en')}<span className="text-[11px] font-medium text-slate-400"> {plan.is_free ? '' : `/ ${isFr ? 'mois' : 'month'}`}</span></p>
                <ul className="space-y-2 my-5 text-xs text-slate-600 dark:text-slate-300 flex-1">
                  <li>{plan.max_requests < 0 ? '∞' : plan.max_requests} {isFr ? 'requêtes / mois' : 'requests / month'}</li><li>{plan.max_apps < 0 ? '∞' : plan.max_apps} {isFr ? 'applications' : 'apps'}</li><li>{plan.max_members < 0 ? '∞' : plan.max_members} {isFr ? 'membres' : 'members'}</li><li>{plan.history_days < 0 ? '∞' : `${plan.history_days} ${isFr ? 'jours d’historique' : 'days history'}`}</li>
                </ul>
                <button disabled={!canChange || (current && !needsRenewal) || scheduled || busy || selectedPlan?.slug === plan.slug} onClick={() => choosePlan(plan, isDowngrade)} className="w-full px-3 py-2.5 rounded-xl bg-indigo-600 disabled:opacity-50 text-white text-xs font-bold">{selectedPlan?.slug === plan.slug ? (isFr ? 'Forfait sélectionné' : 'Plan selected') : needsRenewal ? (isFr ? 'Renouveler ce forfait' : 'Renew this plan') : current ? (isFr ? 'Forfait actif' : 'Current plan') : scheduled ? (isFr ? 'Changement programmé' : 'Scheduled') : isDowngrade && org?.sub_valid_until ? (isFr ? 'Programmer à la fin de période' : 'Schedule for period end') : plan.is_free ? (isFr ? 'Choisir Gratuit' : 'Choose Free') : (isFr ? 'Choisir ce forfait' : 'Choose plan')}</button>
              </article>;
            })}
          </div>
          )}
        </>
      )}
    </div>
  );
}

export function OrgAddons() {
  const { isFr, load, error: defaultError } = usePortalCopy();
  const { member, org, applyAuthData } = useClientAuth();
  const confirm = useConfirm();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [provider, setProvider] = useState('pawapay');
  const [phone, setPhone] = useState(org?.phone || '');
  const [packsByFeature, setPacksByFeature] = useState({});
  const [validityDays, setValidityDays] = useState(30);

  const canBuy = Boolean(member?.permissions?.buy_addons);
  const paymentMethods = data?.payment_methods || [];
  const catalog = data?.catalog || [];
  const lang = isFr ? 'fr' : 'en';

  const loadAddons = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await clientApi.getAddons();
      setData(response);
      const preferredMethod = response.payment_methods?.find((method) => method.id === (org?.country === 'BJ' ? 'pawapay' : 'paypal'))
        || response.payment_methods?.find((method) => method.id === 'pawapay')
        || response.payment_methods?.[0];
      if (preferredMethod) setProvider(preferredMethod.id);
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setLoading(false);
    }
  }, [defaultError, org?.country]);

  useEffect(() => {
    loadAddons();
    const refreshAfterPayment = () => loadAddons();
    window.addEventListener('oak:client_payment_updated', refreshAfterPayment);
    return () => window.removeEventListener('oak:client_payment_updated', refreshAfterPayment);
  }, [loadAddons]);

  const stepAddon = (feature, delta) => {
    setPacksByFeature((prev) => {
      const nextVal = Math.max(0, Math.min(50, Number(prev[feature] || 0) + delta));
      return { ...prev, [feature]: nextVal };
    });
  };

  const selectedItems = catalog
    .map((item) => ({ item, packs: Number(packsByFeature[item.feature] || 0) }))
    .filter((entry) => entry.packs > 0);

  const durationFactor = validityDays / 30;
  const displayCurrency = catalog[0]?.currency || org?.currency || 'USD';
  const displaySymbol = catalog[0]?.symbol || (displayCurrency === 'XOF' ? 'FCFA' : '$');
  const displayDecimals = catalog[0]?.decimals ?? (displayCurrency === 'XOF' ? 0 : 2);
  const rawTotal = selectedItems.reduce(
    (sum, { item, packs }) => sum + Number(item.price || 0) * packs * durationFactor,
    0
  );
  const totalAmount = displayDecimals === 0 ? Math.round(rawTotal / 100) * 100 || Math.round(rawTotal) : Math.round(rawTotal * 100) / 100;

  const baseForFeature = (feature) => {
    if (feature === 'extraRequests') return org?.max_requests ?? 0;
    if (feature === 'extraApps') return org?.max_apps ?? 0;
    if (feature === 'extraMembers') return org?.max_members ?? 0;
    if (feature === 'extraHistoryDays') return org?.history_days ?? 0;
    if (feature === 'extraExports') return org?.extra_export_credits ?? 0;
    return 0;
  };

  const purchaseBundle = async () => {
    if (!selectedItems.length) return;
    const amount = formatMoney(totalAmount, displayCurrency, displaySymbol, displayDecimals, lang);
    const selectedMethod = paymentMethods.find((m) => m.id === provider);
    const accepted = await confirm({
      title: isFr ? 'Confirmer votre commande d’add-ons' : 'Confirm add-ons order',
      message: isFr
        ? 'Vérifiez le détail de vos extensions avant la redirection vers le paiement.'
        : 'Review your add-on items below before continuing to payment.',
      confirmLabel: isFr ? `Payer ${amount}` : `Pay ${amount}`,
      receipt: {
        badge: isFr ? 'Extensions & Add-ons' : 'Workspace Add-ons',
        discountNote: `${validityDays} ${isFr ? 'jours' : 'days'}`,
        rows: selectedItems.map(({ item, packs }) => {
          const linePrice = Number(item.price || 0) * packs * durationFactor;
          const roundedLine = displayDecimals === 0
            ? (Math.round(linePrice / 100) * 100 || Math.round(linePrice))
            : Math.round(linePrice * 100) / 100;
          return {
            label: `+${packs * item.unit_quantity} ${isFr ? item.unit_fr : item.unit_en}`,
            value: formatMoney(roundedLine, displayCurrency, displaySymbol, displayDecimals, lang),
          };
        }),
        paymentMethod: `${isFr ? selectedMethod?.name_fr : selectedMethod?.name_en || provider}${provider === 'pawapay' && phone ? ` · ${phone}` : ''}`,
        totalLabel: isFr ? 'Total à payer' : 'Total due',
        totalValue: amount,
      },
    });
    if (!accepted) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await clientApi.purchaseAddon({
        items: selectedItems.map(({ item, packs }) => ({ feature: item.feature, packs })),
        validity_days: validityDays,
        provider,
        phone,
        return_url: `${window.location.origin}/app?payment=${provider}`,
        cancel_url: `${window.location.origin}/app?payment=cancelled`,
      });
      if (result.checkout_url) {
        sessionStorage.setItem('oak_pending_client_payment', result.provider_ref || '');
        sessionStorage.setItem('oak_pending_client_provider', provider);
        sessionStorage.setItem('oak_pending_client_payment_type', 'addon');
        window.location.assign(result.checkout_url);
        return;
      }
      if (result.purchased) {
        applyAuthData(result);
        setPacksByFeature({});
        setNotice(isFr ? 'Add-on(s) activé(s).' : 'Add-on(s) activated.');
        await loadAddons();
      } else {
        setError(isFr ? 'Le fournisseur n’a pas retourné de lien de paiement.' : 'The provider did not return a payment link.');
      }
    } catch (err) {
      setError(err.message || defaultError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <PageHeading icon={PackagePlus} title="Add-ons" description={isFr ? 'Ajustez la durée et les ressources allouées à votre organisation en temps réel.' : 'Allocate extra resources, team capacity, and export credits in real time.'} />
      <Notice error={error}>{notice}</Notice>
      {loading ? <Loading label={load} /> : (
        <>
          {/* Stepper Configurator matching the clean two-column design */}
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center shadow-sm">
            <div className="lg:col-span-7 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-600" />
                  {isFr ? 'Ajuster la durée et les ressources allouées' : 'Adjust duration & allocated resources'}
                </span>
                <span className="text-[11px] text-slate-400">
                  {isFr ? 'Tarification proportionnelle immédiate' : 'Real-time proportional pricing'}
                </span>
              </div>

              {/* Duration presets */}
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                  {isFr ? 'Durée de validité' : 'Add-on Duration'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {[14, 30, 60, 90].map((days) => {
                    const selected = validityDays === days;
                    return (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setValidityDays(days)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                          selected
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
                        }`}
                      >
                        {days} {isFr ? 'jours' : 'days'}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Catalog steppers */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5 text-[11px]">
                {catalog.map((item) => {
                  const packs = Number(packsByFeature[item.feature] || 0);
                  const addedUnits = packs * Number(item.unit_quantity || 1);
                  const baseVal = baseForFeature(item.feature);
                  const totalVal = baseVal < 0 ? -1 : baseVal + addedUnits;
                  return (
                    <div key={item.id} className={`rounded-xl border p-2.5 transition-colors ${packs > 0 ? 'border-indigo-400 bg-indigo-50/40 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40'}`}>
                      <p className="font-bold text-slate-700 dark:text-slate-200 truncate" title={isFr ? item.label_fr : item.label_en}>
                        {isFr ? item.label_fr : item.label_en}
                      </p>
                      <p className="text-sm font-black font-mono text-slate-900 dark:text-white mt-0.5">
                        {totalVal < 0 ? '∞' : totalVal}
                      </p>
                      <p className="text-[10px] text-slate-400 truncate">
                        +{item.unit_quantity} / {formatMoney(item.price, item.currency, item.symbol, item.decimals, lang)}
                      </p>
                      <div className="mt-2 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => stepAddon(item.feature, -1)}
                          disabled={!packs}
                          className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold disabled:opacity-40"
                        >
                          −
                        </button>
                        <span className="text-[10px] font-mono font-bold text-indigo-600 dark:text-indigo-400">
                          +{addedUnits}
                        </span>
                        <button
                          type="button"
                          onClick={() => stepAddon(item.feature, 1)}
                          className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Dark Summary Card */}
            <div className="lg:col-span-5 rounded-2xl bg-slate-900 text-white p-5 space-y-3 border border-slate-800">
              <div className="flex items-center justify-between text-[11px]">
                <span className="uppercase tracking-wider font-bold text-indigo-300">
                  {isFr ? 'Récapitulatif Add-ons' : 'Add-ons Summary'}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-extrabold">
                  {validityDays} {isFr ? 'jours' : 'days'}
                </span>
              </div>

              <div className="flex items-baseline gap-2.5 flex-wrap">
                <span className="text-3xl font-black font-mono text-white">
                  {formatMoney(totalAmount, displayCurrency, displaySymbol, displayDecimals, lang)}
                </span>
              </div>

              {selectedItems.length > 0 ? (
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  {selectedItems
                    .map(({ item, packs }) => `+${packs * item.unit_quantity} ${isFr ? item.unit_fr : item.unit_en}`)
                    .join(' · ')}
                </p>
              ) : (
                <p className="text-[11px] text-slate-400">
                  {isFr
                    ? 'Utilisez + sur les ressources souhaitées (analyses, apps, membres, exports) pour composer votre extension.'
                    : 'Use + on any resource tile (analyses, apps, members, exports) to build your add-on pack.'}
                </p>
              )}

              {selectedItems.length > 0 && paymentMethods.length > 0 && (
                <div className="pt-2 border-t border-slate-800 space-y-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {isFr ? 'Moyen de paiement' : 'Payment method'}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {paymentMethods.map((method) => (
                      <button
                        key={method.id}
                        type="button"
                        disabled={!canBuy || busy}
                        onClick={() => setProvider(method.id)}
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
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder={isFr ? 'Numéro Mobile Money (+229…)' : 'Mobile Money number (+229…)'}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
                    />
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={
                  !canBuy
                  || !selectedItems.length
                  || !paymentMethods.length
                  || busy
                  || (provider === 'pawapay' && phone.replace(/\D/g, '').length < 8)
                }
                onClick={purchaseBundle}
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center justify-center gap-2 transition-colors shadow-lg shadow-indigo-600/25"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>
                  {busy
                    ? (isFr ? 'Redirection…' : 'Redirecting…')
                    : selectedItems.length > 0
                    ? (isFr
                      ? `Confirmer & payer ${formatMoney(totalAmount, displayCurrency, displaySymbol, displayDecimals, lang)}`
                      : `Confirm & pay ${formatMoney(totalAmount, displayCurrency, displaySymbol, displayDecimals, lang)}`)
                    : (isFr ? 'Sélectionnez un add-on' : 'Select an add-on')}
                </span>
              </button>
              {!canBuy && (
                <p className="text-[10px] text-amber-300">
                  {isFr ? 'Votre rôle ne permet pas l’achat d’add-ons.' : 'Your role cannot purchase add-ons.'}
                </p>
              )}
            </div>
          </div>

          {/* Active Add-ons */}
          <div className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="font-bold text-sm text-slate-900 dark:text-white">{isFr ? 'Add-ons actifs' : 'Active add-ons'}</h2>
              {Number(org?.extra_export_credits || 0) > 0 && (
                <span className="px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-xs font-bold">
                  {org.extra_export_credits} {isFr ? 'crédit(s) export restant(s)' : 'export credit(s) left'}
                </span>
              )}
            </div>
            {(data?.active_addons || []).length === 0 ? (
              <p className="text-xs text-slate-500">{isFr ? 'Aucun add-on actif.' : 'No active add-ons.'}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {data.active_addons.map((item) => {
                  const remaining = Math.max(0, Number(item.quantity || 0) - Number(item.used_quantity || 0));
                  return (
                    <span key={item.id} className="px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
                      {item.label_fr || item.label_en || (isFr ? 'Extension activée' : 'Active add-on')}
                      {' · '}
                      {item.feature === 'extraExports'
                        ? `${remaining}/${item.quantity} ${isFr ? 'restants' : 'left'}`
                        : `+${item.quantity}`}
                      {' · '}
                      {isFr ? 'échéance' : 'expires'} {new Date(item.valid_until).toLocaleDateString(isFr ? 'fr-FR' : 'en-US')}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function OrgBilling() {
  const { isFr, load, error: defaultError } = usePortalCopy();
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    clientApi.getSubscription().then((data) => setPayments(data.payments || [])).catch((err) => setError(err.message || defaultError)).finally(() => setLoading(false));
  }, [defaultError]);
  return (
    <div className="max-w-6xl mx-auto">
      <PageHeading icon={CreditCard} title={isFr ? 'Facturation & transactions' : 'Billing & transactions'} description={isFr ? 'Consultez les paiements et changements de forfait de votre organisation.' : 'Review your organization’s payments and plan changes.'} />
      <Notice error={error} />
      {loading ? <Loading label={load} /> : payments.length === 0 ? <EmptyState>{isFr ? 'Aucune transaction enregistrée.' : 'No transactions recorded.'}</EmptyState> : (
        <div className={`${cardClass} overflow-x-auto`}>
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-slate-800"><tr><th className="pb-3">{isFr ? 'Date' : 'Date'}</th><th className="pb-3">{isFr ? 'Type' : 'Type'}</th><th className="pb-3">{isFr ? 'Fournisseur' : 'Provider'}</th><th className="pb-3">{isFr ? 'Référence' : 'Reference'}</th><th className="pb-3">{isFr ? 'Montant' : 'Amount'}</th><th className="pb-3">{isFr ? 'État' : 'Status'}</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{payments.map((payment) => <tr key={payment.id}><td className="py-3 text-slate-500">{payment.created_at ? new Date(payment.created_at).toLocaleString(isFr ? 'fr-FR' : 'en-US') : '—'}</td><td className="py-3">{payment.payment_type}</td><td className="py-3 uppercase">{payment.provider}</td><td className="py-3 font-mono text-[10px]">{payment.provider_ref || '—'}</td><td className="py-3 font-semibold">{formatMoney(payment.amount, payment.currency, null, null, isFr ? 'fr' : 'en')}</td><td className="py-3"><span className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800">{payment.status}</span></td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
