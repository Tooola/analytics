/**
 * Isolated HTTP Client Factory.
 * Master Admin (`oak_master_token` / legacy `oak_token`) and Client Portal
 * (`oak_client_token`) get completely independent clients so a 401 or refactor
 * in one portal can never log out or break the other.
 */

const DEFAULT_API_BASE = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

export function getApiBase() {
  return DEFAULT_API_BASE;
}

export function createPortalHttpClient({ tokenKey, unauthorizedEvent }) {
  const getToken = () => (tokenKey ? localStorage.getItem(tokenKey) || '' : '');
  const setToken = (tok) => {
    if (!tokenKey) return;
    if (!tok) localStorage.removeItem(tokenKey);
    else localStorage.setItem(tokenKey, tok);
  };
  const clearToken = () => {
    if (tokenKey) localStorage.removeItem(tokenKey);
  };

  async function request(endpoint, options = {}) {
    const url = `${getApiBase()}${endpoint}`;
    const token = getToken();
    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    };

    const response = await fetch(url, { ...options, headers });
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      if (response.status === 401 && unauthorizedEvent && tokenKey) {
        clearToken();
        window.dispatchEvent(new CustomEvent(unauthorizedEvent));
      }
      const message =
        (data && (data.detail || data.error || data.message)) ||
        `HTTP ${response.status}`;
      const err = new Error(typeof message === 'string' ? message : JSON.stringify(message));
      err.status = response.status;
      err.data = data;
      throw err;
    }

    return data;
  }

  return {
    getToken,
    setToken,
    clearToken,
    get: (path) => request(path, { method: 'GET' }),
    post: (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) }),
    put: (path, body) => request(path, { method: 'PUT', body: JSON.stringify(body) }),
    patch: (path, body) => request(path, { method: 'PATCH', body: JSON.stringify(body) }),
    delete: (path) => request(path, { method: 'DELETE' }),
  };
}
