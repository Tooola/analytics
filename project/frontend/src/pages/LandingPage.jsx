import React, { useState, useEffect } from 'react';
import { 
  Activity, 
  Zap, 
  ShieldCheck, 
  Code2, 
  Layers, 
  RefreshCw, 
  Building2, 
  CreditCard, 
  CheckCircle2, 
  ArrowRight, 
  Copy, 
  Check, 
  Sun, 
  Moon, 
  Languages, 
  Terminal, 
  Cpu, 
  Sparkles, 
  ExternalLink,
  ChevronRight,
  TrendingUp,
  AlertTriangle,
  Lock,
  Server,
  Mail,
  Send
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { api, getApiBase } from '../api/client';
import { publicApi } from '../portals/public/publicApi';
import { formatMoney } from '../shared/utils/currency';

export default function LandingPage({ onGoToLogin, onGoToRegister, onGoToQuickTest }) {
  const { language, toggleLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [sdkTab, setSdkTab] = useState('ts');
  const [billingCycle, setBillingCycle] = useState('monthly'); // 'monthly' | 'yearly'
  const [health, setHealth] = useState(null);

  // Dynamic Country / Plans / CMS from backend
  const [countries, setCountries] = useState([]);
  const [selectedCountry, setSelectedCountry] = useState('BJ');
  const [plans, setPlans] = useState([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [cmsSections, setCmsSections] = useState({});

  const cms = (section, key, fallback) => {
    const val = cmsSections?.[section]?.[key]?.[language];
    return val && val.trim() ? val : fallback;
  };

  const [contactForm, setContactForm] = useState({
    name: '',
    email: '',
    company: '',
    volume: 'opt1',
    message: ''
  });
  const [contactSubmitting, setContactSubmitting] = useState(false);
  const [contactSent, setContactSent] = useState(false);
  const [contactError, setContactError] = useState('');

  const handleContactSubmit = async (e) => {
    e.preventDefault();
    if (!contactForm.email || !contactForm.name) return;
    setContactSubmitting(true);
    setContactError('');
    try {
      await publicApi.submitContact(contactForm);
      setContactSent(true);
      setContactForm({ name: '', email: '', company: '', volume: 'opt1', message: '' });
    } catch (err) {
      setContactError(err.message || "Erreur lors de l'envoi.");
    } finally {
      setContactSubmitting(false);
    }
  };

  useEffect(() => {
    api.getHealth().then(setHealth).catch(() => setHealth(null));
    publicApi.getCountries().then((res) => setCountries(res?.countries || [])).catch(() => {});
    publicApi.getLandingCms().then((res) => setCmsSections(res?.sections || {})).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    setPlansLoading(true);
    publicApi
      .getPlans(selectedCountry)
      .then((res) => {
        if (active) setPlans(res?.plans || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setPlansLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedCountry]);

  const handleCopyCmd = (text) => {
    navigator.clipboard.writeText(text);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 2000);
  };

  const handleCopySnippet = (text) => {
    navigator.clipboard.writeText(text);
    setCopiedSnippet(true);
    setTimeout(() => setCopiedSnippet(false), 2000);
  };

  const sdkSnippets = {
    ts: `import { AnalyticsClient } from 'open-analytics-ai';

// 1. Initialiser le client (URL de production préconfigurée)
const client = new AnalyticsClient();

// 2. Analyser vos données en 1 seule ligne
const report = await client.quickAnalyze({
  data: [
    { date: '2026-11-01', ventes: 150, visiteurs: 3200, panier_moyen: 45.2 },
    { date: '2026-11-02', ventes: 180, visiteurs: 3500, panier_moyen: 48.0 },
    { date: '2026-11-03', ventes: 120, visiteurs: 2900, panier_moyen: 42.1 }
  ],
  language: '${language}'
});

// 3. Exploiter les insights et le plan d'action
console.log(report.insights);
console.log(report.ai_interpretation.action_plan);`,
    py: `import requests

# Appel universel REST API
response = requests.post(
    "${getApiBase()}/api/v1/analyze/quick",
    json={
        "data": [
            {"date": "2026-11-01", "ventes": 150, "visiteurs": 3200},
            {"date": "2026-11-02", "ventes": 180, "visiteurs": 3500}
        ],
        "language": "${language}",
        "include_ai": True
    }
)
report = response.json()
print("Synthèse :", report.get("ai_interpretation", {}).get("executive_summary"))`,
    curl: `curl -X POST "${getApiBase()}/api/v1/analyze/quick" \\
  -H "Content-Type: application/json" \\
  -d '{
    "data": [
      {"date": "2026-11-01", "ventes": 150, "marge": 45.2},
      {"date": "2026-11-02", "ventes": 180, "marge": 48.0}
    ],
    "language": "${language}",
    "include_ai": true
  }'`
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans selection:bg-indigo-500 selection:text-white transition-colors">
      
      {/* 1. Header & Navigation */}
      <header className="sticky top-0 z-50 backdrop-blur-md bg-white/80 dark:bg-slate-950/80 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          {/* Logo */}
          <div className="flex items-center space-x-3 cursor-pointer" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
            <div className="h-9 w-9 rounded-xl bg-gradient-to-tr from-indigo-600 to-indigo-500 flex items-center justify-center text-white shadow-md shadow-indigo-600/30">
              <Activity className="h-5 w-5" />
            </div>
            <div className="flex items-center space-x-1.5">
              <span className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white">
                Open Analytics
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800">
                AI
              </span>
            </div>
          </div>

          {/* Nav Links */}
          <nav className="hidden md:flex items-center space-x-6 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <a href="#features" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">
              {t('landing.nav_features', 'Fonctionnalités')}
            </a>
            <a href="#sdk" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">
              {t('landing.nav_sdk', 'SDK & Code')}
            </a>
            <a href="#pricing" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">
              {t('landing.nav_pricing', 'Tarifs')}
            </a>
            <a href="#security" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">
              {t('landing.nav_security', 'Sécurité')}
            </a>
            <a href="#contact" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">
              {t('landing.nav_contact', 'Contact')}
            </a>
          </nav>

          {/* Action Buttons */}
          <div className="flex items-center space-x-3">
            {/* Lang switcher */}
            <button
              onClick={toggleLanguage}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold flex items-center space-x-1 transition-colors"
              title={language === 'fr' ? 'Switch to English' : 'Passer en Français'}
            >
              <Languages className="h-4 w-4 text-indigo-500" />
              <span className="uppercase font-mono text-[11px] font-bold">{language}</span>
            </button>

            {/* Theme switcher */}
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
              title={theme === 'dark' ? 'Mode clair' : 'Mode sombre'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-slate-600" />}
            </button>

            {/* Client Login */}
            <button
              onClick={onGoToLogin}
              className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 transition-colors"
            >
              {t('landing.nav_login', 'Se connecter')}
            </button>

            {/* Start Free */}
            <button
              onClick={onGoToQuickTest}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-md shadow-indigo-600/30 transition-all hover:scale-105"
            >
              {t('landing.nav_start', 'Tester Gratuitement')}
            </button>
          </div>
        </div>
      </header>

      {/* 2. Hero Section */}
      <section className="relative overflow-hidden pt-16 pb-20 lg:pt-24 lg:pb-32">
        {/* Glow Effects */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[350px] bg-gradient-to-tr from-indigo-500/20 to-purple-500/20 blur-[120px] rounded-full pointer-events-none" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative">
          <div className="text-center max-w-3xl mx-auto space-y-6">
            {/* Pill Badge */}
            <div className="inline-flex items-center space-x-2 px-3 py-1.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-xs font-semibold shadow-sm">
              <Sparkles className="h-3.5 w-3.5 text-indigo-500 animate-pulse" />
              <span>{cms('hero', 'badge', t('landing.hero_badge', "Moteur d'Intelligence Décisionnelle & Causale"))}</span>
            </div>

            {/* Main Headline */}
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight text-slate-900 dark:text-white leading-[1.15]">
              {cms('hero', 'title_1', t('landing.hero_title_1', 'Transformez vos données en'))}{' '}
              <span className="bg-gradient-to-r from-indigo-600 via-indigo-500 to-purple-600 bg-clip-text text-transparent">
                {cms('hero', 'title_2', t('landing.hero_title_2', 'décisions stratégiques'))}
              </span>
            </h1>

            {/* Subtitle */}
            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed font-normal max-w-2xl mx-auto">
              {cms('hero', 'subtitle', t('landing.hero_subtitle', "Plateforme universelle d'analyses statistiques automatisées, détection de signaux faibles et explications causales par IA. Intégrez la décision intelligente en 1 appel API."))}
            </p>

            {/* CTAs */}
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3.5">
              <button
                onClick={() => onGoToRegister && onGoToRegister('free')}
                className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm shadow-xl shadow-indigo-600/30 flex items-center justify-center space-x-2 transition-all hover:scale-105"
              >
                <Zap className="h-4 w-4" />
                <span>{t('landing.cta_trial', "Démarrer l'Essai Gratuit (14 jours)")}</span>
              </button>

              <button
                onClick={onGoToQuickTest}
                className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-indigo-600 text-slate-800 dark:text-slate-200 font-bold text-sm shadow-sm flex items-center justify-center space-x-2 transition-all"
              >
                <Terminal className="h-4 w-4 text-indigo-500" />
                <span>{t('landing.cta_test', 'Tester le Moteur en Direct')}</span>
              </button>
            </div>

            {/* Quick npm install command bar */}
            <div className="pt-4 flex items-center justify-center">
              <div className="inline-flex items-center space-x-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-950 text-slate-300 border border-slate-800 font-mono text-xs shadow-inner">
                <span className="text-indigo-400 select-none">$</span>
                <span className="font-semibold text-white">npm install open-analytics-ai</span>
                <button
                  onClick={() => handleCopyCmd('npm install open-analytics-ai')}
                  className="ml-2 text-slate-400 hover:text-white transition-colors"
                  title="Copier la commande"
                >
                  {copiedCmd ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          </div>

          {/* Interactive Simulation / Live Preview Box */}
          <div className="mt-14 max-w-5xl mx-auto rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl overflow-hidden text-white">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/70">
              <div className="flex items-center space-x-2">
                <div className="h-3 w-3 rounded-full bg-rose-500/80" />
                <div className="h-3 w-3 rounded-full bg-amber-500/80" />
                <div className="h-3 w-3 rounded-full bg-emerald-500/80" />
                <span className="ml-2 text-xs font-mono text-slate-400">Open Analytics Engine • Live Interactive Simulation</span>
              </div>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold">
                API 200 OK • 180ms
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
              {/* Left Column: Data Sent */}
              <div className="p-6 space-y-4">
                <div className="flex items-center justify-between text-xs font-mono text-slate-400">
                  <span>INPUT: POST /api/v1/analyze/quick</span>
                  <span className="text-indigo-400">JSON Payload</span>
                </div>
                <div className="p-4 rounded-xl bg-slate-950 font-mono text-xs text-slate-300 leading-relaxed overflow-x-auto border border-slate-800/80">
                  <pre>{`{
  "label": "ventes-q4-2026",
  "language": "${language}",
  "data": [
    { "date": "2026-11-25", "ca": 14200, "panier": 48.5, "taux_rebond": 0.32 },
    { "date": "2026-11-26", "ca": 18900, "panier": 54.0, "taux_rebond": 0.28 },
    { "date": "2026-11-27", "ca": 22100, "panier": 59.2, "taux_rebond": 0.22 }
  ]
}`}</pre>
                </div>
                <div className="text-[11px] text-slate-400 flex items-center gap-2">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Aucun entraînement requis • Typage et détection d'anomalies automatiques</span>
                </div>
              </div>

              {/* Right Column: AI & Statistical Insights Output */}
              <div className="p-6 space-y-4 bg-slate-950/40">
                <div className="flex items-center justify-between text-xs font-mono text-slate-400">
                  <span>OUTPUT: Moteur d'Orientation Stratégique</span>
                  <span className="text-emerald-400">Restitution DG</span>
                </div>

                <div className="space-y-3">
                  {/* Executive Summary Card */}
                  <div className="p-3.5 rounded-xl bg-indigo-950/40 border border-indigo-800/60">
                    <span className="text-[11px] uppercase font-bold tracking-wider text-indigo-300 block mb-1">
                      Synthèse Direction Générale
                    </span>
                    <p className="text-xs text-slate-200 leading-relaxed">
                      "Forte accélération du chiffre d'affaires (+55,6%) corrélée à une baisse de 10 points du taux de rebond. Le panier moyen gagne +10,7€, signalant une efficacité accrue du canal d'acquisition."
                    </p>
                  </div>

                  {/* Facteurs Causaux & Signaux */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                      <span className="text-[10px] text-slate-400 uppercase font-mono block">Facteur Causal Clé</span>
                      <span className="font-bold text-emerald-400 text-sm mt-0.5 block">+22% Marge nette</span>
                      <span className="text-[10px] text-slate-400">Lié au panier moyen</span>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                      <span className="text-[10px] text-slate-400 uppercase font-mono block">Point de Vigilance</span>
                      <span className="font-bold text-amber-400 text-sm mt-0.5 block">Stock tampon</span>
                      <span className="text-[10px] text-slate-400">Risque rupture J+5</span>
                    </div>
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-between">
                  <span className="text-[11px] text-slate-400">Généré instantanément</span>
                  <button 
                    onClick={onGoToQuickTest}
                    className="text-xs font-bold text-indigo-400 hover:text-indigo-300 flex items-center gap-1 transition-colors"
                  >
                    <span>Lancer une analyse avec vos données</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Metrics & Confidence Highlights */}
      <section className="py-12 border-y border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
            <div className="space-y-1">
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white font-mono">
                {t('landing.stat_free_requests', '100 analyses / mois')}
              </div>
              <div className="text-xs text-slate-500 font-medium">{t('landing.stat_free_desc', 'Sans carte de crédit')}</div>
            </div>
            <div className="space-y-1">
              <div className="text-2xl sm:text-3xl font-extrabold text-indigo-600 dark:text-indigo-400 font-mono">
                {t('landing.stat_sdk_deps', '0 dépendance')}
              </div>
              <div className="text-xs text-slate-500 font-medium">{t('landing.stat_sdk_desc', 'Bundle ultra-léger 3.9 kB')}</div>
            </div>
            <div className="space-y-1">
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white font-mono">
                {t('landing.stat_bilingual', 'Bilingue FR / EN')}
              </div>
              <div className="text-xs text-slate-500 font-medium">{t('landing.stat_bilingual_desc', 'Rapports & explications IA')}</div>
            </div>
            <div className="space-y-1">
              <div className="text-2xl sm:text-3xl font-extrabold text-emerald-600 dark:text-emerald-400 font-mono">
                {t('landing.stat_privacy', '100% Confidentialité')}
              </div>
              <div className="text-xs text-slate-500 font-medium">{t('landing.stat_privacy_desc', 'Données brutes jamais aux LLM')}</div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Core Features Section */}
      <section id="features" className="py-20 lg:py-28">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto space-y-4">
            <h2 className="text-xs font-mono uppercase tracking-wider text-indigo-600 dark:text-indigo-400 font-bold">
              CAPACITÉS & MODÈLES DÉCISIONNELS
            </h2>
            <h3 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {t('landing.features_title', 'Une infrastructure analytique complète en 1 seule ligne de code')}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {t('landing.features_subtitle', "Fini les tableaux de bord statiques et incompréhensibles. Obtenez instantanément des réponses claires sur le 'quoi', le 'pourquoi' et les actions à mener.")}
            </p>
          </div>

          <div className="mt-16 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {/* Feature 1 */}
            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:border-indigo-500/50 hover:shadow-lg transition-all group">
              <div className="h-12 w-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Zap className="h-6 w-6" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white mt-5">
                {t('landing.feat_1_title', 'Analyse Instantanée Sans Schéma')}
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-2">
                {t('landing.feat_1_desc', "Passez n'importe quel tableau JSON brut sans configuration préalable. Notre moteur détecte automatiquement types, valeurs aberrantes et métriques clés.")}
              </p>
            </div>

            {/* Feature 2 */}
            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:border-indigo-500/50 hover:shadow-lg transition-all group">
              <div className="h-12 w-12 rounded-2xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Cpu className="h-6 w-6" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white mt-5">
                {t('landing.feat_2_title', 'Moteur Causal & Signaux Faibles')}
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-2">
                {t('landing.feat_2_desc', "Identifiez les véritables facteurs d'explication derrière vos variations de chiffre d'affaires, de conversion ou de rétention sans confusion de corrélation.")}
              </p>
            </div>

            {/* Feature 3 */}
            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:border-indigo-500/50 hover:shadow-lg transition-all group">
              <div className="h-12 w-12 rounded-2xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center group-hover:scale-110 transition-transform">
                <RefreshCw className="h-6 w-6" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white mt-5">
                {t('landing.feat_3_title', 'Comparatif Temporel Automatique')}
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-2">
                {t('landing.feat_3_desc', "Comparez deux périodes (Mois M vs M-1) sans fusion de fichiers. La plateforme identifie ce qui s'améliore, se dégrade et les points de vigilance.")}
              </p>
            </div>

            {/* Feature 4 */}
            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:border-indigo-500/50 hover:shadow-lg transition-all group">
              <div className="h-12 w-12 rounded-2xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Sparkles className="h-6 w-6" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white mt-5">
                {t('landing.feat_4_title', 'Synthèse Stratégique Dirigeant')}
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-2">
                {t('landing.feat_4_desc', "Des résumés exécutifs générés en langage clair et percutant, accompagnés d'un plan d'actions ordonné par horizon temporel.")}
              </p>
            </div>

            {/* Feature 5 */}
            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:border-indigo-500/50 hover:shadow-lg transition-all group">
              <div className="h-12 w-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Building2 className="h-6 w-6" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white mt-5">
                {t('landing.feat_5_title', 'Multi-Tenant & RBAC Entreprise')}
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-2">
                {t('landing.feat_5_desc', "Chaque structure cliente dispose de son espace sécurisé, de ses propres applications et invite ses développeurs avec permissions personnalisées.")}
              </p>
            </div>

            {/* Feature 6 */}
            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:border-indigo-500/50 hover:shadow-lg transition-all group">
              <div className="h-12 w-12 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Code2 className="h-6 w-6" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white mt-5">
                {t('landing.feat_6_title', 'SDK Officiel Multi-Environnements')}
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-2">
                {t('landing.feat_6_desc', "Package npm officiel 'open-analytics-ai' compatible Node.js, Next.js, Vite, Express, Bun, Deno et Python pour intégration instantanée.")}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Developer Experience & Code Tabs */}
      <section id="sdk" className="py-20 bg-slate-900 text-white border-y border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col lg:flex-row items-center justify-between gap-12">
            <div className="max-w-lg space-y-4">
              <div className="text-xs font-mono uppercase tracking-wider text-indigo-400 font-bold">
                DEVELOPER FIRST
              </div>
              <h3 className="text-3xl font-extrabold tracking-tight">
                {t('landing.sdk_title', 'Prêt pour les développeurs en quelques secondes')}
              </h3>
              <p className="text-sm text-slate-300 leading-relaxed">
                {t('landing.sdk_subtitle', "Conçu avec une expérience développeur soignée. Une seule commande et une fonction pour alimenter votre produit.")}
              </p>

              <div className="space-y-3 pt-2">
                <div className="flex items-center space-x-3 text-xs text-slate-300">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Disponible sur le registre public npm (`open-analytics-ai`)</span>
                </div>
                <div className="flex items-center space-x-3 text-xs text-slate-300">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Zéro dépendance dans vos paquets (utilise fetch natif)</span>
                </div>
                <div className="flex items-center space-x-3 text-xs text-slate-300">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Typage TypeScript strict avec autocomplétion VS Code</span>
                </div>
              </div>

              <div className="pt-4 flex items-center space-x-3">
                <button
                  onClick={() => handleCopyCmd('npm install open-analytics-ai')}
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 font-bold text-xs flex items-center space-x-2 transition-colors shadow-lg shadow-indigo-600/30"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{copiedCmd ? 'Copié !' : 'npm install open-analytics-ai'}</span>
                </button>
              </div>
            </div>

            {/* Code Tabs Card */}
            <div className="w-full lg:w-7/12 rounded-3xl bg-slate-950 border border-slate-800 shadow-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between bg-slate-950">
                <div className="flex items-center space-x-2">
                  <button
                    onClick={() => setSdkTab('ts')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold font-mono transition-colors ${
                      sdkTab === 'ts' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    TypeScript / Node.js
                  </button>
                  <button
                    onClick={() => setSdkTab('py')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold font-mono transition-colors ${
                      sdkTab === 'py' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Python (Requests)
                  </button>
                  <button
                    onClick={() => setSdkTab('curl')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold font-mono transition-colors ${
                      sdkTab === 'curl' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    cURL (CLI)
                  </button>
                </div>

                <button
                  onClick={() => handleCopySnippet(sdkSnippets[sdkTab])}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                  title="Copier le code"
                >
                  {copiedSnippet ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                </button>
              </div>

              <div className="p-6 font-mono text-xs text-slate-300 leading-relaxed overflow-x-auto max-h-[380px]">
                <pre>{sdkSnippets[sdkTab]}</pre>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 6. Pricing Section */}
      <section id="pricing" className="py-20 lg:py-28">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto space-y-4">
            <h2 className="text-xs font-mono uppercase tracking-wider text-indigo-600 dark:text-indigo-400 font-bold">
              OFFRES & FORFAITS
            </h2>
            <h3 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {cms('pricing', 'title', t('landing.pricing_title', 'Des tarifs transparents pour chaque étape de croissance'))}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {cms('pricing', 'subtitle', t('landing.pricing_subtitle', 'Commencez gratuitement, passez à l\'échelle quand vous êtes prêt. Tous les forfaits incluent le moteur de calcul et l\'IA.'))}
            </p>

            {/* Controls: Country/Currency Selector + Toggle Monthly / Yearly */}
            <div className="pt-4 flex flex-col sm:flex-row items-center justify-center gap-3">
              {countries.length > 0 && (
                <select
                  value={selectedCountry}
                  onChange={(e) => setSelectedCountry(e.target.value)}
                  aria-label="Pays et devise"
                  className="px-3.5 py-2 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  {countries.map((c) => (
                    <option key={c.code} value={c.code}>
                      {language === 'en' ? c.name_en : c.name_fr} ({c.currency})
                    </option>
                  ))}
                </select>
              )}

              <div className="p-1 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 inline-flex items-center space-x-1">
                <button
                  onClick={() => setBillingCycle('monthly')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                    billingCycle === 'monthly'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t('landing.pricing_monthly', 'Facturation Mensuelle')}
                </button>
                <button
                  onClick={() => setBillingCycle('yearly')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    billingCycle === 'yearly'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>{t('landing.pricing_yearly', 'Facturation Annuelle')}</span>
                  <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 font-extrabold">
                    -17%
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Pricing Cards Grid (Plans dynamiques depuis la BDD + Sur-Mesure) */}
          <div className="mt-14 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {plansLoading && plans.length === 0 ? (
              [1, 2, 3].map((idx) => (
                <div key={idx} className="rounded-3xl p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse h-96" />
              ))
            ) : (
              plans.map((p) => {
                const price = billingCycle === 'yearly' ? p.yearly_price : p.monthly_price;
                const featured = Boolean(p.is_featured);
                return (
                  <div
                    key={p.slug}
                    className={`rounded-3xl p-6 bg-white dark:bg-slate-900 flex flex-col justify-between relative ${
                      featured
                        ? 'border-2 border-indigo-600 dark:border-indigo-500 shadow-xl shadow-indigo-600/10'
                        : 'border border-slate-200 dark:border-slate-800 shadow-sm'
                    }`}
                  >
                    {featured && (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-indigo-600 text-white shadow-md">
                        {t('landing.pricing_popular', 'Le Plus Populaire')}
                      </span>
                    )}

                    <div>
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {language === 'en' ? p.name_en : p.name_fr}
                      </span>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {language === 'en' ? p.description_en : p.description_fr}
                      </p>
                      <div className="mt-4 flex items-baseline gap-1">
                        <span className="text-3xl font-extrabold text-slate-900 dark:text-white font-mono">
                          {formatMoney(price, p.currency, p.currency_symbol, p.currency_decimals, language)}
                        </span>
                        <span className="text-xs text-slate-400">/ {language === 'en' ? 'mo' : 'mois'}</span>
                      </div>
                      {!p.is_free && (
                        <span className={`text-[11px] font-medium ${featured ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}>
                          {billingCycle === 'yearly'
                            ? `${formatMoney(price * 12, p.currency, p.currency_symbol, p.currency_decimals, language)} ${language === 'en' ? 'billed yearly' : 'facturés par an'}`
                            : language === 'en' ? 'Cancel anytime' : 'Sans engagement'}
                        </span>
                      )}

                      <div className="mt-6 space-y-2.5 text-xs text-slate-600 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-4">
                        <div className="flex items-center gap-2">
                          <Check className={`h-4 w-4 shrink-0 ${featured ? 'text-indigo-600 dark:text-indigo-400' : 'text-emerald-500'}`} />
                          <span>
                            <strong>{p.max_requests < 0 ? '∞' : p.max_requests} {language === 'en' ? 'requests' : 'requêtes'}</strong> / {language === 'en' ? 'mo' : 'mois'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Check className={`h-4 w-4 shrink-0 ${featured ? 'text-indigo-600 dark:text-indigo-400' : 'text-emerald-500'}`} />
                          <span>{p.max_apps < 0 ? '∞' : p.max_apps} {language === 'en' ? 'Connected App(s)' : 'Application(s) connectée(s)'}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Check className={`h-4 w-4 shrink-0 ${featured ? 'text-indigo-600 dark:text-indigo-400' : 'text-emerald-500'}`} />
                          <span>{p.max_members < 0 ? '∞' : p.max_members} {language === 'en' ? 'Team Member(s)' : 'Collaborateur(s)'}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Check className={`h-4 w-4 shrink-0 ${featured ? 'text-indigo-600 dark:text-indigo-400' : 'text-emerald-500'}`} />
                          <span>{language === 'en' ? 'History' : 'Historique'} {p.history_days < 0 ? '∞' : `${p.history_days} ${language === 'en' ? 'days' : 'jours'}`}</span>
                        </div>
                        {p.ai_enabled && (
                          <div className="flex items-center gap-2">
                            <Check className={`h-4 w-4 shrink-0 ${featured ? 'text-indigo-600 dark:text-indigo-400' : 'text-emerald-500'}`} />
                            <span>{language === 'en' ? 'AI Insights & Causal Engine' : 'Avis IA & Analyses causales'}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <button
                      onClick={() => onGoToRegister && onGoToRegister(p.slug, billingCycle)}
                      className={`mt-8 w-full py-2.5 rounded-xl font-bold text-xs transition-colors ${
                        featured
                          ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-md shadow-indigo-600/30'
                          : 'border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {p.is_free
                        ? t('landing.pricing_cta_free', 'Démarrer Sans Frais')
                        : t('landing.pricing_cta_paid', 'Choisir ce Plan')}
                    </button>
                  </div>
                );
              })
            )}

            {/* Custom / Sur-Mesure Plan */}
            <div className="rounded-3xl p-6 bg-slate-900 border border-slate-800 text-white flex flex-col justify-between shadow-xl">
              <div>
                <span className="text-sm font-bold text-purple-300">
                  {t('landing.pricing_custom_title', 'Sur-Mesure')}
                </span>
                <p className="text-[11px] text-slate-400 mt-1">
                  {t('landing.pricing_custom_desc', 'Pour les grands comptes et volumes sur-mesure')}
                </p>
                <div className="mt-4 flex items-baseline gap-1">
                  <span className="text-3xl font-extrabold text-white font-mono">
                    {t('landing.pricing_custom_price', 'Sur Devis')}
                  </span>
                </div>
                <span className="text-[11px] text-purple-400 font-medium">
                  SLA garanti & Déploiement personnalisé
                </span>

                <div className="mt-6 space-y-2.5 text-xs text-slate-300 border-t border-slate-800 pt-4">
                  <div className="flex items-center gap-2">
                    <Check className="h-4 w-4 text-purple-400 shrink-0" />
                    <span><strong>Volumes sur-mesure ou illimités</strong></span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Check className="h-4 w-4 text-purple-400 shrink-0" />
                    <span>Applications & Devs illimités</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Check className="h-4 w-4 text-purple-400 shrink-0" />
                    <span>SLA garanti 99.9%</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Check className="h-4 w-4 text-purple-400 shrink-0" />
                    <span>Cloud dédié ou On-Premise possible</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Check className="h-4 w-4 text-purple-400 shrink-0" />
                    <span>Support & Ingénieur ITTIQ dédié</span>
                  </div>
                </div>
              </div>

              <button
                onClick={() => document.getElementById('contact')?.scrollIntoView({ behavior: 'smooth' })}
                className="mt-8 w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 font-bold text-xs text-white shadow-lg shadow-purple-600/30 transition-colors"
              >
                {t('landing.pricing_custom_cta', 'Contacter ITTIQ')}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 7. Security & Specifications (Inspired by Overview.jsx) */}
      <section id="security" className="py-20 bg-slate-100/60 dark:bg-slate-900/40 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto space-y-4">
            <h2 className="text-xs font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400 font-bold">
              ENGAGEMENTS & CONFIANCE
            </h2>
            <h3 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {t('landing.specs_title', 'Pourquoi les entreprises nous confient leurs analyses')}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {t('landing.specs_subtitle', 'Des normes strictes d\'exactitude mathématique et de protection absolue des secrets industriels.')}
            </p>
          </div>

          <div className="mt-14 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
              <div className="h-10 w-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <Lock className="h-5 w-5" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white">
                {t('landing.spec_1_title', 'Séparation Totale Données / Modèles')}
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {t('landing.spec_1_desc', "Vos enregistrements nominatifs et colonnes sensibles restent strictement dans notre moteur de calcul mathématique local. Seuls des agrégats anonymisés et synthèses statistiques sont soumis à l'IA.")}
              </p>
            </div>

            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
              <div className="h-10 w-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white">
                {t('landing.spec_2_title', 'Algorithmes Déterministes & Vérifiables')}
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {t('landing.spec_2_desc', "Les scores, tendances et corrélations sont calculés par des formules statistiques éprouvées. L'IA n'invente jamais de chiffres et s'appuie uniquement sur des faits établis.")}
              </p>
            </div>

            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
              <div className="h-10 w-10 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                <Server className="h-5 w-5" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white">
                {t('landing.spec_3_title', 'Architecture Haute Disponibilité')}
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {t('landing.spec_3_desc', "API REST ultra-rapide répondant en moins de 300 ms, résiliente et prête pour les forts volumes d'ingestion transactionnels.")}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 8. Call to Action Banner */}
      <section className="py-16">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl p-8 sm:p-12 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border border-slate-800 text-white text-center shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 right-0 -translate-y-1/2 translate-x-1/2 w-96 h-96 bg-indigo-500/20 blur-[100px] rounded-full pointer-events-none" />

            <h3 className="text-2xl sm:text-3xl font-black tracking-tight">
              {cms('cta_final', 'title', t('landing.cta_banner_title', 'Prêt à transformer vos données en leviers de croissance ?'))}
            </h3>
            <p className="text-sm text-slate-300 max-w-xl mx-auto mt-3">
              {cms('cta_final', 'subtitle', t('landing.cta_banner_subtitle', 'Créez votre compte en 1 minute ou testez directement avec vos fichiers sans inscription.'))}
            </p>

            <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-4">
              <button
                onClick={() => onGoToRegister && onGoToRegister('')}
                className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-lg shadow-indigo-600/40 transition-all hover:scale-105"
              >
                {t('landing.cta_banner_btn', 'Créer mon Espace Entreprise')}
              </button>
              <button
                onClick={onGoToQuickTest}
                className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs border border-slate-700 transition-colors"
              >
                {t('landing.cta_test', 'Tester le Moteur en Direct')}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 9. Contact Section */}
      <section id="contact" className="py-20 bg-slate-900 border-t border-slate-800">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center space-y-4 mb-12">
            <h2 className="text-xs font-mono uppercase tracking-wider text-purple-400 font-bold">
              SUR-MESURE / CUSTOM
            </h2>
            <h3 className="text-3xl font-extrabold tracking-tight text-white">
              {t('landing.contact_title', 'Parlons de votre projet')}
            </h3>
            <p className="text-sm text-slate-400 max-w-xl mx-auto">
              {t('landing.contact_subtitle', 'Volumes élevés, déploiement on-premise, intégration spécifique ? Notre équipe vous répond sous 24 h.')}
            </p>
          </div>

          <div className="bg-slate-800/60 border border-slate-700 rounded-3xl p-8 shadow-2xl">
            {contactSent ? (
              <div className="text-center py-10 space-y-4">
                <div className="inline-flex items-center justify-center h-16 w-16 rounded-full bg-emerald-500/20 text-emerald-400 mx-auto">
                  <CheckCircle2 className="h-8 w-8" />
                </div>
                <p className="text-xl font-bold text-white">
                  {t('landing.contact_success', 'Message envoyé !')}
                </p>
                <p className="text-sm text-slate-400">
                  {t('landing.contact_success_sub', "Notre équipe vous contactera dans les plus brefs délais.")}
                </p>
                <button
                  onClick={() => setContactSent(false)}
                  className="mt-4 text-xs text-purple-400 hover:text-purple-300 underline underline-offset-2"
                >
                  {t('landing.contact_send_another', 'Envoyer un autre message')}
                </button>
              </div>
            ) : (
              <form onSubmit={handleContactSubmit} className="space-y-5">
                {contactError && (
                  <div className="p-3 rounded-xl bg-red-500/20 border border-red-500/40 text-red-200 text-xs">
                    {contactError}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      {t('landing.contact_name', 'Nom complet')} <span className="text-purple-400">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={contactForm.name}
                      onChange={e => setContactForm(f => ({ ...f, name: e.target.value }))}
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent transition"
                      placeholder="Jean Dupont"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      {t('landing.contact_email', 'Email professionnel')} <span className="text-purple-400">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      value={contactForm.email}
                      onChange={e => setContactForm(f => ({ ...f, email: e.target.value }))}
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent transition"
                      placeholder="jean@entreprise.com"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      {t('landing.contact_company', 'Structure / Entreprise')}
                    </label>
                    <input
                      type="text"
                      value={contactForm.company}
                      onChange={e => setContactForm(f => ({ ...f, company: e.target.value }))}
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent transition"
                      placeholder="ACME Corp"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      {t('landing.contact_volume', 'Volume mensuel estimé')}
                    </label>
                    <select
                      value={contactForm.volume}
                      onChange={e => setContactForm(f => ({ ...f, volume: e.target.value }))}
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent transition"
                    >
                      <option value="opt1">{t('landing.contact_volume_opt1', '< 50 000 analyses/mois')}</option>
                      <option value="opt2">{t('landing.contact_volume_opt2', '50 000 – 250 000 analyses/mois')}</option>
                      <option value="opt3">{t('landing.contact_volume_opt3', '> 250 000 analyses/mois')}</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t('landing.contact_message', 'Votre message')}
                  </label>
                  <textarea
                    rows={4}
                    value={contactForm.message}
                    onChange={e => setContactForm(f => ({ ...f, message: e.target.value }))}
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent transition resize-none"
                    placeholder={t('landing.contact_message_placeholder', 'Décrivez votre cas d\'usage, vos contraintes ou vos questions...')}
                  />
                </div>

                <button
                  type="submit"
                  disabled={contactSubmitting}
                  className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-sm shadow-lg shadow-purple-600/30 transition-all hover:scale-[1.01]"
                >
                  {contactSubmitting ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      {t('landing.contact_sending', 'Envoi en cours...')}
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      {t('landing.contact_submit', 'Envoyer ma demande à ITTIQ')}
                    </>
                  )}
                </button>

                <p className="text-center text-[11px] text-slate-500">
                  <Mail className="inline h-3 w-3 mr-1" />
                  {t('landing.contact_disclaimer', 'Vos données sont uniquement utilisées pour vous recontacter. Aucun démarchage.')}
                </p>
              </form>
            )}
          </div>
        </div>
      </section>

      {/* 10. Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 py-10 bg-white dark:bg-slate-950 text-xs text-slate-500 font-mono">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center space-x-2">
            <Activity className="h-4 w-4 text-indigo-500" />
            <span className="font-bold text-slate-700 dark:text-slate-300">Open Analytics AI</span>
            <span>•</span>
            <span>{t('landing.footer_tagline', "Moteur centralisé d'intelligence décisionnelle")}</span>
          </div>

          <div className="flex items-center space-x-4">
            <div className="flex items-center space-x-2">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 animate-ping opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              <span className="text-[11px] text-slate-400">{t('landing.footer_status_operational', 'Systèmes opérationnels')}</span>
            </div>
            <span>•</span>
            <span>© {new Date().getFullYear()} ITTIQ. {t('landing.footer_rights', 'Tous droits réservés.')}</span>
          </div>
        </div>
      </footer>

    </div>
  );
}
