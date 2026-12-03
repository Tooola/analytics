import React, { useState } from 'react';
import { 
  CreditCard, 
  Check, 
  Sliders, 
  Plus, 
  Sparkles, 
  Layers, 
  Zap, 
  Clock, 
  Edit3, 
  ShieldCheck,
  DollarSign
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { emitToast } from '../shared/components/ToastProvider';

export default function PlansManager() {
  const { t, language } = useLanguage();
  const isFr = language === 'fr';

  const [plans, setPlans] = useState([
    {
      id: 'plan_free',
      slug: 'free',
      name: 'Gratuit / Découverte',
      monthlyPrice: 0,
      yearlyPrice: 0,
      monthlyRequests: 100,
      maxApps: 1,
      maxMembers: 1,
      historyDays: 7,
      hasAi: true,
      trialDays: 14,
      isFeatured: false,
      supportLevel: 'Communauté',
      isActive: true,
    },
    {
      id: 'plan_starter',
      slug: 'starter',
      name: 'Starter PME',
      monthlyPrice: 29,
      yearlyPrice: 290,
      monthlyRequests: 3000,
      maxApps: 3,
      maxMembers: 5,
      historyDays: 90,
      hasAi: true,
      trialDays: 0,
      isFeatured: true,
      supportLevel: 'Email Prioritaire',
      isActive: true,
    },
    {
      id: 'plan_enterprise',
      slug: 'enterprise',
      name: 'Entreprise & Scale',
      monthlyPrice: 99,
      yearlyPrice: 990,
      monthlyRequests: 25000,
      maxApps: 10,
      maxMembers: 20,
      historyDays: 365,
      hasAi: true,
      trialDays: 0,
      isFeatured: false,
      supportLevel: 'Support Dédié & Chat',
      isActive: true,
    },
    {
      id: 'plan_vip',
      slug: 'vip',
      name: 'VIP Sur-Mesure',
      monthlyPrice: 249,
      yearlyPrice: 2490,
      monthlyRequests: -1, // Illimité
      maxApps: -1,
      maxMembers: -1,
      historyDays: -1,
      hasAi: true,
      trialDays: 0,
      isFeatured: false,
      supportLevel: 'Account Manager 24/7',
      isActive: true,
    }
  ]);

  return (
    <div className="space-y-8 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2 text-indigo-600 dark:text-indigo-400 text-xs font-mono uppercase tracking-wider">
            <CreditCard className="h-4 w-4" />
            <span>Monétisation & Offres Commerciales</span>
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            Gestion des Plans & Quotas
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Configurez les paliers tarifaires, quotas de requêtes et conditions de souscription visibles par les clients.
          </p>
        </div>

        <button 
          onClick={() => emitToast(isFr ? 'La création de forfait sera disponible dans le Back-office SaaS.' : 'Plan creation is available in the SaaS back office.', 'info')}
          className="inline-flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors shadow-lg shadow-indigo-600/30"
        >
          <Plus className="h-4 w-4" />
          <span>Créer un Plan Personnalisé</span>
        </button>
      </div>

      {/* Plans Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {plans.map((p) => (
          <div 
            key={p.id}
            className={`rounded-3xl p-6 bg-white dark:bg-slate-900 border transition-all relative flex flex-col justify-between ${
              p.isFeatured 
                ? 'border-indigo-500 shadow-xl shadow-indigo-500/10 ring-2 ring-indigo-500/20' 
                : 'border-slate-200 dark:border-slate-800'
            }`}
          >
            {p.isFeatured && (
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-indigo-600 text-white shadow-md">
                Recommandé
              </span>
            )}

            <div>
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900 dark:text-white">{p.name}</span>
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" title="Actif" />
              </div>

              {/* Price */}
              <div className="mt-4 flex items-baseline gap-1">
                <span className="text-3xl font-extrabold text-slate-900 dark:text-white font-mono">
                  {p.monthlyPrice === 0 ? '0€' : `${p.monthlyPrice}€`}
                </span>
                <span className="text-xs text-slate-400">/ mois</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                ou {p.yearlyPrice}€ / an ({p.monthlyPrice > 0 ? '2 mois offerts' : 'Gratuit'})
              </div>

              {/* Specs */}
              <div className="mt-6 space-y-3 text-xs border-t border-slate-100 dark:border-slate-800/80 pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Volume requêtes :</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
                    {p.monthlyRequests === -1 ? 'Illimité' : `${p.monthlyRequests.toLocaleString()} / mois`}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Applications :</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
                    {p.maxApps === -1 ? 'Illimité' : `${p.maxApps} max`}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Membres équipe :</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
                    {p.maxMembers === -1 ? 'Illimité' : `${p.maxMembers} devs`}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Rétention historique :</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
                    {p.historyDays === -1 ? 'Illimitée' : `${p.historyDays} jours`}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Support :</span>
                  <span className="font-medium text-slate-700 dark:text-slate-300 text-[11px]">
                    {p.supportLevel}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-8 pt-4 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
              <button 
                onClick={() => emitToast(isFr ? `Édition de « ${p.name} » disponible dans le Back-office SaaS.` : `Edit “${p.name}” in the SaaS back office.`, 'info')}
                className="w-full py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-slate-700 dark:text-slate-300 hover:text-indigo-600 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span>Modifier Quotas</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Add-ons Preview Section */}
      <div className="p-6 rounded-3xl bg-slate-900 border border-slate-800 text-white space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-400" />
              Catalogue des Add-ons Disponibles (Achat à la carte)
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Les clients peuvent étendre leurs quotas sans changer de forfait de base.
            </p>
          </div>
          <button 
            onClick={() => emitToast(isFr ? 'La gestion des add-ons est disponible dans le Back-office SaaS.' : 'Add-on management is available in the SaaS back office.', 'info')}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold border border-slate-700"
          >
            + Configurer un Add-on
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800">
            <div className="text-xs font-bold text-indigo-400">+500 Requêtes Analytiques</div>
            <div className="text-lg font-extrabold font-mono mt-1">2,00 € <span className="text-xs font-normal text-slate-400">/ mois</span></div>
            <span className="text-[11px] text-slate-400 mt-1 block">S'applique immédiatement aux quotas API</span>
          </div>
          <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800">
            <div className="text-xs font-bold text-sky-400">+1 Application Connectée</div>
            <div className="text-lg font-extrabold font-mono mt-1">5,00 € <span className="text-xs font-normal text-slate-400">/ mois</span></div>
            <span className="text-[11px] text-slate-400 mt-1 block">Permet de générer un jeu de clés supplémentaire</span>
          </div>
          <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800">
            <div className="text-xs font-bold text-emerald-400">+1 Compte Développeur</div>
            <div className="text-lg font-extrabold font-mono mt-1">3,00 € <span className="text-xs font-normal text-slate-400">/ mois</span></div>
            <span className="text-[11px] text-slate-400 mt-1 block">Accès collaborateur avec permissions personnalisées</span>
          </div>
        </div>
      </div>
    </div>
  );
}
