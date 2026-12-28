// What the real product does before its first screen (P8-T2). The demo build never calls it.
import { onOtherTabSession } from '@/api/session-mark';

const MOCK_WORKER = '/mockServiceWorker.js';

/** Removes the service worker an older demo left in this browser. True when one was removed. */
export async function removeMockWorker(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  try {
    const all = await navigator.serviceWorker.getRegistrations();
    const old = all.filter((r) =>
      [r.active, r.waiting, r.installing].some(
        (w) => w && new URL(w.scriptURL).pathname === MOCK_WORKER,
      ),
    );
    const removed = await Promise.all(old.map((r) => r.unregister()));
    return removed.some(Boolean);
  } catch {
    return false; // the browser refuses service workers here, so there is none
  }
}

/** False when the page loads again instead of starting. */
export async function startProduct(): Promise<boolean> {
  const controlled = !!navigator.serviceWorker?.controller;
  if ((await removeMockWorker()) && controlled) {
    // This page still goes through the old worker; the next load does not.
    window.location.reload();
    return false;
  }
  // The browser may bring back a whole page from memory (Back button), with the data of a session that
  // has ended since: load it again, so the session is checked first.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) window.location.reload();
  });
  // Another tab logged out or changed the account: this tab must not go on showing the old one's data.
  onOtherTabSession(() => window.location.reload());
  return true;
}
