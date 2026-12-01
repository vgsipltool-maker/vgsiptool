import { createContext, useCallback, useContext, useState } from 'react';

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

/* Same look and timing as the existing page: 3.8 s, errors 8 s. */
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const toast = useCallback((msg, kind) => {
    const id = Math.random().toString(36).slice(2);
    setItems((a) => a.concat([{ id, msg, kind }]));
    setTimeout(() => setItems((a) => a.filter((x) => x.id !== id)), kind === 'err' ? 8000 : 3800);
  }, []);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts" id="toasts" role="status">
        {items.map((t) => <div key={t.id} className={'toast' + (t.kind === 'err' ? ' err' : '')}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
