import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Download,
  FileSpreadsheet,
  FileText,
  Info,
  LoaderCircle,
  Lock,
  PackagePlus,
  Presentation,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import QuickTest from '../../../pages/QuickTest';
import BiReport from '../../../components/BiReport';
import { useLanguage } from '../../../i18n/LanguageContext';
import { useClientAuth } from '../ClientAuthContext';
import { clientApi } from '../clientApi';

const THEMES = [
  { id: 'indigo', labelFr: 'Corporate Indigo', labelEn: 'Corporate Indigo', swatch: 'bg-indigo-600' },
  { id: 'emerald', labelFr: 'Finance Émeraude', labelEn: 'Finance Emerald', swatch: 'bg-emerald-600' },
  { id: 'slate', labelFr: 'Direction Ardoise', labelEn: 'Executive Slate', swatch: 'bg-slate-800' },
];

const EXPORT_OPTIONS = [
  { id: 'pdf_slides', icon: Download, labelFr: 'PDF Présentation (Slides 16:9)', labelEn: 'Presentation PDF (16:9 Slides)', primary: true },
  { id: 'pptx', icon: Presentation, labelFr: 'PowerPoint (.pptx)', labelEn: 'PowerPoint (.pptx)', amber: true },
  { id: 'pdf_report', icon: FileText, labelFr: 'Rapport PDF A4', labelEn: 'Executive PDF A4' },
];

