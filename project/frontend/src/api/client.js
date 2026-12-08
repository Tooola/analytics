/**
 * Open Analytics AI — Frontend API Client
 * Connects directly to FastAPI backend (local or production).
 */

const DEFAULT_API_BASE = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

const TOKEN_KEY = 'oak_master_token';
const LEGACY_TOKEN_KEYS = ['oak_token', 'oak_auth_token'];

export function getApiBase() {
  return DEFAULT_API_BASE;
}

export function setApiBase() {
  // Disallowed for security / XSS prevention
  localStorage.removeItem('oak_api_base');
}

// ─── Dashboard session (JWT from POST /auth/login) ────────────────────────

export function getAuthToken() {
  const current = localStorage.getItem(TOKEN_KEY);
  if (current) return current;

  // One-time migration for existing Master Admin sessions saved by the
  // pre-portal dashboard client.
  const legacy = LEGACY_TOKEN_KEYS
    .map((key) => localStorage.getItem(key) || '')
    .find(Boolean) || '';
  if (legacy) {
    localStorage.setItem(TOKEN_KEY, legacy);
    LEGACY_TOKEN_KEYS.forEach((key) => localStorage.removeItem(key));
  }
  return legacy;
}

export function setAuthToken(token) {
  if (!token) {
    localStorage.removeItem(TOKEN_KEY);
    LEGACY_TOKEN_KEYS.forEach((key) => localStorage.removeItem(key));
  } else {
    localStorage.setItem(TOKEN_KEY, token);
    LEGACY_TOKEN_KEYS.forEach((key) => localStorage.removeItem(key));
  }
}

export function clearAuthToken() {
  localStorage.removeItem(TOKEN_KEY);
  LEGACY_TOKEN_KEYS.forEach((key) => localStorage.removeItem(key));
}

export function getStoredApiKey() {
  return localStorage.getItem('oak_api_key') || '';
}

export function setStoredApiKey(key) {
  if (!key) {
    localStorage.removeItem('oak_api_key');
  } else {
    localStorage.setItem('oak_api_key', key.trim());
  }
}

async function request(endpoint, options = {}) {
  const base = getApiBase();
  const url = `${base}${endpoint}`;

  const token = getAuthToken();
  const headers = {
    'Content-Type': 'application/json',
    'Accept-Language': localStorage.getItem('oak_lang') || 'fr',
    // Send the dashboard JWT when a session exists (admin routes need it).
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  try {
    const response = await fetch(url, {
      ...options,
      headers,
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      // A401 on a request that carried the tenant API key (X-API-Key) means
      // that KEY is invalid/revoked — NOT the operator session. Only a401
      // on a JWT-only route means the dashboard session died; conflating
      // the two logged operators out whenever a stored tenant key went stale.
      const sentTenantKey = Boolean(
        options.headers &&
          (options.headers['X-API-Key'] || options.headers['x-api-key']),
      );
      if (
        response.status === 401 &&
        !sentTenantKey &&
        endpoint !== '/api/v1/auth/login' &&
        getAuthToken()
      ) {
        window.dispatchEvent(new CustomEvent('oak:unauthorized'));
      }
      const errorMsg = data?.detail || data?.error || `HTTP ${response.status} ${response.statusText}`;
      const err = new Error(errorMsg);
      err.status = response.status;
      err.data = data;
      throw err;
    }

    return data;
  } catch (error) {
    if (error.status) throw error;
    // Network / connection error
    const netErr = new Error(`Impossible de contacter l'API à ${base}. Le backend est-il démarré ?`);
    netErr.isNetworkError = true;
    throw netErr;
  }
}

export const api = {
  // System Health
  getHealth: () => request('/api/v1/health'),

  // Dashboard authentication
  login: ({ email, password }) =>
    request('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  verifyDashboardOtp: ({ email, code }) =>
    request('/api/v1/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    }),
  resendDashboardOtp: (email) =>
    request('/api/v1/auth/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  forgotPassword: (email) =>
    request('/api/v1/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPassword: ({ email, code, new_password }) =>
    request('/api/v1/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ email, code, new_password }),
    }),
  me: () => request('/api/v1/auth/me'),

  // Users (Multi-Admins)
  getUsers: () => request('/api/v1/auth/users'),
  createUser: ({ username, email, password, role }) =>
    request('/api/v1/auth/users', {
      method: 'POST',
      body: JSON.stringify({ username, email, password, role }),
    }),
  updateUser: (userId, data) =>
    request(`/api/v1/auth/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteUser: (userId) =>
    request(`/api/v1/auth/users/${userId}`, {
      method: 'DELETE',
    }),

  // Public One-Time quote preview
  getOneTimeQuote: (payload) =>
    request('/api/v1/public/onetime-quote', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Quick Analyze (No registration needed)
  quickAnalyze: ({ data, analysis = ['summary', 'trend', 'anomaly'], include_ai = true, label = 'quick-test', language = 'fr' }) =>
    request('/api/v1/analyze/quick', {
      method: 'POST',
      body: JSON.stringify({
        data,
        analysis,
        include_ai,
        label,
        language,
      }),
    }),

  // Quick Period Comparison (Period A vs Period B)
  quickCompare: ({ period_a, period_b, label, include_ai = true, language = 'fr' }) =>
    request('/api/v1/analyze/quick/compare', {
      method: 'POST',
      body: JSON.stringify({
        period_a,
        period_b,
        label,
        include_ai,
        language,
      }),
    }),

  // Multi-Period Comparison (N periods: 2, 3, 4...)
  quickCompareMulti: ({ periods, label, include_ai = true, language = 'fr' }) =>
    request('/api/v1/analyze/quick/compare/multi', {
      method: 'POST',
      body: JSON.stringify({
        periods,
        label,
        include_ai,
        language,
      }),
    }),

  // Applications
  getApplications: () => request('/api/v1/applications/admin/all'),
  createApplication: ({ name, description }) =>
    request('/api/v1/applications', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    }),
  deleteApplication: (appId) =>
    request(`/api/v1/applications/admin/${appId}`, {
      method: 'DELETE',
    }),
  regenerateApiKey: (appId) =>
    request(`/api/v1/applications/admin/${appId}/regenerate-key`, {
      method: 'POST',
    }),

  // Datasets
  getDatasets: () => request('/api/v1/datasets/all'),
  createDataset: (payload) =>
    request('/api/v1/datasets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Analysis runs & History
  getAnalysisRuns: (limit = 50, skip = 0) =>
    request(`/api/v1/analysis/admin/all?limit=${limit}&skip=${skip}`),

  // Formal Analysis
  analyze: ({ application, dataset, analysis, data, include_ai = true, group_by, language = 'fr', apiKey }) =>
    request('/api/v1/analyze', {
      method: 'POST',
      headers: {
        'X-API-Key': apiKey || getStoredApiKey(),
      },
      body: JSON.stringify({
        application,
        dataset,
        analysis,
        data,
        include_ai,
        language,
        ...(group_by ? { group_by } : {}),
      }),
    }),

  // Consolidated multi-dataset analysis (one pass, cross links + synthesis)
  analyzeMulti: ({ application, datasets, analysis, payloads, join_key, include_ai = true, group_by, language = 'fr', apiKey }) =>
    request('/api/v1/analyze/multi', {
      method: 'POST',
      headers: {
        'X-API-Key': apiKey || getStoredApiKey(),
      },
      body: JSON.stringify({
        application,
        datasets,
        analysis,
        payloads,
        language,
        ...(join_key ? { join_key } : {}),
        include_ai,
        ...(group_by ? { group_by } : {}),
      }),
    }),
};
