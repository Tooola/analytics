import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { clientApi } from './clientApi';

const ClientAuthContext = createContext(null);

export function ClientAuthProvider({ children }) {
  const [token, setTokenState] = useState(() => clientApi.getToken());
  const [session, setSession] = useState(null); // { member, org }
  const [loading, setLoading] = useState(() => !!clientApi.getToken());

  const refreshSession = useCallback(async () => {
    const t = clientApi.getToken();
    if (!t) {
      setSession(null);
      setLoading(false);
      return null;
    }
    setLoading(true);
    try {
      const data = await clientApi.me();
      setSession(data);
      return data;
    } catch (error) {
      if (error?.status === 401 || error?.status === 403) {
        clientApi.clearToken();
        setTokenState('');
      }
      setSession(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
    const onUnauthorized = () => {
      setTokenState('');
      setSession(null);
    };
    window.addEventListener('oak:client_unauthorized', onUnauthorized);
    return () => window.removeEventListener('oak:client_unauthorized', onUnauthorized);
  }, [refreshSession]);

  const applyAuthData = useCallback((authPayload) => {
    if (authPayload?.access_token) {
      clientApi.setToken(authPayload.access_token);
      setTokenState(authPayload.access_token);
    }
    if (authPayload?.member && authPayload?.org) {
      setSession({ member: authPayload.member, org: authPayload.org });
    }
    setLoading(false);
  }, []);

  const logout = useCallback(() => {
    clientApi.revokeCurrentSession().catch(() => {});
    clientApi.clearToken();
    setTokenState('');
    setSession(null);
  }, []);

  return (
    <ClientAuthContext.Provider
      value={{
        token,
        session,
        member: session?.member || null,
        org: session?.org || null,
        loading,
        refreshSession,
        applyAuthData,
        logout,
      }}
    >
      {children}
    </ClientAuthContext.Provider>
  );
}

export function useClientAuth() {
  const ctx = useContext(ClientAuthContext);
  if (!ctx) throw new Error('useClientAuth must be used inside ClientAuthProvider');
  return ctx;
}