export function ExportPresentationBar({
  runId,
  defaultTitle = 'presentation',
  canExport = true,
  source = 'studio',
  exportState = null,
  onExportStateChange = null,
  onNavigateTab = null,
}) {
  const { language } = useLanguage();
  const { org, refreshMe } = useClientAuth();
  const isFr = language !== 'en';
  const [theme, setTheme] = useState('indigo');
  const [downloading, setDownloading] = useState('');
  const [exportError, setExportError] = useState('');
  const [state, setState] = useState(exportState);

  useEffect(() => {
    setState(exportState);
  }, [exportState, runId]);

  useEffect(() => {
    if (!runId || !canExport || exportState) return;
    let alive = true;
    clientApi.getExportState(runId)
      .then((res) => {
        if (alive && res) {
          setState(res);
          onExportStateChange?.(res);
        }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [runId, canExport]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!runId || !canExport) return null;

  const extraCredits = Number(state?.extra_export_credits ?? org?.extra_export_credits ?? 0);
  const studioUsed = Number(state?.studio_used || 0) >= 1;
  const historyUsed = state?.history_used || {};

  const safeName = String(defaultTitle || 'presentation')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '') || 'presentation';

  const isFormatBlocked = (fmt) => {
    if (extraCredits > 0) return false;
    return source === 'studio' ? studioUsed : Number(historyUsed[fmt] || 0) >= 1;
  };

  const usesAddonCredit = (fmt) => {
    if (extraCredits <= 0) return false;
    return source === 'studio' ? studioUsed : Number(historyUsed[fmt] || 0) >= 1;
  };

  const goToTab = (tabId) => {
    if (onNavigateTab) {
      onNavigateTab(tabId);
      return;
    }
    window.dispatchEvent(new CustomEvent('oak:client_navigate_tab', { detail: { tab: tabId } }));
  };

  const triggerDownload = async (format) => {
    if (isFormatBlocked(format)) return;
    setExportError('');
    setDownloading(format);
    try {
      await clientApi.downloadPresentation(runId, format, theme, safeName, source);
      try {
        const nextState = await clientApi.getExportState(runId);
        setState(nextState);
        onExportStateChange?.(nextState);
      } catch {
        const fallback = {
          ...(state || {}),
          studio_used: source === 'studio' ? Number(state?.studio_used || 0) + 1 : Number(state?.studio_used || 0),
          history_used: source === 'history'
            ? { ...historyUsed, [format]: Number(historyUsed[format] || 0) + 1 }
            : historyUsed,
        };
        setState(fallback);
        onExportStateChange?.(fallback);
      }
      refreshMe?.().catch(() => {});
    } catch (err) {
      setExportError(err.message || (isFr ? 'Échec du téléchargement.' : 'Download failed.'));
      clientApi.getExportState(runId).then((nextState) => {
        setState(nextState);
        onExportStateChange?.(nextState);
      }).catch(() => {});
    } finally {
      setDownloading('');
    }
  };

  const anyBlocked = EXPORT_OPTIONS.some((o) => isFormatBlocked(o.id));
  const studioLocked = source === 'studio' && studioUsed && extraCredits <= 0;

  return (
    <div className="rounded-2xl bg-gradient-to-r from-indigo-600/10 via-white to-emerald-600/10 dark:from-indigo-950/50 dark:via-slate-900 dark:to-emerald-950/30 border border-indigo-200 dark:border-indigo-800 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <Presentation className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                {isFr ? 'Document Designé Prêt pour Présentation' : 'Presentation-Ready Executive Export'}
              </p>
              {extraCredits > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold">
                  {extraCredits} {isFr ? 'crédit(s) export add-on' : 'add-on export credit(s)'}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {source === 'studio'
                ? (isFr
                  ? '1 téléchargement gratuit après analyse. Retrouvez chaque format (1 fois chacun) dans Historique ou achetez un pack Export.'
                  : '1 free download right after analysis. Access 1 free export per format in History or purchase an Export add-on.')
                : (isFr
                  ? '1 téléchargement gratuit par format (Slides PDF, PowerPoint, PDF A4). Crédits supplémentaires disponibles via Add-ons.'
                  : '1 free download per format (PDF Slides, PowerPoint, PDF A4). Extra exports available via Add-ons.')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase text-slate-400 mr-1">
            {isFr ? 'Thème' : 'Theme'}:
          </span>
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTheme(t.id)}
              title={isFr ? t.labelFr : t.labelEn}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                theme === t.id
                  ? 'border-indigo-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:border-indigo-300'
              }`}
            >
              <span className={`h-2.5 w-2.5 rounded-full ${t.swatch}`} />
              <span className="hidden sm:inline">{isFr ? t.labelFr.split(' ')[1] : t.labelEn.split(' ')[1]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {EXPORT_OPTIONS.map((opt) => {
          const blocked = isFormatBlocked(opt.id);
          const addonMode = usesAddonCredit(opt.id);
          const Icon = blocked ? Lock : opt.icon;
          const colorClass = blocked
            ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700 cursor-not-allowed shadow-none'
            : opt.primary
            ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm'
            : opt.amber
            ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-sm'
            : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-indigo-400 text-slate-700 dark:text-slate-200';
          return (
            <button
              key={opt.id}
              type="button"
              disabled={Boolean(downloading) || blocked}
              onClick={() => triggerDownload(opt.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors disabled:opacity-75 ${colorClass}`}
            >
              {downloading === opt.id ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
              <span>{isFr ? opt.labelFr : opt.labelEn}</span>
              {blocked && (
                <span className="ml-1 px-1.5 py-0.5 rounded bg-slate-300/70 dark:bg-slate-700 text-[9px] uppercase">
                  {isFr ? 'Épuisé' : 'Used'}
                </span>
              )}
              {!blocked && addonMode && (
                <span className="ml-1 px-1.5 py-0.5 rounded bg-white/20 text-[9px] uppercase">
                  {isFr ? 'Crédit' : 'Credit'}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {(studioLocked || anyBlocked) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100/90 dark:bg-slate-800/70 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
          <span>
            {studioLocked
              ? (isFr
                ? 'Le téléchargement Studio unique est déjà utilisé pour cette analyse. Retrouvez 1 export gratuit par format dans Historique, ou achetez un add-on.'
                : 'Your single post-analysis download is used. Get 1 free export per format in History, or purchase an Export add-on.')
              : (isFr
                ? 'Export gratuit déjà utilisé pour ce format. Ajoutez un pack Crédits Export dans Add-ons pour re-télécharger.'
                : 'Free export used for this format. Purchase an Extra Exports pack in Add-ons to download again.')}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {source === 'studio' && (
              <button
                type="button"
                onClick={() => goToTab('history')}
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold text-indigo-600 dark:text-indigo-400 hover:border-indigo-400"
              >
                {isFr ? 'Aller dans Historique' : 'Open History'}
              </button>
            )}
            <button
              type="button"
              onClick={() => goToTab('addons')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500"
            >
              <PackagePlus className="h-3 w-3" />
              <span>{isFr ? 'Add-on Export' : 'Export Add-on'}</span>
            </button>
          </div>
        </div>
      )}

      {exportError && (
        <p className="text-xs text-red-600 dark:text-red-400 font-medium">{exportError}</p>
      )}
    </div>
  );
}

export default function AnalysisStudio() {
  const { language } = useLanguage();
  const { member, org, refreshMe } = useClientAuth();
  const isFr = language !== 'en';
  const fileInputRef = useRef(null);

  const canUpload = Boolean(member?.permissions?.upload_analyze_files);
  const canQuickTest = Boolean(member?.permissions?.use_quick_test);
  const canExport = Boolean(member?.permissions?.export_presentation);
  const isReadOnly = Boolean(org?.is_read_only);

  const [mode, setMode] = useState(canUpload ? 'file' : 'json'); // 'file' | 'json'
  const [selectedFile, setSelectedFile] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [parseResult, setParseResult] = useState(null);
  const [parseError, setParseError] = useState('');
  const [excludeTotals, setExcludeTotals] = useState(true);
  const [showJsonPreview, setShowJsonPreview] = useState(false);

  const [title, setTitle] = useState('');
  const [businessContext, setBusinessContext] = useState('');
  const [groupBy, setGroupBy] = useState('');
  const [includeAi, setIncludeAi] = useState(true);
  const [analysisLang, setAnalysisLang] = useState(isFr ? 'fr' : 'en');
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState('');
  const [report, setReport] = useState(null);

  const categoricalCols = useMemo(() => {
    if (!parseResult?.fields_inferred) return [];
    return parseResult.fields_inferred
      .filter((f) => f.technical_type === 'string')
      .map((f) => f.name);
  }, [parseResult]);

  const uploadAndParse = async (file, sourceIndex = null, excludeSummary = excludeTotals) => {
    if (!file) return;
    setSelectedFile(file);
    setParsing(true);
    setParseError('');
    setAnalyzeError('');
    setReport(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (sourceIndex !== null && sourceIndex !== undefined) {
        formData.append('source_index', String(sourceIndex));
      }
      formData.append('exclude_summary_rows', excludeSummary ? 'true' : 'false');
      formData.append('language', analysisLang);
      const data = await clientApi.parseStudioFile(formData);
      setParseResult(data);
      const cleanName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      setTitle(cleanName || 'Analyse Studio');
      setGroupBy('');
    } catch (err) {
      setParseError(err.message || (isFr ? 'Impossible de lire ce fichier.' : 'Could not parse file.'));
      setParseResult(null);
    } finally {
      setParsing(false);
    }
  };

  const handleRunStudioAnalysis = async () => {
    if (!parseResult || parseResult.parse_status !== 'ready' || !parseResult.rows?.length) return;
    setAnalyzing(true);
    setAnalyzeError('');
    try {
      const res = await clientApi.analyzeStudio({
        data: parseResult.rows,
        label: title.trim() || parseResult.filename || 'Analyse Studio',
        business_context: businessContext.trim() || null,
        source_filename: parseResult.filename,
        source_format: parseResult.file_type,
        analysis: ['auto'],
        group_by: groupBy || null,
        include_ai: includeAi,
        language: analysisLang,
      });
      setReport(res);
      refreshMe?.().catch(() => {});
    } catch (err) {
      setAnalyzeError(err.message || (isFr ? 'Erreur lors de l’analyse.' : 'Analysis failed.'));
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Studio Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-indigo-600" />
            <span>{isFr ? 'Studio d’Analyse & Présentations' : 'Analysis & Presentation Studio'}</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isFr
              ? 'Importez vos fichiers bruts (Excel, CSV, Word, PDF, JSON) pour obtenir calculs vérifiés, interprétation IA et document designé.'
              : 'Upload raw files (Excel, CSV, Word, PDF, JSON) to generate verified metrics, AI interpretation, and presentation-ready decks.'}
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
          {canUpload && (
            <button
              type="button"
              onClick={() => setMode('file')}
              className={`px-3.5 py-2 rounded-lg transition-all flex items-center gap-1.5 ${
                mode === 'file' ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-xs' : 'text-slate-500'
              }`}
            >
              <UploadCloud className="h-3.5 w-3.5" />
              <span>{isFr ? 'Importer un fichier' : 'Upload File'}</span>
            </button>
          )}
          {canQuickTest && (
            <button
              type="button"
              onClick={() => setMode('json')}
              className={`px-3.5 py-2 rounded-lg transition-all flex items-center gap-1.5 ${
                mode === 'json' ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-xs' : 'text-slate-500'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>{isFr ? 'JSON & Comparatif' : 'JSON & Compare'}</span>
            </button>
          )}
        </div>
      </div>

      {mode === 'json' ? (
        <QuickTest currentUser={member} apiClient={clientApi} saveLocalHistory={false} />
      ) : (
        <div className="space-y-5">
          {/* Upload Dropzone */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (isReadOnly) return;
              const f = e.dataTransfer.files?.[0];
              if (f) uploadAndParse(f);
            }}
            onClick={() => !isReadOnly && fileInputRef.current?.click()}
            className={`rounded-3xl border-2 border-dashed p-8 text-center transition-all ${
              isReadOnly
                ? 'border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/50 opacity-60 cursor-not-allowed'
                : 'border-indigo-300 dark:border-indigo-800 bg-white dark:bg-slate-900 hover:border-indigo-500 hover:bg-indigo-50/30 dark:hover:bg-indigo-950/20 cursor-pointer'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xlsm,.xls,.csv,.tsv,.txt,.json,.docx,.pdf"
              disabled={isReadOnly}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uploadAndParse(f);
                e.target.value = '';
              }}
              className="hidden"
            />
            <div className="mx-auto h-12 w-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-3">
              {parsing ? <LoaderCircle className="h-6 w-6 animate-spin" /> : <UploadCloud className="h-6 w-6" />}
            </div>
            <p className="text-sm font-extrabold text-slate-900 dark:text-white">
              {parsing
                ? (isFr ? 'Scan & normalisation en JSON en cours…' : 'Scanning & normalizing to JSON…')
                : (isFr ? 'Déposez votre fichier brut ici ou cliquez pour sélectionner' : 'Drop your raw file here or click to browse')}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {isFr
                ? 'Formats supportés : Excel (.xlsx, .xls), CSV / TSV, Word (.docx), PDF natif, JSON · Max 10 Mo · Scan gratuit sans consommer de quota'
                : 'Supported: Excel (.xlsx, .xls), CSV / TSV, Word (.docx), native PDF, JSON · Max 10 MB · Free scan (zero quota cost)'}
            </p>
          </div>

          {parseError && (
            <div role="alert" className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{parseError}</span>
            </div>
          )}

          {/* 3-Level Classifier Rejections: Not Applicable / Insufficient Numeric Data */}
          {parseResult && parseResult.parse_status === 'not_applicable' && (
            <div className="rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 p-5 flex items-start gap-3">
              <Info className="h-5 w-5 text-slate-500 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-extrabold text-slate-900 dark:text-white uppercase tracking-wider">
                  {isFr ? 'Non applicable — Document uniquement textuel' : 'Not Applicable — Text-Only Document'}
                </p>
                <p className="text-slate-600 dark:text-slate-300">{parseResult.message}</p>
              </div>
            </div>
          )}

          {parseResult && parseResult.parse_status === 'insufficient_numeric_data' && (
            <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800 p-5 flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-extrabold text-amber-900 dark:text-amber-200 uppercase tracking-wider">
                  {isFr ? 'Données chiffrées insuffisantes pour une analyse' : 'Insufficient Numeric Data for Analysis'}
                </p>
                <p className="text-amber-800 dark:text-amber-300">{parseResult.message}</p>
              </div>
            </div>
          )}

          {/* Validated Preview & Controls */}
          {parseResult && parseResult.parse_status === 'ready' && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0" />
                  <div>
                    <p className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {parseResult.filename} · {parseResult.total_rows} {isFr ? 'lignes prêtes' : 'rows ready'}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {parseResult.columns?.length || 0} {isFr ? 'colonnes' : 'columns'}
                      {parseResult.cleaning_notes?.length ? ` · ${parseResult.cleaning_notes.join(' · ')}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowJsonPreview((v) => !v)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
                  >
                    {showJsonPreview ? (isFr ? 'Vue Tableau' : 'Table View') : (isFr ? 'Voir JSON généré' : 'View Generated JSON')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setParseResult(null);
                      setReport(null);
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
                    title={isFr ? 'Effacer' : 'Clear'}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Sheet / Table Switcher + Options */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                {parseResult.sources?.length > 1 && (
                  <div>
                    <label className="text-[10px] font-bold uppercase text-slate-400">
                      {isFr ? 'Feuille / Tableau détecté' : 'Detected Sheet / Table'}
                    </label>
                    <select
                      value={parseResult.selected_source_index}
                      onChange={(e) => uploadAndParse(selectedFile, Number(e.target.value), excludeTotals)}
                      className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                    >
                      {parseResult.sources.map((src) => (
                        <option key={src.index} value={src.index} disabled={!src.usable}>
                          {src.name} ({src.row_count} {isFr ? 'lignes' : 'rows'}{!src.usable ? ' · non exploitable' : ''})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="text-[10px] font-bold uppercase text-slate-400">
                    {isFr ? 'Titre de la présentation' : 'Presentation Title'}
                  </label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={isFr ? 'Ex: Bilan Commercial Q4' : 'Ex: Q4 Sales Review'}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-bold uppercase text-slate-400">
                    {isFr ? 'Contexte métier (optionnel pour l’IA)' : 'Business Context (optional for AI)'}
                  </label>
                  <input
                    value={businessContext}
                    onChange={(e) => setBusinessContext(e.target.value)}
                    placeholder={isFr ? 'Ex: Ventes B2B Bénin, objectif +15%' : 'Ex: B2B sales target +15%'}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs pt-1">
                {categoricalCols.length > 0 && (
                  <label className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-500">{isFr ? 'Segmenter par :' : 'Group by:'}</span>
                    <select
                      value={groupBy}
                      onChange={(e) => setGroupBy(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs"
                    >
                      <option value="">{isFr ? 'Aucune segmentation' : 'None'}</option>
                      {categoricalCols.map((col) => (
                        <option key={col} value={col}>{col}</option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={excludeTotals}
                    onChange={(e) => {
                      setExcludeTotals(e.target.checked);
                      uploadAndParse(selectedFile, parseResult.selected_source_index, e.target.checked);
                    }}
                  />
                  <span>{isFr ? 'Exclure lignes Total / Sous-total' : 'Exclude Total / Subtotal rows'}</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={includeAi} onChange={(e) => setIncludeAi(e.target.checked)} />
                  <span>{isFr ? 'Interprétation & plan d’action IA' : 'AI interpretation & action plan'}</span>
                </label>

                <select
                  value={analysisLang}
                  onChange={(e) => setAnalysisLang(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-bold"
                >
                  <option value="fr">FR</option>
                  <option value="en">EN</option>
                </select>
              </div>

              {/* Table or JSON Preview */}
              {showJsonPreview ? (
                <pre className="max-h-60 overflow-auto rounded-xl bg-slate-950 text-emerald-300 p-4 text-[11px] font-mono">
                  {JSON.stringify(parseResult.preview_rows?.slice(0, 10) || [], null, 2)}
                </pre>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 max-h-64">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                      <tr>
                        <th className="py-2 px-3 font-mono text-slate-400">#</th>
                        {parseResult.columns.map((col) => (
                          <th key={col} className="py-2 px-3 font-bold whitespace-nowrap">{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(parseResult.preview_rows || []).slice(0, 10).map((row, rIdx) => (
                        <tr key={rIdx}>
                          <td className="py-1.5 px-3 font-mono text-slate-400">{rIdx + 1}</td>
                          {parseResult.columns.map((col) => (
                            <td key={col} className="py-1.5 px-3 font-mono whitespace-nowrap">
                              {row[col] === null || row[col] === undefined ? '—' : String(row[col])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {analyzeError && (
                <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {analyzeError}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={analyzing || isReadOnly}
                  onClick={handleRunStudioAnalysis}
                  className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-md shadow-indigo-600/20"
                >
                  {analyzing ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  <span>
                    {analyzing
                      ? (isFr ? 'Calcul & interprétation IA en cours…' : 'Computing metrics & AI insights…')
                      : (isFr ? 'Lancer le calcul & l’analyse IA (1 requête)' : 'Run Analysis & AI Insights (1 request)')}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Results + Branded Export Bar */}
          {report && (
            <div className="space-y-4">
              <ExportPresentationBar
                runId={report.id}
                defaultTitle={report.label || title}
                canExport={canExport}
                source="studio"
                exportState={report.export_state || null}
                onExportStateChange={(next) => setReport((prev) => (prev ? { ...prev, export_state: next } : prev))}
              />
              <BiReport report={report} rawData={parseResult?.rows || []} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
