import './app/page-policy';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setApiRecovery } from './api/client';
import { App } from './app/App';
import { startProduct } from './app/start-product';
import './index.css';

/** False when the page is about to load again: nothing is shown then. */
async function prepare(): Promise<boolean> {
  // Written out here, so the real build drops the import with all the mock code (P8-T2).
  if (import.meta.env.VITE_USE_MOCKS === 'true') {
    const { startMocks, reconnectMocks } = await import('./mocks/browser');
    await startMocks();
    // If the browser restarted the mock worker, reconnect it and retry the request once.
    setApiRecovery(reconnectMocks);
    return true;
  }
  return startProduct();
}

void prepare().then((ready) => {
  if (!ready) return;
  const root = document.getElementById('root');
  if (!root) throw new Error('Root element #root not found');
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
