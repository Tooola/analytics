import React, { useState, useEffect } from 'react';
import { 
  Layers, 
  Play, 
  Key, 
  Database, 
  AlertCircle, 
  FileCode,
  SlidersHorizontal
} from 'lucide-react';
import { api, getStoredApiKey, setStoredApiKey } from '../api/client';
import { saveHistory } from '../api/history';
import { useLanguage } from '../i18n/LanguageContext';
import BiReport from '../components/BiReport';
import ConsolidatedPanel from '../components/ConsolidatedPanel';

const SINGLE_DEFAULT = '[\n  {"valeur": 120, "score": 4.5},\n  {"valeur": 140, "score": 4.8}\n]';
const MULTI_DEFAULT = '{\n  "ventes-terrain": [\n    {"mois": "2026-01", "montant": 12000},\n    {"mois": "2026-02", "montant": 15500},\n    {"mois": "2026-03", "montant": 14800},\n    {"mois": "2026-04", "montant": 17200},\n    {"mois": "2026-05", "montant": 16900},\n    {"mois": "2026-06", "montant": 19500}\n  ],\n  "electricite": [\n    {"mois": "2026-01", "montant": 420},\n    {"mois": "2026-02", "montant": 460},\n    {"mois": "2026-03", "montant": 440},\n    {"mois": "2026-04", "montant": 470},\n    {"mois": "2026-05", "montant": 455},\n    {"mois": "2026-06", "montant": 480}\n  ]\n}';

