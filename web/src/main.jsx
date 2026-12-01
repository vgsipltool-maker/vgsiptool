import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/styles.css';   // the existing stylesheet, reused unchanged so the look is identical
import { App } from './App.jsx';
import { SessionProvider } from './state/session.jsx';
import { ToastProvider } from './components/Toasts.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ToastProvider>
      <SessionProvider>
        <App />
      </SessionProvider>
    </ToastProvider>
  </StrictMode>
);
