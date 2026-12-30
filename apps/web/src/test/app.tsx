// Opens the whole app in a test, at one address and as one demo account, on the same mock API as the demo:
// the real routes, guards and shell. What the browser has and jsdom lacks is filled in here.
import { QueryClientProvider } from '@tanstack/react-query';
import { configure, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { createQueryClient } from '@/api/queryClient';
import { setSessionMark } from '@/api/session-mark';
import { routes } from '@/app/App';
import { TooltipProvider } from '@/components/ui/tooltip';
import { dev, signInAs } from '@/mocks/dev';
import { fixtures } from '@/mocks/fixtures';
import { server } from '@/mocks/node';
import { store } from '@/mocks/store';
import { useDayStore } from '@/stores/day';

export const DEMO_DAY = fixtures.demo.default_delivery_day;

/** A request that changes something, as the page sent it. */
export interface Sent {
  method: string;
  path: string;
  body: unknown;
}

/** Starts the mock API around every test of the file; the list holds the changes the page sent. */
export function mockApi(): Sent[] {
  const sent: Sent[] = [];
  // Upper limits, not waits: a page and its map load during the first test of a file, slowly on a busy machine.
  configure({ asyncUtilTimeout: 5_000 });
  vi.setConfig({ testTimeout: 30_000 });
  beforeAll(() => {
    // jsdom has no layout: every box that measures itself is 800 pixels wide.
    globalThis.ResizeObserver = class {
      constructor(private readonly changed: ResizeObserverCallback) {}
      observe() {
        const box = { contentRect: new DOMRect(0, 0, 800, 400) } as ResizeObserverEntry;
        this.changed([box], this);
      }
      unobserve() {}
      disconnect() {}
    };
    Element.prototype.scrollIntoView ??= () => {};
    server.listen({ onUnhandledFrame: 'bypass' });
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'GET') return;
      const at = sent.push({
        method: request.method,
        path: new URL(request.url).pathname.replace('/api/v1', ''),
        body: undefined,
      });
      void request
        .clone()
        .json()
        .then(
          (body: unknown) => (sent[at - 1]!.body = body),
          () => undefined,
        );
    });
  });
  beforeEach(() => {
    sent.length = 0;
    store.reset();
    dev.forced.clear();
    setSessionMark(null);
    useDayStore.setState({ day: DEMO_DAY });
  });
  afterEach(() => server.resetHandlers());
  afterAll(() => {
    server.events.removeAllListeners();
    server.close();
  });
  return sent;
}

/** Opens the app at an address, signed in as a demo account (null: nobody). */
export function openApp(path: string, login: string | null = 'sara.m') {
  if (login) signInAs(login);
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { router, user: userEvent.setup() };
}

/** A region of the page by its name, once it is there. */
export const region = (name: string | RegExp) => screen.findByRole('region', { name });

/** A dialog by its title, once it is open. */
export const dialog = async (name: string | RegExp) =>
  within(await screen.findByRole('dialog', { name }));
