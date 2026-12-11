import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  const OriginalResizeObserver = window.ResizeObserver;
  if (typeof OriginalResizeObserver === 'function') {
    window.ResizeObserver = class SafeResizeObserver extends OriginalResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        let rafId = 0;
        let active = true;
        super((entries, observer) => {
          if (!active) return;
          if (rafId) window.cancelAnimationFrame(rafId);
          rafId = window.requestAnimationFrame(() => {
            rafId = 0;
            if (active) callback(entries, observer);
          });
        });
        const origDisconnect = this.disconnect.bind(this);
        this.disconnect = () => {
          active = false;
          if (rafId) {
            window.cancelAnimationFrame(rafId);
            rafId = 0;
          }
          origDisconnect();
        };
      }
    };
  }

  window.addEventListener(
    'error',
    (event: ErrorEvent) => {
      const msg = event.message || '';
      if (
        msg.includes('ResizeObserver loop completed with undelivered notifications') ||
        msg.includes('ResizeObserver loop limit exceeded')
      ) {
        event.stopImmediatePropagation();
        event.preventDefault();
      }
    },
    true,
  );
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
