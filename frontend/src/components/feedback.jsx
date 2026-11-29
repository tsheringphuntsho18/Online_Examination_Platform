// Toasts, modals and an awaitable confirm dialog (window.confirm is never used).
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { Button, IconButton } from './ui.jsx';

// ------------------------------------------------------------------ modal
export function Modal({ open, onClose, title, description, icon: Icon, tone = '', children, footer, wide = false }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    const onKey = (e) => e.key === 'Escape' && closeRef.current?.();
    document.addEventListener('keydown', onKey);
    // focus the first focusable control inside the dialog
    // Form dialogs focus their first field; confirmations focus the first (safe) footer action.
    setTimeout(() => (ref.current?.querySelector('input, select, textarea') || ref.current?.querySelector('.modal-footer button'))?.focus(), 0);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [open]); // only on open/close — never steal focus on re-render
  if (!open) return null;
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-header">
          {Icon && (
            <div className={`modal-icon ${tone}`}>
              <Icon aria-hidden />
            </div>
          )}
          <div className="grow">
            <h2>{title}</h2>
            {description && <p className="subtle small" style={{ marginTop: 4 }}>{description}</p>}
          </div>
          {onClose && <IconButton icon={X} label="Close" onClick={onClose} />}
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ toasts
const ToastCtx = createContext(null);
const ICONS = { success: CheckCircle2, error: XCircle, warning: AlertTriangle, info: Info };

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (tone, title, message, ms = 4500) => {
      const id = Math.random().toString(36).slice(2);
      setToasts((t) => [...t.slice(-3), { id, tone, title, message }]);
      if (ms) setTimeout(() => dismiss(id), ms);
    },
    [dismiss],
  );
  const api = useRef(null);
  api.current ??= {
    success: (t, m) => push('success', t, m),
    error: (t, m) => push('error', t, m, 7000),
    warning: (t, m) => push('warning', t, m, 7000),
    info: (t, m) => push('info', t, m),
  };
  return (
    <ToastCtx.Provider value={api.current}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => {
          const Icon = ICONS[t.tone];
          return (
            <div key={t.id} className={`toast ${t.tone}`} role={t.tone === 'error' ? 'alert' : 'status'}>
              <Icon aria-hidden />
              <div className="grow">
                <div className="toast-title">{t.title}</div>
                {t.message && <div className="toast-msg">{t.message}</div>}
              </div>
              <IconButton icon={X} label="Dismiss" onClick={() => dismiss(t.id)} style={{ width: 24, height: 24 }} />
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ------------------------------------------------------------------ confirm
const ConfirmCtx = createContext(null);

export function ConfirmProvider({ children }) {
  const [req, setReq] = useState(null);
  const confirm = useCallback(
    (opts) =>
      new Promise((resolve) => {
        setReq({ ...opts, resolve });
      }),
    [],
  );
  const close = (v) => {
    req?.resolve(v);
    setReq(null);
  };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Modal
        open={!!req}
        onClose={() => close(false)}
        title={req?.title}
        description={req?.message}
        icon={req?.tone === 'danger' ? AlertTriangle : Info}
        tone={req?.tone}
        footer={
          <>
            <Button onClick={() => close(false)}>{req?.cancelLabel || 'Cancel'}</Button>
            <Button variant={req?.tone === 'danger' ? 'danger' : 'primary'} onClick={() => close(true)}>
              {req?.confirmLabel || 'Confirm'}
            </Button>
          </>
        }
      />
    </ConfirmCtx.Provider>
  );
}
/** const ok = await confirm({ title, message, confirmLabel, tone: 'danger' }) */
export const useConfirm = () => useContext(ConfirmCtx);
