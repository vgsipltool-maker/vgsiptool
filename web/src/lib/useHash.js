import { useEffect, useState } from 'react';

/* Hash routing, same addresses as the existing page (#home, #sales/orders, #rm/inwards ...), so links and bookmarks keep working. */
export function useHash() {
  const [h, setH] = useState(() => window.location.hash);
  useEffect(() => {
    const f = () => setH(window.location.hash);
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return h.replace(/^#/, '');
}
export const go = (hash) => { if (window.location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else window.location.hash = hash; };
