import { createPortalHttpClient } from '../../shared/api/httpClient';

const http = createPortalHttpClient({ tokenKey: null, unauthorizedEvent: null });

export const publicApi = {
  getCountries: () => http.get('/api/v1/public/countries'),
  getPlans: (country = 'BJ', currency = '') => {
    const params = new URLSearchParams({ country });
    if (currency) params.set('currency', currency);
    return http.get(`/api/v1/public/plans?${params.toString()}`);
  },
  checkEmail: (email) =>
    http.get(`/api/v1/public/check-email?email=${encodeURIComponent(email)}`),
  getLandingCms: () => http.get('/api/v1/public/cms/landing'),
  submitContact: (payload) => http.post('/api/v1/public/contact', payload),
};
