// P5-T4 UI-03: the forecast screen when no station has usable sales (422 ERR-DATA-01, which replaces the
// MVP's manual planning), and the label of a factor that is not available.
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { http } from 'msw';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '@/api/queryClient';
import { fixtures } from '@/mocks/fixtures';
import { api, fail, json } from '@/mocks/http';
import { server } from '@/mocks/node';
import { store } from '@/mocks/store';
import { ForecastPage } from './ForecastPage';

function renderPage() {
  const router = createMemoryRouter([{ path: '/forecast', element: <ForecastPage /> }], {
    initialEntries: ['/forecast?station=ST001&fuel=P95'],
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  // The chart measures its box; jsdom has no ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  server.listen({ onUnhandledFrame: 'bypass' });
});
afterAll(() => server.close());
afterEach(() => server.resetHandlers());
beforeEach(async () => {
  store.reset();
  const res = await fetch('http://localhost/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'venzini' },
    body: JSON.stringify({ login: 'sara.m', password: 'venzini-demo' }),
  });
  expect(res.status).toBe(200);
});

describe('Forecast screen (UI-03)', () => {
  it('no usable sales: shows ERR-DATA-01, never a manual planning message', async () => {
    server.use(http.get(api('/forecasts'), () => fail('ERR-DATA-01', { station: 'ST001' })));
    renderPage();
    expect(await screen.findByText('No forecast for this station yet')).toBeInTheDocument();
    expect(screen.getByText('Data unavailable for ST001.')).toBeInTheDocument();
    expect(screen.queryByText(/Manual planning/)).not.toBeInTheDocument();
  });

  it('labels missing weather "Missing for some days" and any other unavailable factor "Not available"', async () => {
    const base = fixtures.forecasts.find(
      (f) => f.station_id === 'ST001' && f.fuel_type_id === 'P95',
    )!;
    const factor = (name: (typeof base.factors)[number]['factor'], explanation: string) => ({
      factor: name,
      impact_pct: 0,
      available: false,
      explanation,
    });
    server.use(
      http.get(api('/forecasts'), () =>
        json({
          ...base,
          factors: [
            factor(
              'weather',
              'Weather is missing for 2 of 7 days; those days assume no weather effect.',
            ),
            factor('previous_orders', 'Previous orders are not used in this forecast yet.'),
            factor(
              'current_tank_level',
              'Current stock is unknown: this station has no tank level.',
            ),
          ],
        }),
      ),
    );
    renderPage();
    const weather = (await screen.findByText(/Weather is missing for 2 of 7 days/)).closest('li')!;
    expect(within(weather).getByText('Missing for some days')).toBeInTheDocument();
    const orders = screen
      .getByText('Previous orders are not used in this forecast yet.')
      .closest('li')!;
    expect(within(orders).getByText('Not available')).toBeInTheDocument();
    expect(within(orders).queryByText('Missing for some days')).not.toBeInTheDocument();
    const tank = screen.getByText(/this station has no tank level/).closest('li')!;
    expect(within(tank).getByText('Not available')).toBeInTheDocument();
  });
});
