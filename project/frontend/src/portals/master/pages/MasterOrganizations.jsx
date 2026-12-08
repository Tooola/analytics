import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Building2,
  CheckCircle2,
  Edit3,
  Plus,
  Power,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Country } from 'country-state-city';
import { useLanguage } from '../../../i18n/LanguageContext';
import { masterApi } from '../masterApi';
import { useConfirm } from '../../../shared/components/ConfirmDialog';

export default function MasterOrganizations() {
  const { language } = useLanguage();
  const confirm = useConfirm();
  const isFr = language === 'fr';
  const [orgs, setOrgs] = useState([]);
  const [plans, setPlans] = useState([]);
  const [currencies, setCurrencies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [planFilter, setPlanFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [createError, setCreateError] = useState('');

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    org_name: '',
    org_type: 'enterprise',
    country: 'BJ',
    currency: '',
    phone: '',
    plan_slug: 'enterprise',
    billing_cycle: 'monthly',
    status: 'active',
    owner_first_name: '',
    owner_last_name: '',
    owner_email: '',
    owner_password: '',
    custom_max_requests: '',
    custom_max_requests_per_day: '',
    custom_max_requests_per_week: '',
    custom_max_apps: '',
    custom_max_members: '',
    custom_history_days: '',
    custom_duration_days: '',
    custom_trial_days: '',
  });

  // Edit Modal
  const [editingOrg, setEditingOrg] = useState(null);
  const [editForm, setEditForm] = useState({});

  const countries = Country.getAllCountries();

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [oList, pList, cList] = await Promise.all([
        masterApi.getOrganizations({
          search: debouncedSearch,
          plan_slug: planFilter,
          org_status: statusFilter,
          include_archived: statusFilter === 'archived',
        }),
        masterApi.getPlans(),
        masterApi.getCurrencies(),
      ]);
      setOrgs(oList || []);
      setPlans(pList || []);
      setCurrencies(cList || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, planFilter, statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setCreateError('');
    const accepted = await confirm({
      title: isFr ? 'Créer cette organisation ?' : 'Create this organization?',
      message: isFr
        ? `L’organisation « ${createForm.org_name || 'nouvelle organisation'} » sera provisionnée avec le forfait ${createForm.plan_slug}.`
        : `“${createForm.org_name || 'New organization'}” will be provisioned on the ${createForm.plan_slug} plan.`,
      confirmLabel: isFr ? 'Créer l’organisation' : 'Create organization',
    });
    if (!accepted) return;
    try {
      const payload = {
        ...createForm,
        currency: createForm.currency || null,
        phone: createForm.phone || null,
        custom_max_requests: createForm.custom_max_requests !== '' ? Number(createForm.custom_max_requests) : null,
        custom_max_requests_per_day: createForm.custom_max_requests_per_day !== '' ? Number(createForm.custom_max_requests_per_day) : null,
        custom_max_requests_per_week: createForm.custom_max_requests_per_week !== '' ? Number(createForm.custom_max_requests_per_week) : null,
        custom_max_apps: createForm.custom_max_apps !== '' ? Number(createForm.custom_max_apps) : null,
        custom_max_members: createForm.custom_max_members !== '' ? Number(createForm.custom_max_members) : null,
        custom_history_days: createForm.custom_history_days !== '' ? Number(createForm.custom_history_days) : null,
        custom_duration_days: createForm.custom_duration_days !== '' ? Number(createForm.custom_duration_days) : null,
        custom_trial_days: createForm.custom_trial_days !== '' ? Number(createForm.custom_trial_days) : null,
      };
      await masterApi.createOrganization(payload);
      setCreateOpen(false);
      setCreateError('');
      setCreateForm({
        org_name: '',
        org_type: 'enterprise',
        country: 'BJ',
        currency: '',
        phone: '',
        plan_slug: plans[0]?.slug || 'enterprise',
        billing_cycle: 'monthly',
        status: 'active',
        owner_first_name: '',
        owner_last_name: '',
        owner_email: '',
        owner_password: '',
        custom_max_requests: '',
        custom_max_requests_per_day: '',
        custom_max_requests_per_week: '',
        custom_max_apps: '',
        custom_max_members: '',
        custom_history_days: '',
        custom_duration_days: '',
        custom_trial_days: '',
      });
      setFeedback(isFr ? 'Organisation créée et activée avec succès.' : 'Organization created and activated.');
      await loadData();
    } catch (err) {
      setCreateError(err.message);
    }
  };

  const openEdit = (org) => {
    setEditingOrg(org);
    setEditForm({
      name: org.name,
      plan_slug: org.plan_slug,
      billing_cycle: org.billing_cycle,
      status: org.status,
      is_suspended: org.is_suspended,
      suspended_reason: org.suspended_reason || '',
      max_requests: org.base_max_requests,
      max_requests_per_day: org.base_max_requests_per_day ?? -1,
      max_requests_per_week: org.base_max_requests_per_week ?? -1,
      max_apps: org.base_max_apps,
      max_members: org.base_max_members,
      history_days: org.base_history_days,
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setError('');
    const accepted = await confirm({
      title: isFr ? 'Appliquer les modifications ?' : 'Apply organization changes?',
      message: isFr
        ? `Les changements de forfait, de quotas ou de statut seront appliqués à « ${editingOrg?.name} ».`
        : `Plan, quota, or status changes will be applied to “${editingOrg?.name}”.`,
      confirmLabel: isFr ? 'Appliquer' : 'Apply changes',
    });
    if (!accepted) return;
    try {
      await masterApi.updateOrganization(editingOrg.id, {
        ...editForm,
        max_requests: Number(editForm.max_requests),
        max_requests_per_day: Number(editForm.max_requests_per_day ?? -1),
        max_requests_per_week: Number(editForm.max_requests_per_week ?? -1),
        max_apps: Number(editForm.max_apps),
        max_members: Number(editForm.max_members),
        history_days: Number(editForm.history_days),
      });
      setEditingOrg(null);
      setFeedback(isFr ? 'Organisation mise à jour.' : 'Organization updated.');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleResetQuota = async (orgId) => {
    const org = orgs.find((item) => item.id === orgId);
    const accepted = await confirm({
      title: isFr ? 'Réinitialiser le quota ?' : 'Reset quota?',
      message: isFr
        ? `Le compteur mensuel de ${org?.name || 'cette organisation'} sera remis à zéro.`
        : `The monthly request counter for ${org?.name || 'this organization'} will be reset to zero.`,
      confirmLabel: isFr ? 'Réinitialiser' : 'Reset quota',
      danger: true,
    });
    if (!accepted) return;
    try {
      await masterApi.resetOrgQuota(orgId);
      setFeedback(isFr ? 'Compteur mensuel réinitialisé à 0.' : 'Monthly quota reset to 0.');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleToggleSuspend = async (org) => {
    if (!org.is_suspended) {
      const accepted = await confirm({
        title: isFr ? 'Suspendre cette organisation ?' : 'Suspend this organization?',
        message: isFr
          ? `Les membres de « ${org.name} » perdront l’accès jusqu’à sa réactivation.`
          : `Members of “${org.name}” will lose access until it is reactivated.`,
        confirmLabel: isFr ? 'Suspendre' : 'Suspend',
        danger: true,
      });
      if (!accepted) return;
    }
    try {
      await masterApi.updateOrganization(org.id, {
        is_suspended: !org.is_suspended,
        suspended_reason: !org.is_suspended ? 'Suspendue depuis Master Admin ITTIQ' : '',
      });
      setFeedback(
        !org.is_suspended
          ? (isFr ? 'Organisation suspendue.' : 'Organization suspended.')
          : (isFr ? 'Organisation réactivée.' : 'Organization reactivated.')
      );
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (org) => {
    const accepted = await confirm({
      title: isFr ? 'Planifier la fermeture ?' : 'Schedule organization closure?',
      message: isFr
        ? `L’accès à « ${org.name} » sera suspendu. Une restauration restera possible pendant le délai configuré.`
        : `Access to “${org.name}” will be suspended. Restoration remains possible during the configured grace period.`,
      confirmLabel: isFr ? 'Programmer la fermeture' : 'Schedule closure',
      danger: true,
    });
    if (!accepted) return;
    try {
      const result = await masterApi.deleteOrganization(org.id);
      setFeedback(
        result.purge_after
          ? (isFr
              ? `Fermeture planifiée. Purge possible après le ${new Date(result.purge_after).toLocaleDateString('fr-FR')}.`
              : `Closure scheduled. Purge eligible after ${new Date(result.purge_after).toLocaleDateString('en-US')}.`)
          : (isFr ? 'Fermeture planifiée.' : 'Closure scheduled.')
      );
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleArchive = async (org) => {
    const accepted = await confirm({
      title: isFr ? 'Archiver cette organisation ?' : 'Archive this organization?',
      message: isFr
        ? `« ${org.name} » sera retirée des vues actives, sans effacer ses données.`
        : `“${org.name}” will be hidden from active views without deleting its data.`,
      confirmLabel: isFr ? 'Archiver' : 'Archive',
      danger: true,
    });
    if (!accepted) return;
    try {
      await masterApi.archiveOrganization(org.id);
      setFeedback(isFr ? 'Organisation archivée. Elle peut être restaurée.' : 'Organization archived. It can be restored.');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRestore = async (org) => {
    try {
      await masterApi.restoreOrganization(org.id);
      setFeedback(isFr ? 'Organisation restaurée.' : 'Organization restored.');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handlePurge = async (org) => {
    const accepted = await confirm({
      title: isFr ? 'Purger définitivement les données ?' : 'Permanently purge data?',
      message: isFr
        ? `Cette action est irréversible. Les données de « ${org.name} » seront supprimées définitivement.`
        : `This action cannot be undone. All data for “${org.name}” will be permanently deleted.`,
      requireText: org.name,
      confirmLabel: isFr ? 'Purger définitivement' : 'Permanently purge',
      danger: true,
    });
    if (!accepted) return;
    try {
      await masterApi.purgeOrganization(org.id);
      setFeedback(isFr ? 'Données purgées définitivement.' : 'Data permanently purged.');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
            MULTI-TENANT
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
            {isFr ? 'Gestion des Organisations' : 'Organizations Management'}
          </h1>
        </div>
        <button
          onClick={() => { setCreateError(''); setCreateOpen(true); }}
          className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-sm shadow-indigo-600/25 flex items-center gap-1.5"
        >
          <Plus className="h-4 w-4" />
          <span>{isFr ? 'Créer une Organisation / VIP' : 'Create Organization / VIP'}</span>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isFr ? 'Nom, slug ou email propriétaire...' : 'Name, slug or owner email...'}
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
          />
        </div>
        <select
          value={planFilter}
          onChange={(e) => setPlanFilter(e.target.value)}
          className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
        >
          <option value="">{isFr ? 'Tous les plans' : 'All plans'}</option>
          {plans.map((p) => (
            <option key={p.id} value={p.slug}>
              {p.name_fr}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
        >
          <option value="">{isFr ? 'Tous statuts' : 'All statuses'}</option>
          <option value="active">Active</option>
          <option value="trial">Trial</option>
          <option value="onboarding">Onboarding</option>
          <option value="pending_verification">Pending OTP</option>
          <option value="suspended">Suspended</option>
          <option value="archived">{isFr ? 'Archivée' : 'Archived'}</option>
        </select>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-600">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Table */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200/80 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500 font-bold">
              <tr>
                <th className="px-4 py-3">{isFr ? 'Organisation' : 'Organization'}</th>
                <th className="px-4 py-3">{isFr ? 'Propriétaire' : 'Owner'}</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">{isFr ? 'Quota mois' : 'Monthly Quota'}</th>
                <th className="px-4 py-3">{isFr ? 'Statut' : 'Status'}</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    {isFr ? 'Chargement...' : 'Loading...'}
                  </td>
                </tr>
              ) : orgs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    {isFr ? 'Aucune organisation trouvée.' : 'No organizations found.'}
                  </td>
                </tr>
              ) : (
                orgs.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3.5">
                      <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5 text-indigo-500" />
                        <span>{o.name}</span>
                        {o.created_via_admin && (
                          <span className="px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 text-[9px] font-bold">
                            ADMIN/VIP
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-slate-400 font-mono">
                        {o.country} • {o.currency} • {o.apps_count} apps • {o.members_count} membres
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-slate-800 dark:text-slate-200">{o.owner?.full_name || '—'}</p>
                      <p className="text-[11px] text-slate-400">{o.owner?.email || '—'}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 text-[10px] font-bold uppercase">
                        {o.plan_slug}
                      </span>
                      <p className="text-[10px] text-slate-400 mt-0.5 uppercase">{o.billing_cycle}</p>
                    </td>
                    <td className="px-4 py-3.5 font-mono">
                      <span className="font-bold text-slate-900 dark:text-white">{o.requests_this_month}</span>
                      <span className="text-slate-400"> / {o.max_requests < 0 ? '∞' : o.max_requests}</span>
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          o.is_suspended || o.status === 'suspended'
                            ? 'bg-red-50 text-red-600 dark:bg-red-950 dark:text-red-400'
                            : o.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
                            : 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-400'
                        }`}
                      >
                        {o.is_archived ? (isFr ? 'Archivée' : 'Archived') : o.status}
                        {!o.is_archived && o.deletion_requested_at && (
                          <span className="ml-1 px-2 py-0.5 rounded bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 text-[9px]">
                            {isFr ? 'Fermeture programmée' : 'Closure scheduled'}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => openEdit(o)}
                          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                          title={isFr ? 'Modifier plan & quotas' : 'Edit plan & quotas'}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => handleResetQuota(o.id)}
                          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-indigo-600"
                          title={isFr ? 'Reset quota mensuel' : 'Reset monthly quota'}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={!o.is_suspended}
                          onClick={() => handleToggleSuspend(o)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold border transition-colors ${
                            o.is_suspended
                              ? 'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 border-red-200 dark:border-red-900 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200'
                              : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900 hover:bg-amber-50 hover:text-amber-700 hover:border-amber-200'
                          }`}
                          title={o.is_suspended ? (isFr ? 'Réactiver (ON)' : 'Reactivate (ON)') : (isFr ? 'Suspendre (OFF)' : 'Suspend (OFF)')}
                        >
                          <Power className="h-3 w-3" />
                          <span>{o.is_suspended ? 'OFF' : 'ON'}</span>
                        </button>
                        {o.is_archived ? (
                          <>
                            <button
                              onClick={() => handleRestore(o)}
                              className="p-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950 text-emerald-600"
                              title={isFr ? 'Restaurer' : 'Restore'}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                            {o.scheduled_purge_at && new Date(o.scheduled_purge_at) <= new Date() && (
                              <button
                                onClick={() => handlePurge(o)}
                                className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950 text-red-600"
                                title={isFr ? 'Purger définitivement' : 'Purge permanently'}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => handleArchive(o)}
                              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600"
                              title={isFr ? 'Archiver' : 'Archive'}
                            >
                              <Archive className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => handleDelete(o)}
                              className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950 text-red-500"
                              title={isFr ? 'Planifier la suppression' : 'Schedule deletion'}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Modal */}
      {createOpen && (() => {
        const selectedPlan = plans.find((p) => p.slug === createForm.plan_slug);
        return (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold">{isFr ? 'Nouvelle Organisation (ou VIP)' : 'New Organization (or VIP)'}</h2>
              <button onClick={() => { setCreateOpen(false); setCreateError(''); }} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="h-4 w-4" />
              </button>
            </div>
            {createError && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-600 dark:text-red-300">
                {createError}
              </div>
            )}
            <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Nom organisation *' : 'Organization name *'}</label>
                <input
                  required
                  placeholder={isFr ? 'Ex: Acme Corp' : 'Ex: Acme Corp'}
                  value={createForm.org_name}
                  onChange={(e) => setCreateForm({ ...createForm, org_name: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Type d’organisation' : 'Organization type'}</label>
                <select
                  value={createForm.org_type}
                  onChange={(e) => setCreateForm({ ...createForm, org_type: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  <option value="enterprise">{isFr ? 'Entreprise / PME' : 'Enterprise / SMB'}</option>
                  <option value="startup">Startup / SaaS</option>
                  <option value="ecommerce">E-commerce / Retail</option>
                  <option value="fintech">Finance / Fintech</option>
                  <option value="agency">{isFr ? 'Agence / Cabinet' : 'Agency / Consultancy'}</option>
                  <option value="vip">{isFr ? 'Compte VIP / Partenaire' : 'VIP / Partner'}</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Pays' : 'Country'}</label>
                <select
                  value={createForm.country}
                  onChange={(e) => setCreateForm({ ...createForm, country: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  {countries.map((c) => (
                    <option key={c.isoCode} value={c.isoCode}>
                      {c.name} ({c.isoCode})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Devise de facturation' : 'Billing currency'}</label>
                <select
                  value={createForm.currency}
                  onChange={(e) => setCreateForm({ ...createForm, currency: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  <option value="">{isFr ? 'Auto (selon le pays)' : 'Auto (from country)'}</option>
                  {currencies.map((cur) => (
                    <option key={cur.code} value={cur.code}>
                      {cur.code} ({cur.symbol})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Téléphone' : 'Phone'}</label>
                <input
                  placeholder="+229..."
                  value={createForm.phone}
                  onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Plan attribué' : 'Assigned plan'}</label>
                <select
                  value={createForm.plan_slug}
                  onChange={(e) => setCreateForm({ ...createForm, plan_slug: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.slug}>
                      {isFr ? p.name_fr : (p.name_en || p.name_fr)} ({p.slug})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Cycle de facturation' : 'Billing cycle'}</label>
                <select
                  value={createForm.billing_cycle}
                  onChange={(e) => setCreateForm({ ...createForm, billing_cycle: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  <option value="monthly">{isFr ? 'Mensuel' : 'Monthly'}</option>
                  <option value="yearly">{isFr ? 'Annuel' : 'Yearly'}</option>
                  <option value="one_time">{isFr ? 'Paiement unique (Pass)' : 'One-Time Pass'}</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Statut initial' : 'Initial status'}</label>
                <select
                  value={createForm.status}
                  onChange={(e) => setCreateForm({ ...createForm, status: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  <option value="active">{isFr ? 'Active (immédiate)' : 'Active'}</option>
                  <option value="trial">{isFr ? 'Trial (essai gratuit)' : 'Trial'}</option>
                  <option value="onboarding">Onboarding</option>
                </select>
              </div>

              {selectedPlan && (
                <div className="sm:col-span-2 p-2.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-900 text-[11px] text-indigo-800 dark:text-indigo-200 flex flex-wrap gap-x-4 gap-y-1">
                  <span><strong>{isFr ? 'Défauts du plan' : 'Plan defaults'}:</strong></span>
                  <span>{selectedPlan.max_requests < 0 ? '∞' : selectedPlan.max_requests} req/mois</span>
                  <span>{selectedPlan.max_apps < 0 ? '∞' : selectedPlan.max_apps} apps</span>
                  <span>{selectedPlan.max_members < 0 ? '∞' : selectedPlan.max_members} {isFr ? 'membres' : 'members'}</span>
                  <span>{selectedPlan.history_days < 0 ? '∞' : `${selectedPlan.history_days}j`} {isFr ? 'historique' : 'history'}</span>
                  <span>{selectedPlan.trial_days ?? 14}j trial</span>
                  <span>IA: {selectedPlan.ai_enabled ? 'ON' : 'OFF'}</span>
                  <span>Support: {selectedPlan.support_level}</span>
                </div>
              )}

              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Prénom propriétaire *' : 'Owner first name *'}</label>
                <input
                  required
                  value={createForm.owner_first_name}
                  onChange={(e) => setCreateForm({ ...createForm, owner_first_name: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Nom propriétaire *' : 'Owner last name *'}</label>
                <input
                  required
                  value={createForm.owner_last_name}
                  onChange={(e) => setCreateForm({ ...createForm, owner_last_name: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Email propriétaire *' : 'Owner email *'}</label>
                <input
                  required
                  type="email"
                  value={createForm.owner_email}
                  onChange={(e) => setCreateForm({ ...createForm, owner_email: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Mot de passe (optionnel)' : 'Password (optional)'}</label>
                <input
                  type="password"
                  placeholder={isFr ? '8+ car. (vide = mail activation)' : '8+ chars (empty = setup email)'}
                  value={createForm.owner_password}
                  onChange={(e) => setCreateForm({ ...createForm, owner_password: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <p className="sm:col-span-2 text-[10px] text-slate-400 -mt-1">
                {isFr
                  ? 'Vide = email d’activation envoyé au propriétaire (lien valable 7 jours pour choisir son mot de passe).'
                  : 'Empty = an activation e-mail is sent to the owner (7-day link to choose their password).'}
              </p>

              <div className="sm:col-span-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isFr ? 'Surcharge des quotas du plan (laisser vide = valeurs du plan)' : 'Override plan quotas (blank = plan defaults)'}
                </p>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Max requêtes / mois (-1 = ∞)' : 'Max requests / mo (-1 = ∞)'}</label>
                <input
                  type="number"
                  placeholder={selectedPlan ? String(selectedPlan.max_requests) : ''}
                  value={createForm.custom_max_requests}
                  onChange={(e) => setCreateForm({ ...createForm, custom_max_requests: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Max requêtes / jour (-1 = ∞)' : 'Max / day (-1 = ∞)'}</label>
                <input
                  type="number"
                  placeholder={selectedPlan ? String(selectedPlan.max_requests_per_day ?? -1) : '-1'}
                  value={createForm.custom_max_requests_per_day}
                  onChange={(e) => setCreateForm({ ...createForm, custom_max_requests_per_day: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Max requêtes / semaine (-1 = ∞)' : 'Max / week (-1 = ∞)'}</label>
                <input
                  type="number"
                  placeholder={selectedPlan ? String(selectedPlan.max_requests_per_week ?? -1) : '-1'}
                  value={createForm.custom_max_requests_per_week}
                  onChange={(e) => setCreateForm({ ...createForm, custom_max_requests_per_week: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Nombre max d’applications (-1 = ∞)' : 'Max applications (-1 = ∞)'}</label>
                <input
                  type="number"
                  placeholder={selectedPlan ? String(selectedPlan.max_apps) : ''}
                  value={createForm.custom_max_apps}
                  onChange={(e) => setCreateForm({ ...createForm, custom_max_apps: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Nombre max de membres (-1 = ∞)' : 'Max team members (-1 = ∞)'}</label>
                <input
                  type="number"
                  placeholder={selectedPlan ? String(selectedPlan.max_members) : ''}
                  value={createForm.custom_max_members}
                  onChange={(e) => setCreateForm({ ...createForm, custom_max_members: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Rétention historique (jours, -1 = ∞)' : 'History retention (days, -1 = ∞)'}</label>
                <input
                  type="number"
                  placeholder={selectedPlan ? String(selectedPlan.history_days) : ''}
                  value={createForm.custom_history_days}
                  onChange={(e) => setCreateForm({ ...createForm, custom_history_days: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              {createForm.billing_cycle === 'one_time' && (
                <div>
                  <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Durée Pass One-Time (jours)' : 'One-Time duration (days)'}</label>
                  <input
                    type="number"
                    min="1"
                    max="1095"
                    placeholder={selectedPlan ? String(selectedPlan.one_time_duration_days ?? 30) : '30'}
                    value={createForm.custom_duration_days}
                    onChange={(e) => setCreateForm({ ...createForm, custom_duration_days: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                  />
                </div>
              )}
              {createForm.status === 'trial' && (
                <div>
                  <label className="text-[10px] font-bold uppercase text-slate-400">{isFr ? 'Durée d’essai (jours)' : 'Trial days'}</label>
                  <input
                    type="number"
                    min="0"
                    max="365"
                    placeholder={selectedPlan ? String(selectedPlan.trial_days ?? 14) : '14'}
                    value={createForm.custom_trial_days}
                    onChange={(e) => setCreateForm({ ...createForm, custom_trial_days: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                  />
                </div>
              )}
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold">
                  {isFr ? 'Annuler' : 'Cancel'}
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold">
                  {isFr ? 'Créer et activer' : 'Create & Activate'}
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}

      {/* Edit Modal */}
      {editingOrg && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold">{editingOrg.name}</h2>
              <button onClick={() => setEditingOrg(null)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="grid grid-cols-2 gap-3 text-xs">
              <div className="col-span-2">
                <label className="text-[10px] font-bold uppercase text-slate-400">Plan</label>
                <select
                  value={editForm.plan_slug}
                  onChange={(e) => setEditForm({ ...editForm, plan_slug: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.slug}>
                      {p.name_fr} ({p.slug})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Statut</label>
                <select
                  value={editForm.status}
                  onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  <option value="active">Active</option>
                  <option value="trial">Trial</option>
                  <option value="expired">Expired</option>
                  <option value="past_due">Past Due</option>
                  <option value="suspended">Suspended</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Cycle</label>
                <select
                  value={editForm.billing_cycle}
                  onChange={(e) => setEditForm({ ...editForm, billing_cycle: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                >
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly</option>
                  <option value="one_time">One-Time Pass</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Max requêtes (-1 = ∞)</label>
                <input
                  type="number"
                  value={editForm.max_requests}
                  onChange={(e) => setEditForm({ ...editForm, max_requests: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Max / jour (-1 = ∞)</label>
                <input
                  type="number"
                  value={editForm.max_requests_per_day}
                  onChange={(e) => setEditForm({ ...editForm, max_requests_per_day: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Max / sem (-1 = ∞)</label>
                <input
                  type="number"
                  value={editForm.max_requests_per_week}
                  onChange={(e) => setEditForm({ ...editForm, max_requests_per_week: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Max apps (-1 = ∞)</label>
                <input
                  type="number"
                  value={editForm.max_apps}
                  onChange={(e) => setEditForm({ ...editForm, max_apps: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Max membres</label>
                <input
                  type="number"
                  value={editForm.max_members}
                  onChange={(e) => setEditForm({ ...editForm, max_members: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400">Rétention (jours)</label>
                <input
                  type="number"
                  value={editForm.history_days}
                  onChange={(e) => setEditForm({ ...editForm, history_days: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent"
                />
              </div>
              <div className="col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingOrg(null)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold">
                  {isFr ? 'Annuler' : 'Cancel'}
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-indigo-600 text-white font-bold">
                  {isFr ? 'Enregistrer' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
