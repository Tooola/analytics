import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const ToastContext = createContext(null);
let nextToastId = 0;

export function emitToast(message, type = 'info') {
  if (typeof window !== 'undefined' && message) {
    window.dispatchEvent(new CustomEvent('oak:toast', { detail: { message: String(message), type } }));
  }
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const dismiss = useCallback((id) => {
    setToasts((items) => items.filter((item) => item.id !== id));
    const timer = timers.current.get(id);
    if (timer) window.clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  const toast = useCallback((message, type = 'info') => {
    if (!message) return;
    const id = ++nextToastId;
    setToasts((items) => [...items.slice(-3), { id, message: String(message), type }]);
    timers.current.set(id, window.setTimeout(() => dismiss(id), 5500));
  }, [dismiss]);

  useEffect(() => {
    const onToast = (event) => toast(event.detail?.message, event.detail?.type || 'info');
    window.addEventListener('oak:toast', onToast);
    return () => {
      window.removeEventListener('oak:toast', onToast);
      timers.current.forEach((timer) => window.clearTimeout(timer));
      timers.current.clear();
    };
  }, [toast]);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed right-4 top-4 z-[140] flex w-[min(26rem,calc(100vw-2rem))] flex-col gap-2">
        {toasts.map((item) => (
          <div
            key={item.id}
            role={item.type === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-start gap-3 rounded-xl border bg-white px-4 py-3 text-xs shadow-xl dark:bg-slate-900 ${
              item.type === 'error'
                ? 'border-red-200 text-red-800 dark:border-red-900 dark:text-red-200'
                : item.type === 'success'
                  ? 'border-emerald-200 text-emerald-800 dark:border-emerald-900 dark:text-emerald-200'
                  : 'border-slate-200 text-slate-800 dark:border-slate-700 dark:text-slate-100'
            }`}
          >
            <span className="min-w-0 flex-1 leading-relaxed">{item.message}</span>
            <button type="button" onClick={() => dismiss(item.id)} aria-label="Dismiss notification" className="font-bold opacity-60 hover:opacity-100">×</button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error('useToast must be used inside ToastProvider.');
  return toast;
}
