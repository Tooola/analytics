import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Mail, RotateCcw, Save } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { masterApi } from '../masterApi';
import { useConfirm } from '../../../shared/components/ConfirmDialog';

const inputClass =
  'w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30';

export default function MasterEmailTemplates() {
  const { language } = useLanguage();
  const confirm = useConfirm();
  const isFr = language === 'fr';
  const [templateLanguage, setTemplateLanguage] = useState(language === 'en' ? 'en' : 'fr');
  const [templates, setTemplates] = useState([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [form, setForm] = useState({ subject: '', text_body: '', html_body: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const selected = useMemo(
    () => templates.find((t) => t.template_key === selectedKey),
    [templates, selectedKey]
  );

  const load = async (lang = templateLanguage) => {
    setLoading(true);
    setError('');
    try {
      const rows = await masterApi.getEmailTemplates(lang);
      setTemplates(rows || []);
      const next = rows?.find((t) => t.template_key === selectedKey) || rows?.[0];
      if (next) {
        setSelectedKey(next.template_key);
        setForm({
          subject: next.subject || '',
          text_body: next.text_body || '',
          html_body: next.html_body || '',
        });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(templateLanguage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateLanguage]);

  const selectTemplate = (item) => {
    setSelectedKey(item.template_key);
    setForm({
      subject: item.subject || '',
      text_body: item.text_body || '',
      html_body: item.html_body || '',
    });
    setFeedback('');
    setError('');
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      await masterApi.updateEmailTemplate(selected.template_key, templateLanguage, {
        subject: form.subject,
        text_body: form.text_body,
        html_body: form.html_body || null,
      });
      setFeedback(isFr ? 'Modèle enregistré. Les prochains emails utilisent cette version.' : 'Template saved. New e-mails use this version.');
      await load(templateLanguage);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!selected) return;
    const accepted = await confirm({
      title: isFr ? 'Rétablir le modèle par défaut ?' : 'Restore the default template?',
      message: isFr
        ? `Le modèle « ${selected.template_key} » sera remplacé par la version par défaut.`
        : `The “${selected.template_key}” template will be replaced with its default version.`,
      confirmLabel: isFr ? 'Rétablir le modèle' : 'Restore template',
    });
    if (!accepted) return;
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      await masterApi.resetEmailTemplate(selected.template_key, templateLanguage);
      setFeedback(isFr ? 'Modèle réinitialisé.' : 'Template reset.');
      await load(templateLanguage);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="h-11 w-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20 shrink-0">
            <Mail className="h-5 w-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              COMMUNICATIONS
            </p>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {isFr ? 'Modèles d’emails' : 'Email templates'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {isFr
                ? 'Personnalisez les emails transactionnels FR/EN avec les variables indiquées. Une sauvegarde s’applique immédiatement.'
                : 'Customize FR/EN transactional e-mails using the listed placeholders. Saving applies immediately.'}
            </p>
          </div>
        </div>
        <div className="inline-flex p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {['fr', 'en'].map((lng) => (
            <button
              key={lng}
              onClick={() => setTemplateLanguage(lng)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase ${
                templateLanguage === lng
                  ? 'bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300'
                  : 'text-slate-500'
              }`}
            >
              {lng}
            </button>
          ))}
        </div>
      </div>

      {error && <div role="alert" className="p-3 rounded-xl bg-red-50 text-red-600 text-xs">{error}</div>}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 items-start">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2 space-y-1">
          {loading ? (
            <p className="p-4 text-xs text-slate-400">{isFr ? 'Chargement…' : 'Loading…'}</p>
          ) : (
            templates.map((item) => (
              <button
                key={item.template_key}
                onClick={() => selectTemplate(item)}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-colors ${
                  selectedKey === item.template_key
                    ? 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 font-bold'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span className="block truncate">{item.label}</span>
                <span className="block mt-0.5 text-[10px] font-mono text-slate-400">
                  {item.template_key}
                  {item.is_customized ? ' • custom' : ''}
                </span>
              </button>
            ))
          )}
        </div>

        {selected ? (
          <form
            onSubmit={handleSave}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">{selected.label}</h2>
                <p className="text-[10px] text-slate-400 font-mono">
                  {selected.template_key} · {templateLanguage.toUpperCase()}
                </p>
              </div>
              <span
                className={`px-2 py-1 rounded-lg text-[10px] font-bold ${
                  selected.is_customized
                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                    : 'bg-slate-100 text-slate-500 dark:bg-slate-800'
                }`}
              >
                {selected.is_customized ? (isFr ? 'Personnalisé' : 'Customized') : isFr ? 'Par défaut' : 'Default'}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {selected.placeholders?.map((placeholder) => (
                <code
                  key={placeholder}
                  className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-600 dark:text-slate-300"
                >
                  {'{{ '}
                  {placeholder}
                  {' }}'}
                </code>
              ))}
            </div>

            <label className="block text-[10px] font-bold uppercase text-slate-400">
              {isFr ? 'Objet' : 'Subject'}
              <input
                required
                value={form.subject}
                onChange={(e) => setForm((prev) => ({ ...prev, subject: e.target.value }))}
                className={inputClass}
              />
            </label>

            <label className="block text-[10px] font-bold uppercase text-slate-400">
              {isFr ? 'Version texte' : 'Plain text'}
              <textarea
                required
                rows={8}
                value={form.text_body}
                onChange={(e) => setForm((prev) => ({ ...prev, text_body: e.target.value }))}
                className={`${inputClass} font-mono`}
              />
            </label>

            <label className="block text-[10px] font-bold uppercase text-slate-400">
              HTML ({isFr ? 'optionnel' : 'optional'})
              <textarea
                rows={7}
                value={form.html_body}
                onChange={(e) => setForm((prev) => ({ ...prev, html_body: e.target.value }))}
                className={`${inputClass} font-mono`}
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={handleReset}
                disabled={saving || !selected.is_customized}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 disabled:opacity-40 flex items-center gap-1.5"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {isFr ? 'Réinitialiser' : 'Reset'}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Save className="h-4 w-4" />
                {saving ? '…' : isFr ? 'Enregistrer le modèle' : 'Save template'}
              </button>
            </div>
          </form>
        ) : (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-xs text-slate-400">
            {isFr ? 'Aucun modèle disponible.' : 'No template available.'}
          </div>
        )}
      </div>
    </div>
  );
}
