import { createPortalHttpClient } from '../../shared/api/httpClient';

const http = createPortalHttpClient({ tokenKey: null, unauthorizedEvent: null });

export const publicApi = {
  getCurrencies: () => http.get('/api/v1/public/currencies'),
  getPlans: (country = '', currency = '') => {
    const params = new URLSearchParams();
    if (country) params.set('country', country);
    if (currency) params.set('currency', currency);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz) params.set('timezone', tz);
    } catch {
      /* ignore */
    }
    if (typeof navigator !== 'undefined' && navigator.language) {
      params.set('locale', navigator.language);
    }
    return http.get(`/api/v1/public/plans?${params.toString()}`);
  },
  checkEmail: (email) =>
    http.get(`/api/v1/public/check-email?email=${encodeURIComponent(email)}`),
  getLandingCms: () => http.get('/api/v1/public/cms/landing'),
  submitContact: (payload) => http.post('/api/v1/public/contact', payload),
};
