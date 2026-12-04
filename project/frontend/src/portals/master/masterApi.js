import { createPortalHttpClient } from '../../shared/api/httpClient';

const http = createPortalHttpClient({
  tokenKey: 'oak_master_token',
  unauthorizedEvent: 'oak:unauthorized',
});

export const masterApi = {
  getOverview: () => {
    const params = new URLSearchParams();
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const locale = navigator.languages?.[0] || navigator.language || '';
    if (timezone) params.set('timezone', timezone);
    if (locale) params.set('locale', locale);
    return http.get(`/api/v1/master/overview?${params.toString()}`);
  },
  getNotifications: () => http.get('/api/v1/master/notifications'),
  markNotificationRead: (id) => http.post(`/api/v1/master/notifications/${encodeURIComponent(id)}/read`, {}),
  markAllNotificationsRead: () => http.post('/api/v1/master/notifications/read-all', {}),
  getPushPublicKey: () => http.get('/api/v1/master/notifications/push/public-key'),
  subscribePush: (subscription) => http.post('/api/v1/master/notifications/push/subscription', subscription),
  unsubscribePush: (endpoint) => http.delete(`/api/v1/master/notifications/push/subscription?endpoint=${encodeURIComponent(endpoint)}`),

  getProfile: () => http.get('/api/v1/auth/me'),
  updateProfile: (payload) => http.patch('/api/v1/auth/me', payload),

  getOrganizations: ({ search = '', plan_slug = '', org_status = '', include_archived = false } = {}) => {
    const qs = new URLSearchParams();
    if (search) qs.set('search', search);
    if (plan_slug) qs.set('plan_slug', plan_slug);
    if (org_status) qs.set('org_status', org_status);
    if (include_archived) qs.set('include_archived', 'true');
    const query = qs.toString();
    return http.get(`/api/v1/master/organizations${query ? `?${query}` : ''}`);
  },
  createOrganization: (payload) => http.post('/api/v1/master/organizations', payload),
  updateOrganization: (orgId, payload) => http.patch(`/api/v1/master/organizations/${orgId}`, payload),
  resetOrgQuota: (orgId) => http.post(`/api/v1/master/organizations/${orgId}/reset-quota`, {}),
  impersonateOrg: (orgId) => http.post(`/api/v1/master/organizations/${orgId}/impersonate`, {}),
  deleteOrganization: (orgId) => http.post(`/api/v1/master/organizations/${orgId}/delete`, {}),
  archiveOrganization: (orgId) => http.post(`/api/v1/master/organizations/${orgId}/archive`, {}),
  restoreOrganization: (orgId) => http.post(`/api/v1/master/organizations/${orgId}/restore`, {}),
  purgeOrganization: (orgId) => http.post(`/api/v1/master/organizations/${orgId}/purge`, {}),

  getPlans: () => http.get('/api/v1/master/plans'),
  createPlan: (payload) => http.post('/api/v1/master/plans', payload),
  updatePlan: (planId, payload) => http.patch(`/api/v1/master/plans/${planId}`, payload),
  archivePlan: (planId) => http.post(`/api/v1/master/plans/${planId}/archive`, {}),
  restorePlan: (planId) => http.post(`/api/v1/master/plans/${planId}/restore`, {}),
  deletePlan: (planId) => http.delete(`/api/v1/master/plans/${planId}`),

  getCurrencies: () => http.get('/api/v1/master/currencies'),
  upsertCurrency: (payload) => http.post('/api/v1/master/currencies', payload),
  refreshCurrencies: () => http.post('/api/v1/master/currencies/refresh', {}),
  useMarketCurrencyRate: (code) => http.post(`/api/v1/master/currencies/${encodeURIComponent(code)}/use-market-rate`, {}),

  getAddons: () => http.get('/api/v1/master/addons'),
  upsertAddon: (payload) => http.post('/api/v1/master/addons', payload),
  archiveAddon: (feature) => http.post(`/api/v1/master/addons/${encodeURIComponent(feature)}/archive`, {}),
  restoreAddon: (feature) => http.post(`/api/v1/master/addons/${encodeURIComponent(feature)}/restore`, {}),
  deleteAddon: (feature) => http.delete(`/api/v1/master/addons/${encodeURIComponent(feature)}`),

  getPayments: () => http.get('/api/v1/master/payments'),
  recordManualPayment: (payload) => http.post('/api/v1/master/payments/manual', payload),

  getLeads: () => http.get('/api/v1/master/leads'),
  updateLead: (leadId, payload) => http.patch(`/api/v1/master/leads/${leadId}`, payload),
  replyToLead: (leadId, payload) => http.post(`/api/v1/master/leads/${leadId}/reply`, payload),

  getEmailTemplates: (language = 'fr') => http.get(`/api/v1/master/email-templates?language=${language}`),
  updateEmailTemplate: (templateKey, language, payload) =>
    http.put(`/api/v1/master/email-templates/${encodeURIComponent(templateKey)}/${language}`, payload),
  resetEmailTemplate: (templateKey, language) =>
    http.post(`/api/v1/master/email-templates/${encodeURIComponent(templateKey)}/${language}/reset`, {}),

  getCms: () => http.get('/api/v1/master/cms'),
  updateCms: (entries) => http.put('/api/v1/master/cms', entries),

  getSettings: () => http.get('/api/v1/master/settings'),
  updateSettings: (items) => http.put('/api/v1/master/settings', items),
  sendTestEmail: (to_email, language = 'fr') =>
    http.post('/api/v1/master/settings/test-email', { to_email, language }),
};
