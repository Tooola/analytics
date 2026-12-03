/**
 * Isolated HTTP Client Factory.
 * Master Admin (`oak_master_token` / legacy `oak_token`) and Client Portal
 * (`oak_client_token`) get completely independent clients so a 401 or refactor
 * in one portal can never log out or break the other.
 */
import { emitToast } from '../components/ToastProvider';

const DEFAULT_API_BASE = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

export function getApiBase() {
  return DEFAULT_API_BASE;
}

function formatApiErrorMessage(detail, statusCode, language) {
  const isEn = String(language || 'fr').toLowerCase().startsWith('en');
  let value = detail;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        value = JSON.parse(trimmed);
      } catch {
        return detail;
      }
    } else {
      return value;
    }
  }

  const errors = Array.isArray(value) ? value : null;
  if (errors?.length) {
    const first = errors.find((item) => item && typeof item === 'object') || {};
    const field = Array.isArray(first.loc) ? String(first.loc[first.loc.length - 1] || '') : '';
    const sourceMessage = String(first.msg || '').toLowerCase();
    if (field === 'password' || sourceMessage.includes('mot de passe') || sourceMessage.includes('password')) {
      return isEn
        ? 'Password does not meet the security requirements. Use at least 8 characters with lowercase, uppercase, a number, and a special character.'
        : 'Le mot de passe ne respecte pas les critères de sécurité. Utilisez au moins 8 caractères, une minuscule, une majuscule, un chiffre et un caractère spécial.';
    }
    if (field === 'email') {
      return isEn ? 'Enter a valid email address.' : 'Saisissez une adresse e-mail valide.';
    }
    if (field === 'first_name' || field === 'last_name') {
      return isEn ? 'Check the first and last name fields.' : 'Vérifiez les champs prénom et nom.';
    }
    if (field) {
      const safeField = field.replace(/_/g, ' ');
      return isEn
        ? `Check the “${safeField}” field and try again.`
        : `Vérifiez le champ « ${safeField} » puis réessayez.`;
    }
    return isEn ? 'Some form fields are invalid. Review the form and try again.' : 'Certains champs du formulaire sont invalides. Vérifiez-les puis réessayez.';
  }

  if (value && typeof value === 'object') {
    if (typeof value.message === 'string') return value.message;
    if (typeof value.detail === 'string') return value.detail;
    if (typeof value.failureReason?.failureCode === 'string') {
      const code = value.failureReason.failureCode;
      return isEn ? `The payment provider rejected the request (${code}).` : `Le prestataire de paiement a refusé la demande (${code}).`;
    }
  }
  return isEn ? `Request failed (${statusCode}).` : `La requête a échoué (${statusCode}).`;
}

export function createPortalHttpClient({ tokenKey, sessionTokenKey, unauthorizedEvent }) {
  const getToken = () => {
    const temporaryToken = sessionTokenKey ? sessionStorage.getItem(sessionTokenKey) || '' : '';
    return temporaryToken || (tokenKey ? localStorage.getItem(tokenKey) || '' : '');
  };
  const setToken = (tok) => {
    if (sessionTokenKey) sessionStorage.removeItem(sessionTokenKey);
    if (!tokenKey) return;
    if (!tok) localStorage.removeItem(tokenKey);
    else localStorage.setItem(tokenKey, tok);
  };
  const clearToken = () => {
    if (sessionTokenKey && sessionStorage.getItem(sessionTokenKey)) {
      sessionStorage.removeItem(sessionTokenKey);
      return;
    }
    if (tokenKey) localStorage.removeItem(tokenKey);
  };
  const setSessionToken = (tok) => {
    if (sessionTokenKey) {
      if (tok) sessionStorage.setItem(sessionTokenKey, tok);
      else sessionStorage.removeItem(sessionTokenKey);
    }
  };

  async function request(endpoint, options = {}) {
    const url = `${getApiBase()}${endpoint}`;
    const token = getToken();
    const headers = {
      'Content-Type': 'application/json',
      'Accept-Language': localStorage.getItem('oak_lang') || 'fr',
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
      const detail = data && (data.detail || data.error || data.message);
      const language = localStorage.getItem('oak_lang') || 'fr';
      const err = new Error(formatApiErrorMessage(detail, response.status, language));
      err.status = response.status;
      err.data = data;
      emitToast(err.message, 'error');
      if (unauthorizedEvent) {
        window.dispatchEvent(new CustomEvent(`${unauthorizedEvent}_error`, {
          detail: { message: err.message, status: response.status },
        }));
      }
      throw err;
    }

    return data;
  }

  return {
    getToken,
    setToken,
    clearToken,
    setSessionToken,
    get: (path) => request(path, { method: 'GET' }),
    post: (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) }),
    put: (path, body) => request(path, { method: 'PUT', body: JSON.stringify(body) }),
    patch: (path, body) => request(path, { method: 'PATCH', body: JSON.stringify(body) }),
    delete: (path) => request(path, { method: 'DELETE' }),
  };
}
