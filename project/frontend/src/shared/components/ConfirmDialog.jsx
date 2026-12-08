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
                {dialog.receipt && (
                  <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 p-3.5 space-y-2.5 text-xs">
                    {dialog.receipt.badge && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 text-[10px] font-extrabold uppercase tracking-wider">
                          {dialog.receipt.badge}
                        </span>
                        {dialog.receipt.discountNote && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold">
                            {dialog.receipt.discountNote}
                          </span>
                        )}
                      </div>
                    )}
                    {Array.isArray(dialog.receipt.rows) && dialog.receipt.rows.length > 0 && (
                      <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                        {dialog.receipt.rows.map((row, idx) => (
                          <div key={idx} className="py-1.5 flex items-center justify-between gap-3">
                            <span className="text-slate-600 dark:text-slate-300">{row.label}</span>
                            <span className="font-mono font-bold text-slate-900 dark:text-white shrink-0">
                              {row.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {dialog.receipt.paymentMethod && (
                      <div className="pt-1.5 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-500">{isFr ? 'Moyen de paiement' : 'Payment method'}</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">{dialog.receipt.paymentMethod}</span>
                      </div>
                    )}
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-baseline justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                        {dialog.receipt.totalLabel || (isFr ? 'Total à payer' : 'Total due')}
                      </span>
                      <div className="flex items-baseline gap-2">
                        {dialog.receipt.strikethroughTotal && (
                          <span className="text-xs line-through text-slate-400 font-mono">
                            {dialog.receipt.strikethroughTotal}
                          </span>
                        )}
                        <span className="text-base font-black font-mono text-indigo-600 dark:text-indigo-400">
                          {dialog.receipt.totalValue}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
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
