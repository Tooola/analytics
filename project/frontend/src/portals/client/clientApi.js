import { createPortalHttpClient } from '../../shared/api/httpClient';

const http = createPortalHttpClient({
  tokenKey: 'oak_client_token',
  unauthorizedEvent: 'oak:client_unauthorized',
});

export const clientApi = {
  getToken: http.getToken,
  setToken: http.setToken,
  clearToken: http.clearToken,

  register: (payload) => http.post('/api/v1/client/auth/register', payload),
  verifyOtp: (email, code) => http.post('/api/v1/client/auth/verify-otp', { email, code }),
  resendOtp: (email, language = 'fr') => http.post('/api/v1/client/auth/resend-otp', { email, language }),
  login: (email, password, language = 'fr') =>
    http.post('/api/v1/client/auth/login', { email, password, language }),
  me: () => http.get('/api/v1/client/auth/me'),
  getOverview: () => http.get('/api/v1/client/auth/overview'),
  updateProfile: (payload) => http.patch('/api/v1/client/auth/profile', payload),

  getOnboardingState: () => http.get('/api/v1/client/onboarding/state'),
  selectPlan: (plan_slug, billing_cycle = 'monthly') =>
    http.post('/api/v1/client/onboarding/select-plan', { plan_slug, billing_cycle }),
  completePayment: (payload) =>
    http.post('/api/v1/client/onboarding/complete-payment', payload),
};
