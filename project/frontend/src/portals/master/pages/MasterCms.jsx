import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileText, Save } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { masterApi } from '../masterApi';

export default function MasterCms() {
  const { language } = useLanguage();
  const isFr = language === 'fr';
  const [entries, setEntries] = useState([]);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    masterApi
      .getCms()
      .then((res) => setEntries(res || []))
      .catch((err) => setError(err.message));
  }, []);

  const updateField = (idx, field, val) => {
    setEntries((prev) => prev.map((e, i) => (i === idx ? { ...e, [field]: val } : e)));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      await masterApi.updateCms(
        entries.map((item) => ({
          section: item.section,
          key: item.key,
          value_fr: item.value_fr,
          value_en: item.value_en,
        }))
      );
      setFeedback(isFr ? 'Contenu CMS de la Landing mis à jour.' : 'Landing CMS content saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
            LANDING PAGE DYNAMIQUE
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <FileText className="h-5 w-5 text-indigo-600" />
            <span>{isFr ? 'CMS Landing (FR / EN)' : 'Landing Page CMS'}</span>
          </h1>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
        >
          <Save className="h-4 w-4" />
          <span>{saving ? '...' : isFr ? 'Publier sur la Landing' : 'Publish to Landing'}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-xl bg-red-50 text-red-600 text-xs">{error}</div>}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="space-y-3">
        {entries.map((item, idx) => (
          <div
            key={`${item.section}-${item.key}`}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-mono">
              <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 font-bold uppercase">
                {item.section}
              </span>
              <span className="text-slate-500">{item.key}</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Français</label>
                <textarea
                  rows={2}
                  value={item.value_fr}
                  onChange={(e) => updateField(idx, 'value_fr', e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">English</label>
                <textarea
                  rows={2}
                  value={item.value_en}
                  onChange={(e) => updateField(idx, 'value_en', e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </form>
  );
}
