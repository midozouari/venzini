// UI-03 Station forecast and totals (UC-04) in the whole app: choosing, reading the chart, and the table view.
import { fireEvent, screen, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { fixtures } from '@/mocks/fixtures';
import { api, fail, json } from '@/mocks/http';
import { server } from '@/mocks/node';
import { store } from '@/mocks/store';
import { openApp, region, mockApi } from '@/test/app';

mockApi();

const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('The forecast of a station (FR-17 to FR-23, FR-83)', () => {
  it('finds a station by part of its name, and offers only the fuels it sells', async () => {
    const { user, router } = openApp('/forecast');
    await user.click(await screen.findByRole('button', { name: /^Station: Ariana Centre/ }));
    await user.type(screen.getByPlaceholderText('Search by ID, name or region'), 'nothing like it');
    expect(screen.getByText('No station matches.')).toBeInTheDocument();
    await user.clear(screen.getByPlaceholderText('Search by ID, name or region'));
    await user.type(screen.getByPlaceholderText('Search by ID, name or region'), 'borj l');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Enter}');
    expect(
      await screen.findByRole('button', { name: 'Station: Borj Louzir (ST005)' }),
    ).toBeInTheDocument();
    const sold = store.state.stations.find((s) => s.station_id === 'ST005')!.tanks.length;
    const fuels = screen.getByRole('radiogroup', { name: 'Fuel type' });
    expect(within(fuels).getAllByRole('radio')).toHaveLength(sold);
    await user.click(within(fuels).getByRole('radio', { name: 'Diesel' }));
    expect(router.state.location.search).toBe('?station=ST005&fuel=DIESEL');
  });

  it('the arrow keys read the chart day by day, and Esc stops', async () => {
    const { user } = openApp('/forecast?station=ST001&fuel=P95');
    const chart = await screen.findByRole('img', { name: /^7-day forecast, Ariana Centre/ });
    const forecast = fixtures.forecasts.find(
      (f) => f.station_id === 'ST001' && f.fuel_type_id === 'P95',
    )!;
    chart.focus();
    await user.keyboard('{ArrowLeft}');
    const tip = screen.getByRole('status');
    expect(tip).toHaveTextContent('Mon 09 Nov 2026');
    expect(tip).toHaveTextContent(`Confidence${forecast.daily.at(-1)!.confidence}%`);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('status')).toHaveTextContent(/Actual sales/);
    fireEvent.mouseLeave(chart);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows the same days as a table: sales, forecast, range and confidence', async () => {
    const { user } = openApp('/forecast?station=ST001&fuel=P95');
    await user.click(await screen.findByRole('button', { name: /^Show as table/ }));
    const table = screen.getByRole('table', { name: 'Daily forecast and recent actual sales' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(15); // the header, 7 days of sales, 7 of forecast
    expect(within(rows[1]!).getAllByRole('cell').at(-1)).toHaveTextContent('–');
    expect(within(table).getByRole('row', { name: /Tue 03 Nov 2026/ })).toHaveTextContent(/\d+%/);
    await user.click(button(/^Show as chart/));
    expect(screen.getByRole('img', { name: /^7-day forecast/ })).toBeInTheDocument();
  });

  it('an uncertain forecast says so and why (FR-23, BR-27)', async () => {
    openApp('/forecast?station=ST014&fuel=DIESEL');
    expect(
      await screen.findByText('Confidence is 66%: weather data is missing for 2 of 7 days.'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Uncertain forecast').length).toBeGreaterThan(0);
    expect(screen.getByText('80% range (uncertain)')).toBeInTheDocument();
  });

  it('a short history names the similar-stations baseline (FR-83)', async () => {
    openApp('/forecast?station=ST020&fuel=P95');
    expect(await screen.findByText('Similar-stations baseline')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Little sales history for ST020 Petrol 95: forecast based on similar stations, confidence 60%.',
      ),
    ).toBeInTheDocument();
  });

  it('all the factors open on demand', async () => {
    const { user } = openApp('/forecast?station=ST001&fuel=P95');
    const more = await screen.findByRole('button', { name: /^Show all factors/ });
    const shown = screen.getAllByRole('listitem').length;
    await user.click(more);
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(shown);
  });

  it('says that no station is active, instead of an empty chart', async () => {
    store.state.stations.forEach((s) => (s.status = 'inactive'));
    openApp('/forecast');
    expect(await screen.findByText('No active station')).toBeInTheDocument();
  });

  it('says that the forecast could not be loaded, and tries again', async () => {
    server.use(http.get(api('/forecasts'), () => fail('ERR-SYS-01')));
    const { user } = openApp('/forecast?station=ST001&fuel=P95');
    expect(await screen.findByText('The forecast could not be loaded')).toBeInTheDocument();
    server.resetHandlers();
    await user.click(button('Try again'));
    expect(await screen.findByRole('img', { name: /^7-day forecast/ })).toBeInTheDocument();
  });
});

describe('The totals (FR-85, AC-04)', () => {
  const firstDay = (caption: string) => {
    const table = screen.getByRole('table', { name: caption });
    const row = within(table).getByRole('row', { name: /Tue 03 Nov 2026/ });
    return Number(within(row).getAllByRole('cell')[0]!.textContent.replace(/\D/g, ''));
  };

  it('the total of the network is the sum of the warehouses', async () => {
    const { user } = openApp('/forecast/totals');
    await region('Petrol 95 forecast total, All stations');
    await user.click(button('Show as table'));
    const network = firstDay('Petrol 95 forecast total, All stations');
    expect(network).toBe(fixtures.totals.network.P95!.groups[0]!.days[0]!.total_l);
    await user.click(screen.getByRole('radio', { name: 'By warehouse' }));
    await region('Petrol 95 forecast total, Rives Depot');
    const sum = ['La Soukra Depot', 'Rives Depot', 'Mornag Depot']
      .map((name) => firstDay(`Petrol 95 forecast total, ${name}`))
      .reduce((a, b) => a + b, 0);
    expect(sum).toBe(network);
    expect(screen.getByText('All active stations are included.')).toBeInTheDocument();
  });

  it('another fuel has its own total, and the chart says how much of it is uncertain', async () => {
    const { user } = openApp('/forecast/totals');
    await user.click(await screen.findByRole('radio', { name: 'Diesel' }));
    const chart = await screen.findByRole('img', { name: /^7-day Diesel forecast total/ });
    chart.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByText('From uncertain forecasts').parentElement).toHaveTextContent(
      `${fixtures.totals.network.DIESEL!.groups[0]!.days[0]!.uncertain_share_pct.toFixed(1)}%`,
    );
  });

  it('names the stations that are not in the total', async () => {
    server.use(
      http.get(api('/forecasts/totals'), () =>
        json({
          ...fixtures.totals.network.P95!,
          excluded_count: 1,
          excluded: [{ station_id: 'ST021', reason: 'no forecast' }],
        }),
      ),
    );
    openApp('/forecast/totals');
    expect(await screen.findByText('1 station not included')).toBeInTheDocument();
    expect(screen.getByText('ST021: no forecast')).toBeInTheDocument();
    expect(screen.queryByText('All active stations are included.')).not.toBeInTheDocument();
  });
});
