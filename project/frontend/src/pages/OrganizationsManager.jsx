import React, { useState } from 'react';
import { 
  Building2, 
  Plus, 
  Search, 
  CheckCircle2, 
  XCircle, 
  ShieldCheck, 
  CreditCard, 
  Users, 
  Activity, 
  ArrowUpRight,
  ExternalLink,
  Sliders,
  AlertTriangle
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { emitToast } from '../shared/components/ToastProvider';

export default function OrganizationsManager() {
  const { t, language } = useLanguage();
  const isFr = language === 'fr';
  const [searchTerm, setSearchTerm] = useState('');
  const [filterPlan, setFilterPlan] = useState('all');

  // Seed / mock initial organizations for master admin view
  const [orgs, setOrgs] = useState([
    {
      id: 'org_001',
      name: 'AgriTech Solutions',
      slug: 'agritech-solutions',
      plan: 'enterprise',
      status: 'active',
      monthlyUsage: 1420,
      monthlyLimit: 25000,
      appsCount: 3,
      membersCount: 8,
      ownerEmail: 'contact@agritech.com',
      joinedAt: '2026-11-10',
    },
    {
      id: 'org_002',
      name: 'FarmTinz West Africa',
      slug: 'farmtinz-wa',
      plan: 'starter',
      status: 'active',
      monthlyUsage: 480,
      monthlyLimit: 3000,
      appsCount: 1,
      membersCount: 3,
      ownerEmail: 'ceo@farmtinz.org',
      joinedAt: '2026-11-18',
    },
    {
      id: 'org_003',
      name: 'Sahara Retail Analytics',
      slug: 'sahara-retail',
      plan: 'free',
      status: 'trial',
      monthlyUsage: 88,
      monthlyLimit: 100,
      appsCount: 1,
      membersCount: 1,
      ownerEmail: 'admin@sahara-retail.io',
      joinedAt: '2026-11-26',
    },
    {
      id: 'org_004',
      name: 'Global Logistics Hub',
      slug: 'global-logistics',
      plan: 'vip',
      status: 'active',
      monthlyUsage: 31200,
      monthlyLimit: 100000,
      appsCount: 7,
      membersCount: 19,
      ownerEmail: 'tech@globallogistics.net',
      joinedAt: '2026-10-15',
    }
  ]);

  const filteredOrgs = orgs.filter(o => {
    const matchesSearch = o.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
                          o.slug.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          o.ownerEmail.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesPlan = filterPlan === 'all' || o.plan === filterPlan;
    return matchesSearch && matchesPlan;
  });

  const getPlanBadge = (plan) => {
    switch (plan) {
      case 'vip':
        return <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800">VIP Sur-Mesure</span>;
      case 'enterprise':
        return <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">Entreprise</span>;
      case 'starter':
        return <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">Starter</span>;
      default:
        return <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">Gratuit / Trial</span>;
    }
  };

  return (
    <div className="space-y-8 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2 text-indigo-600 dark:text-indigo-400 text-xs font-mono uppercase tracking-wider">
            <Building2 className="h-4 w-4" />
            <span>Multi-Tenant & Espaces Clients</span>
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            Gestion des Organisations
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Visualisez et supervisez les structures souscrites, ajustez leurs quotas et gérez leurs accès.
          </p>
        </div>

        <button 
          onClick={() => emitToast(isFr ? 'Le provisionnement est disponible dans le Back-office SaaS.' : 'Organization provisioning is available in the SaaS back office.', 'info')}
          className="inline-flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors shadow-lg shadow-indigo-600/30"
        >
          <Plus className="h-4 w-4" />
          <span>Provisionner une Organisation</span>
        </button>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-xs text-slate-500 font-medium">Organisations Actives</span>
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">{orgs.length}</div>
          <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1 mt-1">
            <CheckCircle2 className="h-3.5 w-3.5" /> 100% opérationnelles
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-xs text-slate-500 font-medium">Requêtes Consommées (Mois)</span>
          <div className="text-2xl font-extrabold text-indigo-600 dark:text-indigo-400 mt-1">
            {orgs.reduce((acc, o) => acc + o.monthlyUsage, 0).toLocaleString()}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Sur toutes les organisations</span>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-xs text-slate-500 font-medium">Applications Connectées</span>
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {orgs.reduce((acc, o) => acc + o.appsCount, 0)}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Clés d'accès actives</span>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-xs text-slate-500 font-medium">Développeurs & Membres</span>
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {orgs.reduce((acc, o) => acc + o.membersCount, 0)}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Comptes d'accès rattachés</span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <div className="relative w-full sm:w-80">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Rechercher par nom, slug, email..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="flex items-center space-x-2 w-full sm:w-auto">
          <span className="text-xs font-semibold text-slate-500 shrink-0">Filtrer par Plan :</span>
          <select
            value={filterPlan}
            onChange={(e) => setFilterPlan(e.target.value)}
            className="text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-700 dark:text-slate-300 focus:outline-none"
          >
            <option value="all">Tous les plans</option>
            <option value="free">Gratuit / Trial</option>
            <option value="starter">Starter</option>
            <option value="enterprise">Entreprise</option>
            <option value="vip">VIP</option>
          </select>
        </div>
      </div>

      {/* Organizations Table */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
            <thead className="bg-slate-50 dark:bg-slate-950/50 text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-6 py-3.5">Organisation</th>
                <th className="px-6 py-3.5">Plan & Statut</th>
                <th className="px-6 py-3.5">Consommation Quota</th>
                <th className="px-6 py-3.5">Apps & Membres</th>
                <th className="px-6 py-3.5">Date Inscription</th>
                <th className="px-6 py-3.5 text-right">Actions Master</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-sans">
              {filteredOrgs.map((org) => {
                const percent = Math.min(100, Math.round((org.monthlyUsage / org.monthlyLimit) * 100));
                return (
                  <tr key={org.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                    <td className="px-6 py-4">
                      <div className="font-bold text-slate-900 dark:text-white text-sm">
                        {org.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 flex items-center gap-1.5 mt-0.5">
                        <span>slug: {org.slug}</span>
                        <span>•</span>
                        <span>{org.ownerEmail}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        {getPlanBadge(org.plan)}
                        <span className={`inline-block h-2 w-2 rounded-full ${org.status === 'active' ? 'bg-emerald-500' : 'bg-amber-400'}`} />
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="w-40">
                        <div className="flex justify-between text-[11px] mb-1 font-mono">
                          <span className="font-bold text-slate-800 dark:text-slate-200">{org.monthlyUsage}</span>
                          <span className="text-slate-400">/ {org.monthlyLimit} req</span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div 
                            className={`h-full rounded-full ${percent > 85 ? 'bg-rose-500' : percent > 60 ? 'bg-amber-500' : 'bg-indigo-600'}`}
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {org.appsCount} app{org.appsCount > 1 ? 's' : ''}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {org.membersCount} membre{org.membersCount > 1 ? 's' : ''}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-slate-400 font-mono text-[11px]">
                      {org.joinedAt}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <button 
                        onClick={() => emitToast(isFr ? `La gestion avancée de « ${org.name} » est disponible dans le Back-office SaaS.` : `Advanced management for “${org.name}” is available in the SaaS back office.`, 'info')}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-indigo-500 hover:text-indigo-600 text-xs font-semibold transition-colors"
                      >
                        Gérer
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