export default function Analytics() {
  const { language: currentLang, t } = useLanguage();
  const [analysisLang, setAnalysisLang] = useState(currentLang);
  useEffect(() => {
    setAnalysisLang(currentLang);
  }, [currentLang]);

  const [apps, setApps] = useState([]);
  const [datasets, setDatasets] = useState([]);
  const [selectedApp, setSelectedApp] = useState('');
  const [selectedDs, setSelectedDs] = useState('');
  const [apiKey, setApiKey] = useState(getStoredApiKey());
  const [dataText, setDataText] = useState(SINGLE_DEFAULT);
  const [analyses, setAnalyses] = useState(['summary', 'trend', 'anomaly']);
  const [includeAi, setIncludeAi] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [report, setReport] = useState(null);
  // Consolidated multi-dataset mode (POST /analyze/multi)
  const [multiMode, setMultiMode] = useState(false);
  const [selectedDsList, setSelectedDsList] = useState([]);
  const [joinKey, setJoinKey] = useState('mois');
  const [multiReport, setMultiReport] = useState(null);
  // Segmentation (BLOC 2) — optional categorical cut applied server-side.
  const [groupBy, setGroupBy] = useState('');

  useEffect(() => {
    async function init() {
      try {
        const [aData, dData] = await Promise.all([
          api.getApplications().catch(() => []),
          api.getDatasets().catch(() => []),
        ]);
        setApps(aData);
        setDatasets(dData);
        if (aData.length > 0) setSelectedApp(aData[0].slug);
      } catch (e) {
        console.error(e);
      }
    }
    init();
  }, []);

  // DatasetRead exposes application_id (not slug) — resolve the selected
  // app's id so the list matches in BOTH single and multi modes.
  const filteredDatasets = datasets.filter((d) => {
    if (!selectedApp) return true;
    const appObj = apps.find((a) => a.slug === selectedApp);
    return !!appObj && d.application_id === appObj.id;
  });

  // Common string columns across the selected dataset(s): the alignment
  // control picks one of them (multi), the segment cut picks one of the rest.
  const selectedDatasetObjects = multiMode
    ? filteredDatasets.filter((d) => selectedDsList.includes(d.slug))
    : filteredDatasets.filter((d) => d.slug === selectedDs);
  const commonStringCols = (() => {
    const lists = selectedDatasetObjects.map((d) =>
      (d.fields || [])
        .filter((f) => f.technical_type === 'string')
        .map((f) => f.name)
    );
    if (lists.length === 0) return [];
    return lists.reduce((common, l) => common.filter((c) => l.includes(c)));
  })();
  // Declared period columns (semantic "période") drive the alignment, they
  // are not categorical segments.
  const periodCols = new Set(
    selectedDatasetObjects.flatMap((d) =>
      (d.fields || [])
        .filter((f) => f.semantic_type === 'période')
        .map((f) => f.name)
    )
  );
  // Segment options: categorical columns only (no period, no join column).
  const groupByOptions = commonStringCols.filter(
    (c) => !periodCols.has(c) && !(multiMode && c === joinKey)
  );
  // Alignment options (multi only): every string column shared by the
  // selected datasets — a visible choice, never guessed.
  const joinOptions = multiMode ? commonStringCols : [];

  // Keep both choices valid when the selection changes (e.g. app switch).
  useEffect(() => {
    if (groupBy && !groupByOptions.includes(groupBy)) setGroupBy('');
  }, [groupByOptions, groupBy]);
  useEffect(() => {
    if (!multiMode) return;
    if (!joinOptions.includes(joinKey)) {
      // Prefer a declared period column, else the first shared one.
      const preferred = joinOptions.find((c) => periodCols.has(c));
      setJoinKey(preferred || joinOptions[0] || '');
    }
  }, [joinOptions, joinKey, multiMode]);

  const toggleMultiMode = () => {
    const next = !multiMode;
    setMultiMode(next);
    setReport(null);
    setMultiReport(null);
    setError(null);
    if (next) {
      setSelectedDsList(selectedDs ? [selectedDs] : []);
      setDataText(MULTI_DEFAULT);
    } else {
      setSelectedDsList([]);
      setDataText(SINGLE_DEFAULT);
    }
  };

  const toggleDsInList = (slug) => {
    setSelectedDsList((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  };

  const handleRun = async () => {
    setError(null);
    if (!selectedApp) {
      setError('Veuillez sélectionner une application.');
      return;
    }
    if (!selectedDs && !multiMode) {
      setError('Veuillez sélectionner un dataset.');
      return;
    }
    if (!apiKey) {
      setError('Veuillez fournir la clé API correspondant à cette application.');
      return;
    }

    // ─── Consolidated multi-dataset pass ──────────────────────────────
    if (multiMode) {
      if (selectedDsList.length < 2) {
        setError("Sélectionnez au moins 2 datasets pour l'analyse consolidée.");
        return;
      }
      let parsedPayloads = null;
      try {
        parsedPayloads = JSON.parse(dataText);
        if (typeof parsedPayloads !== 'object' || Array.isArray(parsedPayloads) || parsedPayloads === null) {
          throw new Error('les données doivent être un objet {"slug": [lignes], ...}.');
        }
      } catch (e) {
        setError(`JSON invalide : ${e.message}`);
        return;
      }
      const got = Object.keys(parsedPayloads);
      const missing = selectedDsList.filter((s) => !got.includes(s));
      const extra = got.filter((s) => !selectedDsList.includes(s));
      if (missing.length || extra.length) {
        const parts = [];
        if (missing.length) parts.push(`données manquantes : ${missing.join(', ')}`);
        if (extra.length) parts.push(`clés en trop : ${extra.join(', ')}`);
        setError(`L'objet JSON doit correspondre exactement aux datasets sélectionnés (${parts.join(' ; ')}).`);
        return;
      }
      for (const slug of selectedDsList) {
        if (!Array.isArray(parsedPayloads[slug]) || parsedPayloads[slug].length === 0) {
          setError(`Le payload « ${slug} » doit être un tableau non vide.`);
          return;
        }
      }

      setStoredApiKey(apiKey);
      setLoading(true);
      try {
        const res = await api.analyzeMulti({
          application: selectedApp,
          datasets: selectedDsList,
          analysis: analyses,
          payloads: parsedPayloads,
          join_key: joinKey.trim(),
          include_ai: includeAi,
          group_by: groupBy || undefined,
          language: analysisLang,
          apiKey,
        });
        if (!res.success) {
          const invalid = Object.entries(res.validations || {})
            .filter(([, v]) => v && v.valid === false)
            .map(([s]) => s);
          throw new Error(invalid.length
            ? `Échec de la validation du schéma : ${invalid.join(', ')}`
            : "Échec de l'analyse consolidée.");
        }
        setReport(null);
        setMultiReport({ res, payloads: parsedPayloads });
        // Full-fidelity history entry (synthesis + links + AI included).
        saveHistory({
          kind: 'multi',
          title: `${selectedApp} · ${selectedDsList.length} jeux`,
          app: selectedApp,
          datasets: selectedDsList,
          rows: Object.values(parsedPayloads).reduce(
            (n, p) => n + (p?.length || 0), 0
          ),
          analyses,
          aiStatus: res.ai_status || null,
          verdict: res.synthesis?.verdict || null,
          groupBy: groupBy || null,
          joinKey: joinKey || null,
          res,
          payloads: parsedPayloads,
        });
      } catch (err) {
        setError(err.message || "Erreur lors de l'exécution de l'analyse.");
      } finally {
        setLoading(false);
      }
      return;
    }

    // ─── Single-dataset pass ──────────────────────────────────────────
    let parsedData = null;
    try {
      parsedData = JSON.parse(dataText);
      if (!Array.isArray(parsedData) || parsedData.length === 0) {
        throw new Error('Les données doivent être un tableau d\'objets non-vide.');
      }
    } catch (e) {
      setError(`JSON invalide : ${e.message}`);
      return;
    }

    setStoredApiKey(apiKey);
    setLoading(true);

    try {
      const res = await api.analyze({
        application: selectedApp,
        dataset: selectedDs,
        analysis: analyses,
        data: parsedData,
        include_ai: includeAi,
        group_by: groupBy || undefined,
        language: analysisLang,
        apiKey: apiKey,
      });

      if (!res.success) {
        throw new Error(res.error || 'Échec de la validation du schéma de données.');
      }

      const report = {
        ...res,
        label: `${selectedApp} / ${selectedDs}`,
      };
      setReport(report);
      saveHistory({
        kind: 'single',
        title: report.label,
        app: selectedApp,
        datasets: [selectedDs],
        rows: parsedData.length,
        analyses,
        aiStatus: res.ai_status || null,
        groupBy: groupBy || null,
        report,
        payloads: parsedData,
      });
    } catch (err) {
      setError(err.message || "Erreur lors de l'exécution de l'analyse.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header with high contrast in both light and dark mode */}
      <div>
        <div className="flex items-center space-x-2 text-indigo-600 dark:text-indigo-400 text-xs font-mono uppercase tracking-wider">
          <Layers className="h-4 w-4" />
          <span>{t('analytics.header_badge', 'Formal Secure Pipeline')}</span>
        </div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{t('analytics.header_title', 'Analytics Execution with Schema & API Key')}</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          {t('analytics.header_subtitle', 'Secure call validating incoming data against declared types in the database.')}
        </p>
      </div>

      {/* Selectors Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4 transition-colors">
        {/* Mode toggle */}
        <label className="inline-flex items-center space-x-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none font-medium">
          <input
            type="checkbox"
            checked={multiMode}
            onChange={toggleMultiMode}
            className="h-4 w-4 rounded accent-indigo-600"
          />
          <span>{t('analytics.mode_toggle', 'Multi-dataset analysis — several datasets in one pass (cross-links + consolidated verdict)')}</span>
        </label>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5 uppercase tracking-wider">{t('analytics.select_app', 'Application')}</label>
            <select
              value={selectedApp}
              onChange={(e) => {
                setSelectedApp(e.target.value);
                setSelectedDs('');
                setSelectedDsList([]);
                setGroupBy('');
              }}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 font-medium"
            >
              <option value="">{t('analytics.select_app_placeholder', 'Select an application...')}</option>
              {apps.map((a) => (
                <option key={a.id} value={a.slug}>{a.name} ({a.slug})</option>
              ))}
            </select>
          </div>

          <div>
            {multiMode ? (
              <>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5 uppercase tracking-wider">
                  {t('analytics.datasets_count', 'Datasets ({count} / 10)').replace('{count}', selectedDsList.length)}
                </label>
                <div className="max-h-28 overflow-y-auto px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1.5">
                  {filteredDatasets.length === 0 && (
                    <span className="text-slate-400 italic">{t('analytics.no_dataset_placeholder', 'No dataset declared for this application.')}</span>
                  )}
                  {filteredDatasets.map((d) => (
                    <label key={d.id} className="flex items-center space-x-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedDsList.includes(d.slug)}
                        onChange={() => toggleDsInList(d.slug)}
                        className="h-3.5 w-3.5 rounded accent-indigo-600"
                      />
                      <span>{d.name} <span className="text-slate-400 font-mono">({d.slug})</span></span>
                    </label>
                  ))}
                </div>
              </>
            ) : (
              <>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5 uppercase tracking-wider">{t('analytics.select_dataset', 'Dataset')}</label>
                <select
                  value={selectedDs}
                  onChange={(e) => setSelectedDs(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 font-medium"
                >
                  <option value="">{t('analytics.select_dataset_placeholder', 'Select a dataset...')}</option>
                  {filteredDatasets.map((d) => (
                    <option key={d.id} value={d.slug}>{d.name} ({d.slug})</option>
                  ))}
                </select>
              </>
            )}
          </div>

          <div>
            <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5 uppercase tracking-wider">{t('analytics.api_key_label', 'API Key (X-API-Key)')}</label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={t('analytics.api_key_placeholder', 'anal_...')}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 font-mono"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-700 dark:text-slate-300 font-semibold mb-1.5 uppercase tracking-wider">
            {multiMode ? t('analytics.data_json_multi', 'JSON Data (object per dataset)') : t('analytics.data_json_single', 'JSON Data')}
          </label>
          <textarea
            value={dataText}
            onChange={(e) => setDataText(e.target.value)}
            rows={6}
            className="w-full p-3 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-emerald-700 dark:text-emerald-300 border border-slate-200 dark:border-slate-800 rounded-xl focus:outline-none focus:border-indigo-500 resize-none leading-relaxed"
          />
          {multiMode && (
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              {t('analytics.json_per_dataset', 'JSON must contain a row array per selected dataset (same format as the example).')}
            </p>
          )}
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/40 text-xs text-rose-700 dark:text-rose-300 flex items-center space-x-2">
            <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          <div className="flex items-center space-x-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
              {t('analytics.language_label', 'Report Language:')}
            </span>
            <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setAnalysisLang('fr')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                  analysisLang === 'fr'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                🇫🇷 FR
              </button>
              <button
                type="button"
                onClick={() => setAnalysisLang('en')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                  analysisLang === 'en'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                🇬🇧 EN
              </button>
            </div>
          </div>

          <button
            onClick={handleRun}
            disabled={loading}
            className="py-2.5 px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors flex items-center space-x-2 shadow-md shadow-indigo-600/20"
          >
            {loading ? (
              <span>{t('analytics.computing', 'Computing...')}</span>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{multiMode ? t('analytics.run_consolidated', 'Execute Consolidated Analysis') : t('analytics.run_btn', 'Execute Analysis')}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Consolidated render: synthesis panel + one BiReport per dataset */}
      {multiReport && (
        <div className="space-y-6 pt-4">
          <ConsolidatedPanel res={multiReport.res} />
          {Object.keys(multiReport.res.results || {}).map((slug) => (
            <BiReport
              key={slug}
              report={{
                label: `${selectedApp} / ${slug}`,
                results: multiReport.res.results[slug] || {},
                insights: multiReport.res.insights?.[slug] || [],
                row_count: multiReport.payloads[slug]?.length || 0,
                ai_interpretation: null,
              }}
              rawData={multiReport.payloads[slug] || []}
            />
          ))}
        </div>
      )}

      {/* Single-dataset render */}
      {report && !multiReport && (
        <div className="pt-4">
          <BiReport report={report} rawData={JSON.parse(dataText || '[]')} />
        </div>
      )}
    </div>
  );
}
