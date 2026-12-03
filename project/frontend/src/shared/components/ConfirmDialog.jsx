import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const { language } = useLanguage();
  const isFr = language === 'fr';
  const [dialog, setDialog] = useState(null);
  const [typedValue, setTypedValue] = useState('');
  const resolveRef = useRef(null);

  const confirm = useCallback((options) => new Promise((resolve) => {
    if (resolveRef.current) resolveRef.current(false);
    resolveRef.current = resolve;
    setTypedValue('');
    setDialog(typeof options === 'string' ? { message: options } : (options || {}));
  }), []);

  const close = (accepted) => {
    if (accepted && dialog?.requireText && typedValue !== dialog.requireText) return;
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setDialog(null);
    setTypedValue('');
    resolve?.(Boolean(accepted));
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') close(false);
    if (event.key === 'Enter' && !dialog?.requireText) close(true);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {dialog && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close(false);
          }}
          onKeyDown={onKeyDown}
        >
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
            aria-describedby="confirm-dialog-description"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex items-start gap-3">
              <div className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                dialog.danger
                  ? 'bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-300'
                  : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300'
              }`}>
                {dialog.danger ? <AlertTriangle className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="confirm-dialog-title" className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {dialog.title || (isFr ? 'Confirmer cette action' : 'Confirm this action')}
                </h2>
                <p id="confirm-dialog-description" className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {dialog.message || (isFr ? 'Voulez-vous continuer ?' : 'Do you want to continue?')}
                </p>
                {dialog.requireText && (
                  <label className="mt-4 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    {dialog.requireTextLabel || (isFr ? `Saisissez « ${dialog.requireText} » pour confirmer.` : `Type “${dialog.requireText}” to confirm.`)}
                    <input
                      autoFocus
                      value={typedValue}
                      onChange={(event) => setTypedValue(event.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </label>
                )}
              </div>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => close(false)}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {dialog.cancelLabel || (isFr ? 'Annuler' : 'Cancel')}
              </button>
              <button
                type="button"
                disabled={Boolean(dialog.requireText && typedValue !== dialog.requireText)}
                onClick={() => close(true)}
                className={`rounded-xl px-4 py-2.5 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-40 ${
                  dialog.danger ? 'bg-red-600 hover:bg-red-500' : 'bg-indigo-600 hover:bg-indigo-500'
                }`}
              >
                {dialog.confirmLabel || (isFr ? 'Confirmer' : 'Confirm')}
              </button>
            </div>
          </section>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm must be used inside ConfirmProvider.');
  return confirm;
}
