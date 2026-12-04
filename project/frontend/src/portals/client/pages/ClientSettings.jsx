import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  CreditCard,
  Globe,
  Lock,
  LogOut,
  Monitor,
  Palette,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import { City, Country, State } from 'country-state-city';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { useLanguage } from '../../../i18n/LanguageContext';
import { useTheme } from '../../../context/ThemeContext';
import { useClientAuth } from '../ClientAuthContext';
import { clientApi } from '../clientApi';
import { useConfirm } from '../../../shared/components/ConfirmDialog';

function countryFlag(code) {
  if (!code || code.length !== 2) return '';
  return String.fromCodePoint(
    ...[...code.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))
  );
}

const inputClass =
  'w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500';

export default function ClientSettings({ initialSubTab = 'profile', navNonce = 0, onSubTabChange, onLogout }) {
  const { language, setLanguage } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { member, org, applyAuthData } = useClientAuth();
  const confirm = useConfirm();
  const isFr = language === 'fr';
  const canEditOrg = Boolean(member?.permissions?.edit_org_settings);
  const isOrgOwner = member?.role === 'owner';
  const deletionRequestedAt = isOrgOwner ? org?.deletion_requested_at : member?.account_deletion_requested_at;
  const deletionPurgeAt = isOrgOwner ? org?.scheduled_purge_at : member?.account_purge_after;

  const [subTab, setSubTab] = useState(initialSubTab);

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab, navNonce]);

  // Profile form state (real persistence via PATCH /client/auth/profile)
  const [firstName, setFirstName] = useState(member?.first_name || '');
  const [lastName, setLastName] = useState(member?.last_name || '');
  const [country, setCountry] = useState(org?.country || 'BJ');
  const [stateRegion, setStateRegion] = useState(org?.state_region || '');
  const [city, setCity] = useState(org?.city || '');
  const [phone, setPhone] = useState(org?.phone || '');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState('');
  const [sessionsRetentionDays, setSessionsRetentionDays] = useState(180);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [deletionPassword, setDeletionPassword] = useState('');
  const [confirmationName, setConfirmationName] = useState('');
  const [deletionError, setDeletionError] = useState('');
  const [deletionNotice, setDeletionNotice] = useState('');

  useEffect(() => {
    setFirstName(member?.first_name || '');
    setLastName(member?.last_name || '');
    setCountry(org?.country || 'BJ');
    setStateRegion(org?.state_region || '');
    setCity(org?.city || '');
    setPhone(org?.phone || '');
  }, [member, org]);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionsError('');
    try {
      const result = await clientApi.getSessions();
      setSessions(result.sessions || []);
      setSessionsRetentionDays(result.history_days || 180);
    } catch (err) {
      setSessionsError(err.message || (isFr ? 'Impossible de charger les sessions.' : 'Could not load sessions.'));
    } finally {
      setSessionsLoading(false);
    }
  }, [isFr]);

  useEffect(() => {
    if (subTab === 'account') loadSessions();
  }, [subTab, loadSessions]);

  const revokeSession = async (session) => {
    const accepted = await confirm({
      title: isFr ? 'Fermer cette session ?' : 'Revoke this session?',
      message: isFr
        ? `L’appareil « ${session.user_agent || 'inconnu'} » devra se reconnecter.`
        : `The device “${session.user_agent || 'unknown'}” will need to sign in again.`,
      confirmLabel: isFr ? 'Fermer la session' : 'Revoke session',
      danger: true,
    });
    if (!accepted) return;
    setSessionBusy(true);
    setSessionsError('');
    try {
      await clientApi.revokeSession(session.id);
      await loadSessions();
    } catch (err) {
      setSessionsError(err.message || (isFr ? 'Impossible de révoquer cette session.' : 'Could not revoke this session.'));
    } finally {
      setSessionBusy(false);
    }
  };

  const revokeOtherSessions = async () => {
    const accepted = await confirm({
      title: isFr ? 'Fermer les autres sessions ?' : 'Sign out other sessions?',
      message: isFr
        ? 'Toutes les autres sessions actives de votre compte seront révoquées.'
        : 'All other active sessions for your account will be revoked.',
      confirmLabel: isFr ? 'Fermer les sessions' : 'Sign out sessions',
      danger: true,
    });
    if (!accepted) return;
    setSessionBusy(true);
    setSessionsError('');
    try {
      await clientApi.revokeOtherSessions();
      await loadSessions();
    } catch (err) {
      setSessionsError(err.message || (isFr ? 'Impossible de fermer les autres sessions.' : 'Could not revoke the other sessions.'));
    } finally {
      setSessionBusy(false);
    }
  };

  const scheduledDeletion = Boolean(deletionRequestedAt);

  const scheduleDeletion = async (event) => {
    event.preventDefault();
    setDeletionError('');
    setDeletionNotice('');
    const owner = member?.role === 'owner';
    const accepted = await confirm({
      title: owner
        ? (isFr ? 'Programmer la fermeture de l’organisation ?' : 'Schedule organization closure?')
        : (isFr ? 'Programmer la suppression du compte ?' : 'Schedule account deletion?'),
      message: owner
        ? (isFr
            ? `L’organisation « ${org?.name} » et les accès de ses membres seront fermés après le délai de récupération configuré.`
            : `“${org?.name}” and its members’ access will be closed after the configured recovery period.`)
        : (isFr
            ? 'Votre compte membre sera fermé à la fin du délai de récupération; l’organisation ne sera pas supprimée.'
            : 'Your member account will be closed after the recovery period; the organization will not be deleted.'),
      confirmLabel: isFr ? 'Programmer la fermeture' : 'Schedule closure',
      danger: true,
    });
    if (!accepted) return;
    try {
      const result = await clientApi.scheduleAccountDeletion({
        password: deletionPassword,
        confirmation_name: owner ? confirmationName : null,
        language,
      });
      applyAuthData(result);
      setDeletionPassword('');
      setConfirmationName('');
      setDeletionNotice(
        isFr
          ? `La fermeture est programmée pour le ${new Date(result.purge_after).toLocaleDateString('fr-FR')}. Vous pouvez l’annuler depuis cet écran avant cette date.`
          : `Closure is scheduled for ${new Date(result.purge_after).toLocaleDateString('en-US')}. You can cancel it here before that date.`
      );
    } catch (err) {
      setDeletionError(err.message || (isFr ? 'Impossible de programmer la suppression.' : 'Could not schedule deletion.'));
    }
  };

  const cancelDeletion = async () => {
    setDeletionError('');
    setDeletionNotice('');
    try {
      const result = await clientApi.cancelAccountDeletion({
        password: deletionPassword,
        language,
      });
      applyAuthData(result);
      setDeletionPassword('');
      setDeletionNotice(isFr ? 'La demande de suppression a été annulée.' : 'The deletion request was cancelled.');
    } catch (err) {
      setDeletionError(err.message || (isFr ? 'Impossible d’annuler la suppression.' : 'Could not cancel deletion.'));
    }
  };

  const allCountries = useMemo(() => Country.getAllCountries(), []);
  const statesForCountry = useMemo(
    () => (country ? State.getStatesOfCountry(country) : []),
    [country]
  );
  const selectedStateObj = useMemo(
    () => statesForCountry.find((s) => s.name === stateRegion || s.isoCode === stateRegion),
    [statesForCountry, stateRegion]
  );
  const citiesForState = useMemo(() => {
    if (!country) return [];
    if (selectedStateObj) {
      return City.getCitiesOfState(country, selectedStateObj.isoCode);
    }
    return City.getCitiesOfCountry(country) || [];
  }, [country, selectedStateObj]);

  const selectedCountryObj = useMemo(
    () => allCountries.find((c) => c.isoCode === country),
    [allCountries, country]
  );
  const dialCode = selectedCountryObj?.phonecode
    ? `+${String(selectedCountryObj.phonecode).replace(/^\+/, '')}`
    : '';

  const phoneValid = useMemo(() => {
    if (!phone.trim()) return true;
    const parsed = parsePhoneNumberFromString(phone.trim(), country || undefined);
    return Boolean(parsed && parsed.isValid());
  }, [phone, country]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSaveError('');
    setSaveMessage(null);
    if (!phoneValid) {
      setSaveError(
        isFr
          ? 'Le numéro de téléphone est invalide pour ce pays.'
          : 'Phone number is invalid for the selected country.'
      );
      return;
    }
    setSaving(true);
    try {
      const updated = await clientApi.updateProfile({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        ...(canEditOrg
          ? {
              country,
              state_region: stateRegion || null,
              city: city || null,
              phone: phone.trim() || null,
            }
          : {}),
      });
      applyAuthData(updated);
      setSaveMessage(
        isFr ? 'Profil et coordonnées mis à jour.' : 'Profile & details updated.'
      );
    } catch (err) {
      setSaveError(err.message || (isFr ? 'Erreur de mise à jour.' : 'Update failed.'));
    } finally {
      setSaving(false);
    }
  };

  const tabs = [
    { id: 'account', label: isFr ? 'Compte' : 'Account', icon: CreditCard },
    { id: 'profile', label: isFr ? 'Profil' : 'Profile', icon: User },
    { id: 'org', label: isFr ? 'Organisation & Forfait' : 'Organization & Plan', icon: Building2 },
    { id: 'security', label: isFr ? 'Sécurité & confidentialité' : 'Security & Privacy', icon: ShieldCheck },
    { id: 'appearance', label: isFr ? 'Apparence & Langue' : 'Appearance & Language', icon: Palette },
  ];

  const used = org?.requests_this_month ?? 0;
  const maxReq = org?.max_requests ?? 50;
  const pct = maxReq > 0 ? Math.min(100, Math.round((used / maxReq) * 100)) : 0;

  const initials = `${(member?.first_name || 'O')[0] || ''}${(member?.last_name || 'A')[0] || ''}`.toUpperCase();
  const memberSince = member?.created_at
    ? new Date(member.created_at).toLocaleDateString(isFr ? 'fr-FR' : 'en-US', {
        month: 'long',
        year: 'numeric',
      })
    : isFr
    ? 'Actif'
    : 'Active';

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header matching reference screenshot */}
      <div className="flex items-start gap-3.5">
        <div className="h-11 w-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20 shrink-0">
          <Settings className="h-5 w-5" />
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
            {isFr ? 'CENTRE DE COMMANDE' : 'COMMAND CENTER'}
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            {isFr ? 'Paramètres' : 'Settings'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isFr
              ? 'Gérez votre compte, votre organisation, votre forfait et vos préférences.'
              : 'Manage your profile, organization, subscription limits, and preferences.'}
          </p>
        </div>
      </div>

      <div className="border-t border-slate-200/80 dark:border-slate-800 pt-5">
        {/* Pill Tab Bar */}
        <div className="flex max-w-full items-center gap-1.5 overflow-x-auto p-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                type="button"
                key={tab.id}
                onClick={() => {
                  setSubTab(tab.id);
                  onSubTabChange?.(tab.id);
                }}
                aria-selected={active}
                aria-controls={`client-settings-panel-${tab.id}`}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                  active
                    ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 border border-transparent'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="whitespace-nowrap">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: PROFIL (inspired by reference image 2) */}
      {subTab === 'profile' && (
        <form
          onSubmit={handleSaveProfile}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 sm:p-7 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-6"
        >
          <div className="flex items-start gap-3">
            <div className="h-9 w-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <User className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {isFr ? 'Informations personnelles' : 'Personal Information'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isFr
                  ? 'Mettez à jour vos informations personnelles et coordonnées.'
                  : 'Update your personal details and contact coordinates.'}
              </p>
            </div>
          </div>

          {/* Identity Strip */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 flex items-center gap-4">
            <div className="h-14 w-14 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-extrabold text-lg flex items-center justify-center shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {member?.full_name}
              </p>
              <p className="text-xs text-slate-500 truncate">{member?.email}</p>
              <span className="inline-block mt-1 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 text-[10px] font-bold uppercase tracking-wide">
                {member?.role}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                {isFr ? 'Prénom *' : 'First Name *'}
              </label>
              <input
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                {isFr ? 'Nom *' : 'Last Name *'}
              </label>
              <input
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                {isFr ? 'E-mail' : 'Email'}
              </label>
              <input
                type="email"
                disabled
                value={member?.email || ''}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 cursor-not-allowed"
              />
              <p className="text-[10px] text-slate-400 mt-1">
                {isFr
                  ? "Contactez l'assistance pour modifier votre adresse e-mail vérifiée."
                  : 'Contact support to update your verified email address.'}
              </p>
            </div>

            {canEditOrg && <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                {isFr ? 'Téléphone' : 'Phone'}
              </label>
              <div className="flex rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-950 focus-within:ring-2 focus-within:ring-indigo-500/30 focus-within:border-indigo-500">
                <span className="px-3 py-2.5 bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-600 dark:text-slate-300 shrink-0">
                  {dialCode || '+'}
                </span>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="flex-1 px-3.5 py-2.5 bg-transparent text-xs font-mono focus:outline-none"
                />
              </div>
              {!phoneValid && (
                <p className="text-[10px] text-red-500 mt-1">
                  {isFr ? 'Format invalide pour ce pays.' : 'Invalid phone format for this country.'}
                </p>
              )}
            </div>}

            {canEditOrg && <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                {isFr ? 'Pays *' : 'Country *'}
              </label>
              <select
                value={country}
                onChange={(e) => {
                  const next = e.target.value;
                  setCountry(next);
                  setStateRegion('');
                  setCity('');
                }}
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              >
                {allCountries.map((c) => (
                  <option key={c.isoCode} value={c.isoCode}>
                    {countryFlag(c.isoCode)} {c.name}
                  </option>
                ))}
              </select>
            </div>}

            {canEditOrg && <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                {isFr ? 'État / Région' : 'State / Region'}
              </label>
              {statesForCountry.length > 0 ? (
                <select
                  value={stateRegion}
                  onChange={(e) => {
                    setStateRegion(e.target.value);
                    setCity('');
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                >
                  <option value="">{isFr ? '— Sélectionner —' : '— Select —'}</option>
                  {statesForCountry.map((s) => (
                    <option key={s.isoCode} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={stateRegion}
                  onChange={(e) => setStateRegion(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                />
              )}
            </div>}

            {canEditOrg && <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                {isFr ? 'Ville' : 'City'}
              </label>
              {citiesForState.length > 0 ? (
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                >
                  <option value="">{isFr ? '— Sélectionner —' : '— Select —'}</option>
                  {citiesForState.slice(0, 300).map((ct) => (
                    <option key={`${ct.name}-${ct.stateCode}`} value={ct.name}>
                      {ct.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                />
              )}
            </div>}
          </div>

          {saveError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-600 dark:text-red-400">
              {saveError}
            </div>
          )}
          {saveMessage && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" />
              <span>{saveMessage}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-bold shadow-sm shadow-indigo-600/25 flex items-center gap-2 transition-all"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? (isFr ? 'Enregistrement...' : 'Saving...') : (isFr ? 'Enregistrer les modifications' : 'Save changes')}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 2: ORGANISATION & FORFAIT (moved cleanly from the old Home view!) */}
      {subTab === 'org' && (
        <div className="space-y-5">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <Building2 className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                      {org?.name}
                    </h2>
                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold uppercase">
                      {org?.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {countryFlag(org?.country)} {org?.country} • {org?.city || org?.state_region || '—'} • {isFr ? 'Devise' : 'Currency'} :{' '}
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">{org?.currency}</span>
                  </p>
                </div>
              </div>

              <div className="px-3.5 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/70 dark:border-indigo-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-500">
                  {isFr ? 'Plan actif' : 'Active Plan'}
                </p>
                <p className="text-sm font-extrabold text-indigo-700 dark:text-indigo-300 uppercase">
                  {org?.plan_slug} ({org?.billing_cycle})
                </p>
              </div>
            </div>

            {/* Quotas & Capacities moved from old Home */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {isFr ? 'Requêtes / mois' : 'Requests / month'}
                </p>
                <p className="text-xl font-extrabold font-mono text-slate-900 dark:text-white mt-1.5">
                  {used} / {maxReq < 0 ? '∞' : maxReq}
                </p>
                <div className="mt-2 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full rounded-full bg-indigo-600" style={{ width: `${pct}%` }} />
                </div>
                <p className="text-[11px] text-slate-400 mt-1.5">
                  {isFr ? '1 analyse = 1 requête' : '1 analysis = 1 request'}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {isFr ? 'Apps autorisées' : 'Allowed Apps'}
                </p>
                <p className="text-xl font-extrabold font-mono text-slate-900 dark:text-white mt-1.5">
                  {org?.max_apps < 0 ? '∞' : org?.max_apps}
                </p>
                <p className="text-[11px] text-slate-400 mt-1.5">
                  {isFr ? 'Connecteurs API actifs' : 'Active API connectors'}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {isFr ? 'Membres max' : 'Max Members'}
                </p>
                <p className="text-xl font-extrabold font-mono text-slate-900 dark:text-white mt-1.5">
                  {org?.max_members < 0 ? '∞' : org?.max_members}
                </p>
                <p className="text-[11px] text-slate-400 mt-1.5">
                  {isFr ? 'Gestion RBAC multi-utilisateurs' : 'Multi-user RBAC'}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {isFr ? 'Rétention historique' : 'History Retention'}
                </p>
                <p className="text-xl font-extrabold font-mono text-slate-900 dark:text-white mt-1.5">
                  {org?.history_days < 0 ? '∞' : `${org?.history_days} j`}
                </p>
                <p className="text-[11px] text-slate-400 mt-1.5 uppercase">
                  {org?.billing_cycle}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SECURITE (inspired by reference image 3) */}
      {subTab === 'security' && (
        <div className="space-y-5">
          <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white p-6 shadow-md border border-indigo-900/50 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  <span>{isFr ? 'Checklist sécurité' : 'Security Checklist'}</span>
                </div>
                <p className="text-xs text-slate-300 mt-1">
                  {isFr
                    ? 'Les principaux réglages de sécurité de votre organisation sont en place.'
                    : 'Your core organization security controls are active.'}
                </p>
              </div>
              <span className="text-sm font-mono font-bold text-indigo-200">100%</span>
            </div>

            <div className="h-2 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full w-full rounded-full bg-indigo-500" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                isFr ? 'E-mail vérifié par OTP' : 'Email verified via OTP',
                isFr ? 'Mot de passe robuste actif' : 'Strong password configured',
                isFr ? 'Jetons JWT client isolés' : 'Isolated client JWT tokens',
                isFr ? 'Données isolées par organisation' : 'Tenant-isolated data scope',
              ].map((item) => (
                <div
                  key={item}
                  className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs"
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                <Lock className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {isFr ? 'Confidentialité & isolation des analyses' : 'Privacy & Analysis Isolation'}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isFr
                    ? "Vos jeux de données, exécutions et clés API sont strictement cloisonnés à votre organisation."
                    : 'Your datasets, analysis runs, and API keys are strictly scoped to your organization.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: APPARENCE & LANGUE */}
      {subTab === 'appearance' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Palette className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {isFr ? "Thème d'interface" : 'Interface Theme'}
              </h3>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[
                { key: 'light', label: isFr ? 'Clair' : 'Light' },
                { key: 'dark', label: isFr ? 'Sombre' : 'Dark' },
              ].map((opt) => {
                const active = theme === opt.key;
                return (
                  <button
                    key={opt.key}
                    onClick={() => {
                      if (!active) toggleTheme();
                    }}
                    className={`p-3.5 rounded-xl border text-xs font-bold transition-all ${
                      active
                        ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Globe className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {isFr ? 'Langue du portail' : 'Portal Language'}
              </h3>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[
                { key: 'fr', label: 'Français' },
                { key: 'en', label: 'English' },
              ].map((opt) => {
                const active = language === opt.key;
                return (
                  <button
                    key={opt.key}
                    onClick={() => setLanguage(opt.key)}
                    className={`p-3.5 rounded-xl border text-xs font-bold transition-all ${
                      active
                        ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: COMPTE (inspired by reference image 5) */}
      {subTab === 'account' && (
        <section id="client-settings-panel-account" className="min-w-0 space-y-5" aria-labelledby="client-settings-account-title">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-5">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                <span id="client-settings-account-title">{isFr ? 'Informations du compte' : 'Account Information'}</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isFr
                  ? 'Détails sur votre adhésion et votre forfait actuels.'
                  : 'Details about your current membership and active plan.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isFr ? 'Type de compte' : 'Account Type'}
                </p>
                <p className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                  {isFr ? 'Compte Organisation' : 'Organization Account'}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 uppercase">{member?.role}</p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isFr ? 'Membre depuis' : 'Member since'}
                </p>
                <p className="text-sm font-bold text-slate-900 dark:text-white mt-1 capitalize">
                  {memberSince}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isFr ? 'Forfait actuel' : 'Current Plan'}
                </p>
                <div className="flex items-center gap-2 mt-1">
                  <p className="text-sm font-bold text-slate-900 dark:text-white uppercase">
                    {org?.plan_slug}
                  </p>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold uppercase">
                    {org?.status}
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isFr ? 'Titulaire' : 'Account Holder'}
                </p>
                <p className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                  {member?.full_name}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">{member?.email}</p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isFr ? 'Appareils et connexions' : 'Devices and sessions'}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {isFr
                    ? `Sessions conservées ${sessionsRetentionDays} jours. L’adresse IP est indicative et aucune géolocalisation précise n’est collectée.`
                    : `Sessions are retained for ${sessionsRetentionDays} days. IP address is approximate; precise geolocation is not collected.`}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={loadSessions}
                  disabled={sessionsLoading || sessionBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${sessionsLoading ? 'animate-spin' : ''}`} />
                  {isFr ? 'Actualiser' : 'Refresh'}
                </button>
                <button
                  type="button"
                  onClick={revokeOtherSessions}
                  disabled={sessionBusy || sessions.filter((session) => !session.is_current && !session.revoked_at).length === 0}
                  className="px-3 py-2 rounded-lg bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 text-[11px] font-bold disabled:opacity-50"
                >
                  {isFr ? 'Fermer les autres sessions' : 'Sign out other sessions'}
                </button>
              </div>
            </div>

            {sessionsError && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-600 dark:text-red-300">
                {sessionsError}
              </div>
            )}

            {sessionsLoading ? (
              <p className="py-4 text-center text-xs text-slate-400">{isFr ? 'Chargement des sessions…' : 'Loading sessions…'}</p>
            ) : sessions.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-400">{isFr ? 'Aucune session enregistrée.' : 'No recorded sessions.'}</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {sessions.map((session) => (
                  <div key={session.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="h-9 w-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center shrink-0">
                        <Monitor className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-xs font-bold text-slate-900 dark:text-white">
                            {session.user_agent || (isFr ? 'Appareil inconnu' : 'Unknown device')}
                          </p>
                          {session.is_current && <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[9px] font-bold">{isFr ? 'Session actuelle' : 'Current session'}</span>}
                          {session.is_impersonated && <span className="px-2 py-0.5 rounded bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300 text-[9px] font-bold">{isFr ? `Assistance Master${session.impersonator_username ? ` · ${session.impersonator_username}` : ''}` : `Master support${session.impersonator_username ? ` · ${session.impersonator_username}` : ''}`}</span>}
                          {session.revoked_at && <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 text-[9px] font-bold">{isFr ? 'Fermée' : 'Revoked'}</span>}
                        </div>
                        <p className="text-[10px] text-slate-500 mt-1">
                          {isFr ? 'IP' : 'IP'}: {session.ip_address || '—'} · {isFr ? 'Dernière activité' : 'Last activity'}: {session.last_seen_at ? new Date(session.last_seen_at).toLocaleString(isFr ? 'fr-FR' : 'en-US') : '—'}
                        </p>
                      </div>
                    </div>
                    {!session.is_current && !session.revoked_at && (
                      <button
                        type="button"
                        disabled={sessionBusy}
                        onClick={() => revokeSession(session)}
                        className="px-3 py-2 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-300 text-[11px] font-bold disabled:opacity-50"
                      >
                        {isFr ? 'Révoquer' : 'Revoke'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900/70 p-6 space-y-4">
            <div>
              <h3 className="text-sm font-extrabold text-red-800 dark:text-red-200 flex items-center gap-2">
                <Trash2 className="h-4 w-4" />
                {isFr ? 'Zone de danger — suppression du compte' : 'Danger zone — account deletion'}
              </h3>
              <p className="text-xs text-red-700/80 dark:text-red-300/80 mt-1">
                {isOrgOwner
                  ? (isFr ? 'La fermeture concerne toute l’organisation et ses membres. L’accès reste récupérable pendant le délai configuré.' : 'Closing this organization affects all members. Recovery remains available during the configured grace period.')
                  : (isFr ? 'Votre accès membre sera fermé à l’échéance. L’organisation et les autres membres ne seront pas supprimés.' : 'Your member access will be closed at the deadline. The organization and other members will remain.')
                }
              </p>
            </div>

            {deletionNotice && <div role="status" className="p-3 rounded-xl bg-white/70 dark:bg-slate-900/70 text-xs text-emerald-700 dark:text-emerald-300">{deletionNotice}</div>}
            {deletionError && <div role="alert" className="p-3 rounded-xl bg-white/70 dark:bg-slate-900/70 text-xs text-red-700 dark:text-red-300">{deletionError}</div>}

            {scheduledDeletion && (
              <div className="p-4 rounded-xl bg-white/70 dark:bg-slate-900/70 border border-red-200 dark:border-red-900/50">
                <p className="text-xs font-bold text-red-800 dark:text-red-200">
                  {isFr ? 'Suppression programmée' : 'Deletion scheduled'} · {deletionPurgeAt ? new Date(deletionPurgeAt).toLocaleDateString(isFr ? 'fr-FR' : 'en-US') : '—'}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                  {isFr ? 'Saisissez votre mot de passe pour annuler avant l’échéance.' : 'Enter your password to cancel before the scheduled date.'}
                </p>
              </div>
            )}

            <form onSubmit={scheduledDeletion ? (e) => { e.preventDefault(); cancelDeletion(); } : scheduleDeletion} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {isOrgOwner && !scheduledDeletion && (
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  {isFr ? 'Confirmer le nom exact de l’organisation' : 'Confirm the exact organization name'}
                  <input required value={confirmationName} onChange={(e) => setConfirmationName(e.target.value)} placeholder={org?.name || (isFr ? 'Nom de l’organisation' : 'Organization name')} className={`${inputClass} mt-1`} />
                </label>
              )}
              <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                {isFr ? 'Mot de passe actuel' : 'Current password'}
                <input required type="password" autoComplete="current-password" value={deletionPassword} onChange={(e) => setDeletionPassword(e.target.value)} placeholder={isFr ? 'Votre mot de passe' : 'Your password'} className={`${inputClass} mt-1`} />
              </label>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={!deletionPassword}
                  className={`w-full px-4 py-2.5 rounded-xl text-xs font-bold disabled:opacity-50 ${scheduledDeletion ? 'bg-slate-800 hover:bg-slate-700 text-white' : 'bg-red-700 hover:bg-red-600 text-white'}`}
                >
                  {scheduledDeletion
                    ? (isFr ? 'Annuler la suppression' : 'Cancel deletion')
                    : isOrgOwner
                      ? (isFr ? 'Planifier la fermeture de l’organisation' : 'Schedule organization closure')
                      : (isFr ? 'Planifier la suppression de mon compte' : 'Schedule my account deletion')}
                </button>
              </div>
            </form>

            <p className="text-[10px] text-red-700/70 dark:text-red-300/70">
              {isFr
                ? 'Les paiements et documents soumis à une obligation légale de conservation seront préservés.'
                : 'Payment and accounting records subject to legal retention will be preserved.'}
            </p>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {isFr ? 'Déconnexion' : 'Sign Out'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isFr ? 'Fermer votre session organisation sur cet appareil.' : 'End your current session on this device.'}
              </p>
            </div>
            <button
              onClick={onLogout}
              className="px-4 py-2.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/70 text-xs font-bold flex items-center gap-2 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{isFr ? 'Se déconnecter de cet appareil' : 'Sign out from this device'}</span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
