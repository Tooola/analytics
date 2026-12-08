import { createPortalHttpClient } from '../../shared/api/httpClient';

const http = createPortalHttpClient({
  tokenKey: 'oak_client_token',
  sessionTokenKey: 'oak_client_impersonation_token',
  unauthorizedEvent: 'oak:client_unauthorized',
});

export const clientApi = {
  getToken: http.getToken,
  setToken: http.setToken,
  clearToken: http.clearToken,
  setImpersonationToken: http.setSessionToken,

  register: (payload) => http.post('/api/v1/client/auth/register', payload),
  verifyOtp: (email, code) => http.post('/api/v1/client/auth/verify-otp', { email, code }),
  resendOtp: (email, language = 'fr', purpose = 'register_verify') =>
    http.post('/api/v1/client/auth/resend-otp', { email, language, purpose }),
  login: (email, password, language = 'fr') =>
    http.post('/api/v1/client/auth/login', { email, password, language }),
  forgotPassword: (email, language = 'fr') =>
    http.post('/api/v1/client/auth/forgot-password', { email, language }),
  resetPassword: (payload) => http.post('/api/v1/client/auth/reset-password', payload),
  setupAccount: (payload) => http.post('/api/v1/client/auth/setup-account', payload),
  acceptInvitation: (payload) => http.post('/api/v1/client/auth/accept-invitation', payload),
  me: () => http.get('/api/v1/client/auth/me'),
  getOverview: () => http.get('/api/v1/client/auth/overview'),
  updateProfile: (payload) => http.patch('/api/v1/client/auth/profile', payload),
  quickAnalyze: (payload) => http.post('/api/v1/analyze/quick', payload),
  quickCompare: (payload) => http.post('/api/v1/analyze/quick/compare', payload),
  parseStudioFile: (formData) => {
    const token = http.getToken();
    const base = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';
    return fetch(`${base}/api/v1/client/portal/studio/parse-file`, {
      method: 'POST',
      headers: {
        'Accept-Language': localStorage.getItem('oak_lang') || 'fr',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    }).then(async (res) => {
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const err = new Error(data?.detail || `HTTP ${res.status}`);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    });
  },
  analyzeStudio: (payload) => http.post('/api/v1/client/portal/studio/analyze', payload),
  getExportState: (runId) =>
    http.get(`/api/v1/client/portal/analyses/${encodeURIComponent(runId)}/export-state`),
  downloadPresentation: async (runId, format = 'pdf_slides', theme = 'indigo', filename = 'presentation', source = 'studio') => {
    const token = http.getToken();
    const base = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';
    const url = `${base}/api/v1/client/portal/analyses/${encodeURIComponent(runId)}/export?format=${encodeURIComponent(format)}&theme=${encodeURIComponent(theme)}&source=${encodeURIComponent(source)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'Accept-Language': localStorage.getItem('oak_lang') || 'fr',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      const err = new Error(data?.detail || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const blob = await res.blob();
    const ext = format === 'pptx' ? 'pptx' : 'pdf';
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = `${filename}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  },

  getOnboardingState: () => http.get('/api/v1/client/onboarding/state'),
  selectPlan: (plan_slug, billing_cycle = 'monthly', extra = {}) =>
    http.post('/api/v1/client/onboarding/select-plan', { plan_slug, billing_cycle, ...extra }),
  getPublicOneTimeQuote: (payload) => http.post('/api/v1/public/onetime-quote', payload),
  completePayment: (payload) =>
    http.post('/api/v1/client/onboarding/complete-payment', payload),
  captureOnboardingPaypal: (orderId) =>
    http.post(`/api/v1/client/onboarding/payments/paypal/capture?order_id=${encodeURIComponent(orderId)}`, {}),
  getOnboardingPaymentStatus: (providerRef) =>
    http.get(`/api/v1/client/onboarding/payments/${encodeURIComponent(providerRef)}/status`),

  getApps: () => http.get('/api/v1/client/portal/apps'),
  createApp: (payload) => http.post('/api/v1/client/portal/apps', payload),
  rotateAppKey: (appId) => http.post(`/api/v1/client/portal/apps/${encodeURIComponent(appId)}/rotate-key`, {}),
  deleteApp: (appId) => http.delete(`/api/v1/client/portal/apps/${encodeURIComponent(appId)}`),
  restoreApp: (appId) => http.post(`/api/v1/client/portal/apps/${encodeURIComponent(appId)}/restore`, {}),
  getAppIntegrationGuide: (appId, language = 'fr') =>
    http.get(`/api/v1/client/portal/apps/${encodeURIComponent(appId)}/integration-guide?language=${encodeURIComponent(language)}`),
  getHistory: (limit = 50) => http.get(`/api/v1/client/portal/history?limit=${limit}`),
  getHistoryDetail: (runId) => http.get(`/api/v1/client/portal/history/${encodeURIComponent(runId)}`),
  getTeam: () => http.get('/api/v1/client/portal/team'),
  sendMemberIntegrationGuide: (memberId, language = 'fr') =>
    http.post(`/api/v1/client/portal/team/${encodeURIComponent(memberId)}/send-integration-guide`, { language }),
  sendInvitationIntegrationGuide: (invitationId, language = 'fr') =>
    http.post(`/api/v1/client/portal/team/invitations/${encodeURIComponent(invitationId)}/send-integration-guide`, { language }),
  getSessions: () => http.get('/api/v1/client/portal/sessions'),
  getAuditLogs: (limit = 100) => http.get(`/api/v1/client/portal/audit-logs?limit=${limit}`),
  revokeCurrentSession: () => http.delete('/api/v1/client/portal/sessions/current'),
  revokeSession: (sessionId) => http.delete(`/api/v1/client/portal/sessions/${encodeURIComponent(sessionId)}`),
  revokeOtherSessions: () => http.delete('/api/v1/client/portal/sessions/others'),
  scheduleAccountDeletion: (payload) => http.post('/api/v1/client/portal/account/deletion', payload),
  cancelAccountDeletion: (payload) => http.post('/api/v1/client/portal/account/deletion/cancel', payload),
  inviteMember: (payload) => http.post('/api/v1/client/portal/team/invite', payload),
  updateMember: (memberId, payload) =>
    http.patch(`/api/v1/client/portal/team/${encodeURIComponent(memberId)}`, payload),
  deleteMember: (memberId) => http.delete(`/api/v1/client/portal/team/${encodeURIComponent(memberId)}`),
  cancelInvitation: (invitationId) =>
    http.delete(`/api/v1/client/portal/team/invitations/${encodeURIComponent(invitationId)}`),
  getRoleMatrix: () => http.get('/api/v1/client/portal/roles'),
  updateRoleMatrix: (matrix) => http.put('/api/v1/client/portal/roles', { matrix }),
  getSubscription: () => http.get('/api/v1/client/portal/subscription'),
  getOneTimeQuote: (payload) => http.post('/api/v1/client/portal/subscription/onetime-quote', payload),
  changeSubscription: (payload) => http.post('/api/v1/client/portal/subscription/change', payload),
  cancelScheduledSubscriptionChange: () => http.delete('/api/v1/client/portal/subscription/scheduled-change'),
  getAddons: () => http.get('/api/v1/client/portal/addons'),
  purchaseAddon: (payload) => http.post('/api/v1/client/portal/addons/purchase', payload),
  capturePaypal: (orderId) =>
    http.post(`/api/v1/client/portal/payments/paypal/capture?order_id=${encodeURIComponent(orderId)}`, {}),
  getPaymentStatus: (providerRef) =>
    http.get(`/api/v1/client/portal/payments/${encodeURIComponent(providerRef)}/status`),
  getNotifications: () => http.get('/api/v1/client/notifications'),
  markNotificationRead: (id) => http.post(`/api/v1/client/notifications/${encodeURIComponent(id)}/read`, {}),
  markAllNotificationsRead: () => http.post('/api/v1/client/notifications/read-all', {}),
  getPushPublicKey: () => http.get('/api/v1/client/notifications/push/public-key'),
  subscribePush: (subscription) => http.post('/api/v1/client/notifications/push/subscription', subscription),
  unsubscribePush: (endpoint) => http.delete(`/api/v1/client/notifications/push/subscription?endpoint=${encodeURIComponent(endpoint)}`),
};
