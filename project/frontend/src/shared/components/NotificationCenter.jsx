import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Check, CheckCheck, LoaderCircle, Radio, X } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';

function decodeApplicationKey(value) {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export default function NotificationCenter({ api, onNavigate }) {
  const { language } = useLanguage();
  const isFr = language === 'fr';
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const rootRef = useRef(null);

  const loadNotifications = useCallback(async () => {
    try {
      const result = await api.getNotifications();
      setNotifications(result.notifications || []);
      setUnreadCount(result.unread_count || 0);
    } catch {
      // The notification center is optional while the account/session is loading.
    }
  }, [api]);

  useEffect(() => {
    loadNotifications();
    const timer = window.setInterval(loadNotifications, 60_000);
    const onFocus = () => loadNotifications();
    window.addEventListener('focus', onFocus);
    let active = true;
    if ('serviceWorker' in navigator && 'PushManager' in window) {
      navigator.serviceWorker.getRegistration('/push-sw.js')
        .then((registration) => registration?.pushManager.getSubscription())
        .then((subscription) => {
          if (active) setPushEnabled(Boolean(subscription));
        })
        .catch(() => {});
    }
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [loadNotifications]);

  useEffect(() => {
    const onOutside = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const markAllRead = async () => {
    setBusy(true);
    setMessage('');
    try {
      await api.markAllNotificationsRead();
      setNotifications((items) => items.map((item) => ({ ...item, read_at: item.read_at || new Date().toISOString() })));
      setUnreadCount(0);
    } catch {
      setMessage(isFr ? 'Impossible de mettre à jour les notifications.' : 'Could not update notifications.');
    } finally {
      setBusy(false);
    }
  };

  const selectNotification = async (item) => {
    if (!item.read_at) {
      try {
        await api.markNotificationRead(item.id);
        setNotifications((items) => items.map((entry) => entry.id === item.id ? { ...entry, read_at: new Date().toISOString() } : entry));
        setUnreadCount((count) => Math.max(0, count - 1));
      } catch {
        // Still let the user follow the notification action.
      }
    }
    setOpen(false);
    if (item.action_url?.startsWith('tab:')) {
      onNavigate?.(item.action_url.slice(4));
    } else if (item.action_url?.startsWith('/') && !item.action_url.startsWith('//')) {
      window.location.assign(item.action_url);
    }
  };

  const togglePush = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setMessage(isFr ? 'Les notifications push ne sont pas prises en charge par ce navigateur.' : 'Push notifications are not supported by this browser.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const registration = await navigator.serviceWorker.register('/push-sw.js');
      if (pushEnabled) {
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
          await api.unsubscribePush(subscription.endpoint);
          await subscription.unsubscribe();
        }
        setPushEnabled(false);
        setMessage(isFr ? 'Notifications push désactivées.' : 'Push notifications disabled.');
        return;
      }
      let permission = Notification.permission;
      if (permission !== 'granted') permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setMessage(isFr ? 'Autorisez les notifications dans les paramètres du navigateur.' : 'Allow notifications in your browser settings.');
        return;
      }
      const { public_key: publicKey } = await api.getPushPublicKey();
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeApplicationKey(publicKey),
      });
      await api.subscribePush(subscription.toJSON());
      setPushEnabled(true);
      setMessage(isFr ? 'Notifications push activées sur cet appareil.' : 'Push notifications enabled on this device.');
    } catch {
      setMessage(isFr ? 'Impossible d’activer les notifications push. Vérifiez la connexion HTTPS et réessayez.' : 'Could not enable push notifications. Check your HTTPS connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        aria-label={isFr ? 'Notifications' : 'Notifications'}
        aria-expanded={open}
        onClick={() => { setOpen((value) => !value); setMessage(''); }}
        className="relative rounded-xl p-2 text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[9px] font-bold leading-4 text-white">{unreadCount > 9 ? '9+' : unreadCount}</span>}
      </button>
      {open && (
        <section className="absolute right-0 z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
          <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">{isFr ? 'Notifications' : 'Notifications'}</h2>
              <p className="text-[10px] text-slate-500">{isFr ? `${unreadCount} non lue(s)` : `${unreadCount} unread`}</p>
            </div>
            <div className="flex items-center gap-1">
              <button type="button" onClick={markAllRead} disabled={!unreadCount || busy} title={isFr ? 'Tout marquer comme lu' : 'Mark all as read'} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800">
                <CheckCheck className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => setOpen(false)} aria-label={isFr ? 'Fermer' : 'Close'} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>
          <div className="max-h-80 overflow-y-auto">
            {notifications.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500">{isFr ? 'Vous êtes à jour.' : 'You’re all caught up.'}</p>
            ) : notifications.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => selectNotification(item)}
                className={`w-full border-b border-slate-100 px-4 py-3 text-left transition-colors hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60 ${item.read_at ? 'opacity-70' : 'bg-indigo-50/50 dark:bg-indigo-950/20'}`}
              >
                <span className="flex items-start gap-2.5">
                  {!item.read_at ? <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-600" /> : <Check className="mt-1 h-3 w-3 shrink-0 text-emerald-500" />}
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-bold text-slate-800 dark:text-slate-100">{isFr ? item.title_fr : item.title_en}</span>
                    <span className="mt-1 block text-[11px] leading-relaxed text-slate-500">{isFr ? item.body_fr : item.body_en}</span>
                    <span className="mt-1.5 block text-[9px] text-slate-400">{item.created_at ? new Date(item.created_at).toLocaleString(isFr ? 'fr-FR' : 'en-US') : ''}</span>
                  </span>
                </span>
              </button>
            ))}
          </div>
          <footer className="border-t border-slate-100 p-3 dark:border-slate-800">
            <button type="button" disabled={busy} onClick={togglePush} className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
              {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Radio className="h-3.5 w-3.5 text-indigo-500" />}
              {pushEnabled
                ? (isFr ? 'Désactiver les notifications push' : 'Disable push notifications')
                : (isFr ? 'Activer les notifications push' : 'Enable push notifications')}
            </button>
            {message && <p role="status" className="mt-2 text-center text-[10px] text-slate-500">{message}</p>}
          </footer>
        </section>
      )}
    </div>
  );
}
