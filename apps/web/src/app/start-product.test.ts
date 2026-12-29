import { afterEach, expect, it, vi } from 'vitest';
import { removeMockWorker } from './start-product';

const worker = (path: string) => ({
  active: { scriptURL: `http://localhost:5173${path}` },
  waiting: null,
  installing: null,
  unregister: vi.fn(async () => true),
});
const browserWith = (getRegistrations: () => Promise<unknown>) =>
  vi.stubGlobal('navigator', { serviceWorker: { getRegistrations } });

afterEach(() => vi.unstubAllGlobals());

it("removes the demo's service worker, and only that one", async () => {
  const [mock, other] = [worker('/mockServiceWorker.js'), worker('/other.js')];
  browserWith(async () => [mock, other]);
  expect(await removeMockWorker()).toBe(true);
  expect(mock.unregister).toHaveBeenCalledOnce();
  expect(other.unregister).not.toHaveBeenCalled();
});

it('starts all the same when there is none, or the browser refuses', async () => {
  browserWith(async () => []);
  expect(await removeMockWorker()).toBe(false);
  browserWith(async () => Promise.reject(new Error('refused')));
  expect(await removeMockWorker()).toBe(false);
  vi.stubGlobal('navigator', {});
  expect(await removeMockWorker()).toBe(false);
});
