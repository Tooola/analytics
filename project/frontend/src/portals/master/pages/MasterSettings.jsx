import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, CreditCard, Mail, Save, Send, Settings, Shield, User } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { masterApi } from '../masterApi';

const GROUPS = [
  { id: 'smtp', labelFr: 'Email (SMTP Brevo)', labelEn: 'Email (SMTP)', icon: Mail },
  { id: 'payment', labelFr: 'Paiements (PayPal / PawaPay)', labelEn: 'Payments', icon: CreditCard },
  { id: 'one_time', labelFr: 'Paiement Unique (Pass)', labelEn: 'One-Time Pass', icon: CreditCard },
  { id: 'ai', labelFr: 'Moteur IA (Groq / OpenAI)', labelEn: 'AI Provider', icon: Cpu },
  { id: 'otp_trial', labelFr: 'OTP, Trial & Identité', labelEn: 'OTP, Trial & Identity', icon: Shield },
  { id: 'retention', labelFr: 'Conservation & suppressions', labelEn: 'Retention & deletion', icon: Shield },
];

export default function MasterSettings() {
  const { language } = useLanguage();
  const isFr = language === 'fr';
  const [tab, setTab] = useState('smtp');
  const [raw, setRaw] = useState({});
  const [values, setValues] = useState({});
  const [saving, setSaving] = useState(false);
  const [testEmail, setTestEmail] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [profile, setProfile] = useState(null);
  const [profileForm, setProfileForm] = useState({ email: '', current_password: '', new_password: '' });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState('');
  const [profileError, setProfileError] = useState('');

  const loadSettings = async () => {
    try {
      const data = await masterApi.getSettings();
      setRaw(data || {});
      const flat = {};
      Object.entries(data || {}).forEach(([grp, fields]) => {
        Object.entries(fields || {}).forEach(([k, meta]) => {
          flat[`${grp}.${k}`] = meta.is_secret ? '' : meta.value ?? '';
        });
      });
      setValues(flat);
    } catch (err) {
      setError(err.message);
    }
  };

  const loadProfile = async () => {
    try {
      const data = await masterApi.getProfile();
      setProfile(data);
      setProfileForm((prev) => ({ ...prev, email: data?.email || '' }));
    } catch (err) {
      setProfileError(err.message);
    }
  };

  useEffect(() => {
    loadSettings();
    loadProfile();
  }, []);

  const handleProfileSave = async (e) => {
    e.preventDefault();
    setProfileSaving(true);
    setProfileError('');
    setProfileFeedback('');
    try {
      const payload = { email: profileForm.email || null };
      if (profileForm.new_password) {
        payload.current_password = profileForm.current_password;
        payload.new_password = profileForm.new_password;
      }
      const updated = await masterApi.updateProfile(payload);
      setProfile(updated);
      setProfileForm((prev) => ({ ...prev, current_password: '', new_password: '' }));
      setProfileFeedback(isFr ? 'Profil mis à jour.' : 'Profile updated.');
    } catch (err) {
      setProfileError(err.message);
    } finally {
      setProfileSaving(false);
    }
  };

  const setVal = (grp, key, v) => {
    setValues((prev) => ({ ...prev, [`${grp}.${key}`]: v }));
  };

  const getVal = (grp, key) => values[`${grp}.${key}`] ?? '';
  const hasSecret = (grp, key) => Boolean(raw?.[grp]?.[key]?.has_value);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const items = [];
      Object.entries(raw).forEach(([grp, fields]) => {
        Object.entries(fields).forEach(([k, meta]) => {
          const val = values[`${grp}.${k}`] ?? '';
          if (meta.is_secret && !val.trim()) return;
          items.push({
            group_name: grp,
            key: k,
            value: String(val),
            is_secret: Boolean(meta.is_secret),
          });
        });
      });
      await masterApi.updateSettings(items);
      setFeedback(isFr ? 'Paramètres plateforme sauvegardés et chiffrés en BDD.' : 'Settings saved and encrypted.');
      await loadSettings();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSendTestEmail = async () => {
    if (!testEmail.trim()) return;
    setSendingTest(true);
    setError('');
    setFeedback('');
    try {
      const res = await masterApi.sendTestEmail(testEmail.trim(), language);
      setFeedback(
        isFr
          ? `Test SMTP envoyé vers ${testEmail} (console_fallback=${res.console_fallback}).`
          : `Test email triggered for ${testEmail}.`
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setSendingTest(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex items-start gap-3.5">
        <div className="h-11 w-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20 shrink-0">
          <Settings className="h-5 w-5" />
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
            CONFIGURATION À CHAUD
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
            {isFr ? 'Paramètres Plateforme' : 'Platform Settings'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {isFr
              ? 'Les clés secrètes sont chiffrées en base (Fernet AES) et surchargent le fichier .env immédiatement.'
              : 'Secrets are Fernet-encrypted at rest and override .env defaults dynamically.'}
          </p>
        </div>
      </div>

      <form
        onSubmit={handleProfileSave}
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-4 text-xs"
      >
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <User className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              {isFr ? 'Mon profil opérateur' : 'My operator profile'}
            </h2>
            <p className="text-[11px] text-slate-500">
              {profile?.username || ''} · {profile?.role || ''}
            </p>
          </div>
        </div>
        {profileError && <div role="alert" className="p-2.5 rounded-xl bg-red-50 text-red-600">{profileError}</div>}
        {profileFeedback && <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700">{profileFeedback}</div>}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="text-[10px] font-bold uppercase text-slate-400">
            {isFr ? 'Adresse e-mail de connexion' : 'Sign-in e-mail'}
            <input
              type="email"
              required
              value={profileForm.email}
              onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
              className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
            />
          </label>
          <label className="text-[10px] font-bold uppercase text-slate-400">
            {isFr ? 'Mot de passe actuel' : 'Current password'}
            <input
              type="password"
              autoComplete="current-password"
              value={profileForm.current_password}
              onChange={(e) => setProfileForm({ ...profileForm, current_password: e.target.value })}
              className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
            />
          </label>
          <label className="text-[10px] font-bold uppercase text-slate-400">
            {isFr ? 'Nouveau mot de passe (8+)' : 'New password (8+)'}
            <input
              type="password"
              minLength={8}
              autoComplete="new-password"
              value={profileForm.new_password}
              onChange={(e) => setProfileForm({ ...profileForm, new_password: e.target.value })}
              className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
            />
          </label>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={profileSaving}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold shadow-sm shadow-indigo-600/25 disabled:opacity-50 transition-colors"
          >
            {profileSaving ? '…' : isFr ? 'Mettre à jour mon profil' : 'Update my profile'}
          </button>
        </div>
      </form>

      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
        {GROUPS.map((g) => {
          const Icon = g.icon;
          const active = tab === g.id;
          return (
            <button
              key={g.id}
              onClick={() => setTab(g.id)}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                active
                  ? 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{isFr ? g.labelFr : g.labelEn}</span>
            </button>
          );
        })}
      </div>

      {error && <div className="p-3 rounded-xl bg-red-50 text-red-600 text-xs">{error}</div>}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{feedback}</span>
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-5 text-xs"
      >
        {tab === 'smtp' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">SMTP Host</label>
                <input
                  value={getVal('smtp', 'host')}
                  onChange={(e) => setVal('smtp', 'host', e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">SMTP Port</label>
                <input
                  value={getVal('smtp', 'port')}
                  onChange={(e) => setVal('smtp', 'port', e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">SMTP User</label>
                <input
                  value={getVal('smtp', 'user')}
                  onChange={(e) => setVal('smtp', 'user', e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">
                  SMTP Password {hasSecret('smtp', 'password') ? '(configuré)' : ''}
                </label>
                <input
                  type="password"
                  placeholder={hasSecret('smtp', 'password') ? '•••••••• (laisser vide pour conserver)' : 'Clé SMTP'}
                  value={getVal('smtp', 'password')}
                  onChange={(e) => setVal('smtp', 'password', e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">From Email</label>
                <input
                  value={getVal('smtp', 'from_email')}
                  onChange={(e) => setVal('smtp', 'from_email', e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">From Name</label>
                <input
                  value={getVal('smtp', 'from_name')}
                  onChange={(e) => setVal('smtp', 'from_name', e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">STARTTLS (true/false)</label>
                <select
                  value={getVal('smtp', 'use_tls') || 'true'}
                  onChange={(e) => setVal('smtp', 'use_tls', e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  <option value="true">true</option>
                  <option value="false">false</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Fallback Console OTP (true/false)</label>
                <select
                  value={getVal('smtp', 'console_fallback') || 'true'}
                  onChange={(e) => setVal('smtp', 'console_fallback', e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  <option value="true">true</option>
                  <option value="false">false</option>
                </select>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-3">
              <input
                type="email"
                value={testEmail}
                onChange={(e) => setTestEmail(e.target.value)}
                placeholder="destinataire@domaine.com"
                className="flex-1 min-w-[200px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={handleSendTestEmail}
                disabled={sendingTest}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold shadow-sm shadow-indigo-600/25 flex items-center gap-1.5 transition-colors disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{sendingTest ? '...' : isFr ? 'Envoyer un email de test' : 'Send Test Email'}</span>
              </button>
            </div>
          </div>
        )}

        {tab === 'payment' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[
              ['paypal_enabled', 'PayPal activé (true/false)'],
              ['paypal_mode', 'PayPal Mode (sandbox/live)'],
              ['paypal_url', 'PayPal API URL (endpoint officiel HTTPS)'],
              ['paypal_webhook_id', 'PayPal Webhook ID'],
              ['paypal_client_id', 'PayPal Client ID'],
              ['paypal_secret', 'PayPal Secret', true],
              ['pawapay_enabled', 'PawaPay activé (true/false)'],
              ['pawapay_api_url', 'PawaPay API URL'],
              ['pawapay_api_key', 'PawaPay API Key', true],
              ['pawapay_webhook_secret', 'PawaPay Webhook Token / Public Key (PEM)', true],
              ['sandbox_checkout_enabled', 'Checkout Sandbox activé (true/false)'],
              ['fx_buffer_percent', 'Marge fluctuation change FX (% — ex: 2.0)'],
            ].map(([k, label, isSec]) => (
              <div key={k}>
                <label className="text-[10px] font-bold uppercase text-slate-400">
                  {label} {isSec && hasSecret('payment', k) ? '(configuré)' : ''}
                </label>
                <input
                  type={isSec ? 'password' : 'text'}
                  placeholder={isSec && hasSecret('payment', k) ? '••••••••' : ''}
                  value={getVal('payment', k)}
                  onChange={(e) => setVal('payment', k, e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              </div>
            ))}
          </div>
        )}

        {tab === 'one_time' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2 flex items-center justify-between gap-4 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">
                  {isFr ? 'Activer le Paiement Unique (Pass temporaire)' : 'Enable One-Time Pass globally'}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isFr
                    ? 'Affiche la section Paiement Unique sur la Landing Page, l’Onboarding et l’Abonnement client.'
                    : 'Displays the One-Time Pass configurator across Landing, Onboarding, and Client Subscription.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={getVal('one_time', 'enabled') !== 'false'}
                onClick={() =>
                  setVal(
                    'one_time',
                    'enabled',
                    getVal('one_time', 'enabled') !== 'false' ? 'false' : 'true'
                  )
                }
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  getVal('one_time', 'enabled') !== 'false' ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    getVal('one_time', 'enabled') !== 'false' ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-400">
                {isFr ? 'Durées proposées (jours, séparées par virgule)' : 'Duration presets (comma-separated days)'}
              </label>
              <input
                value={getVal('one_time', 'duration_presets') || '7,14,30,60,90'}
                onChange={(e) => setVal('one_time', 'duration_presets', e.target.value)}
                placeholder="7,14,30,60,90"
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-400">
                {isFr ? 'Remise par défaut (%)' : 'Default discount (%)'}
              </label>
              <input
                type="number"
                min="0"
                max="90"
                step="0.5"
                value={getVal('one_time', 'default_discount_percent') || '25'}
                onChange={(e) => setVal('one_time', 'default_discount_percent', e.target.value)}
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-400">
                {isFr ? 'Texte badge promo (FR, optionnel)' : 'Promo badge text (FR, optional)'}
              </label>
              <input
                value={getVal('one_time', 'badge_text_fr')}
                onChange={(e) => setVal('one_time', 'badge_text_fr', e.target.value)}
                placeholder="Ex: Offre spéciale Pass Audit"
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-400">
                {isFr ? 'Texte badge promo (EN, optionnel)' : 'Promo badge text (EN, optional)'}
              </label>
              <input
                value={getVal('one_time', 'badge_text_en')}
                onChange={(e) => setVal('one_time', 'badge_text_en', e.target.value)}
                placeholder="Ex: Special One-Time Pass Offer"
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
              />
            </div>
          </div>
        )}

        {tab === 'ai' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-400">AI Provider</label>
              <select
                value={getVal('ai', 'provider') || 'groq'}
                onChange={(e) => setVal('ai', 'provider', e.target.value)}
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 font-mono"
              >
                <option value="groq">groq</option>
                <option value="openai">openai</option>
                <option value="mock">mock</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-400">
                Groq API Key {hasSecret('ai', 'groq_api_key') ? '(configurée)' : ''}
              </label>
              <input
                type="password"
                placeholder={hasSecret('ai', 'groq_api_key') ? '••••••••' : 'gsk_...'}
                value={getVal('ai', 'groq_api_key')}
                onChange={(e) => setVal('ai', 'groq_api_key', e.target.value)}
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
              />
            </div>
          </div>
        )}

        {tab === 'otp_trial' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-400">Nom Plateforme</label>
              <input
                value={getVal('identity', 'platform_name')}
                onChange={(e) => setVal('identity', 'platform_name', e.target.value)}
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-400">Durée Trial par défaut (jours)</label>
              <input
                type="number"
                value={getVal('trial', 'default_days')}
                onChange={(e) => setVal('trial', 'default_days', e.target.value)}
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-400">Expiration OTP (minutes)</label>
              <input
                type="number"
                value={getVal('otp', 'expire_minutes')}
                onChange={(e) => setVal('otp', 'expire_minutes', e.target.value)}
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-400">Cooldown renvoi OTP (sec)</label>
              <input
                type="number"
                value={getVal('otp', 'resend_cooldown_seconds')}
                onChange={(e) => setVal('otp', 'resend_cooldown_seconds', e.target.value)}
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
              />
            </div>
            <div className="sm:col-span-2 flex items-center justify-between gap-4 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">
                  {isFr ? 'OTP obligatoire à la connexion client' : 'OTP required on client login'}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isFr
                    ? 'Demande un code à 6 chiffres envoyé par email à chaque connexion.'
                    : 'Requests a 6-digit code sent by email on every sign-in.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={getVal('otp', 'required_on_login') !== 'false'}
                onClick={() =>
                  setVal(
                    'otp',
                    'required_on_login',
                    getVal('otp', 'required_on_login') !== 'false' ? 'false' : 'true'
                  )
                }
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  getVal('otp', 'required_on_login') !== 'false'
                    ? 'bg-indigo-600'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    getVal('otp', 'required_on_login') !== 'false' ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        )}

        {tab === 'retention' && (
          <div className="space-y-3">
            <p className="text-xs text-slate-500">
              {isFr
                ? 'Définissez une période de récupération après fermeture. Les factures et obligations légales doivent suivre leur propre durée de conservation.'
                : 'Set an account recovery window after closure. Invoices and statutory records require their own retention period.'}
            </p>
            {[
              ['account_deletion_grace_days', isFr ? 'Délai avant suppression définitive du compte (jours)' : 'Account deletion grace period (days)'],
              ['session_history_days', isFr ? 'Historique des sessions (jours)' : 'Session history retention (days)'],
              ['audit_log_days', isFr ? 'Journal d’audit (jours)' : 'Audit log retention (days)'],
            ].map(([key, label]) => (
              <div key={key} className="max-w-md">
                <label className="text-[10px] font-bold uppercase text-slate-400">{label}</label>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={getVal('retention', key)}
                  onChange={(e) => setVal('retention', key, e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent font-mono"
                />
              </div>
            ))}
          </div>
        )}

        <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold flex items-center gap-2 shadow-sm shadow-indigo-600/25"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? '...' : isFr ? 'Enregistrer la configuration' : 'Save Configuration'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
