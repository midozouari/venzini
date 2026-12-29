// UI-02 Network overview (UC-03): the figures, the alerts, the details of a station and the map's markers.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { fixtures } from '@/mocks/fixtures';
import { api, fail, json } from '@/mocks/http';
import { server } from '@/mocks/node';
import { DEMO_DAY, dialog, openApp, region, mockApi } from '@/test/app';

mockApi();

const alerts = async () =>
  within(await screen.findByRole('list', { name: 'Stockout alerts' })).getAllByRole('button');

describe('The figures and the alerts (FR-14, FR-15)', () => {
  it('shows the key figures of the day and that there is no plan yet', async () => {
    openApp('/network');
    await alerts();
    const figures = screen.getByRole('region', { name: 'Key figures' });
    expect(figures).toHaveTextContent('High-risk stations3of 20 stations');
    expect(figures).toHaveTextContent('Tankers available5 of 6');
    expect(figures).toHaveTextContent('No plan yet');
    expect(within(figures).getByRole('link', { name: 'Plan deliveries' })).toHaveAttribute(
      'href',
      `/planner?day=${DEMO_DAY}`,
    );
  });

  it('lists the high-risk stocks, shortest time first, with their reason', async () => {
    openApp('/network');
    const rows = await alerts();
    const shortestFirst = [...fixtures.network.alerts].sort(
      (a, b) => a.hours_to_stockout - b.hours_to_stockout,
    );
    expect(rows.map((r) => /ST\d{3}/.exec(r.textContent)![0])).toEqual(
      shortestFirst.map((a) => a.station_id),
    );
    expect(rows[0]).toHaveTextContent(
      'ST014 is high risk: current Diesel stock covers 14 hours of forecast demand.',
    );
  });

  it('opens the other stations on demand, and says which data is missing (FR-46)', async () => {
    const { user } = openApp('/network');
    await alerts();
    expect(
      screen.queryByText('Data unavailable for ST017: no tank level.'),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Data unavailable · 1/ }));
    expect(screen.getByText('Data unavailable for ST017: no tank level.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Medium risk · 5/ }));
    await user.click(screen.getByRole('button', { name: /Low risk · 11/ }));
    expect(screen.getAllByText('Medium', { selector: 'button *' })).toHaveLength(5);
  });

  it('never says that every station is fine when a tank has no data', async () => {
    server.use(http.get(api('/network'), () => json({ ...fixtures.network, alerts: [] })));
    openApp('/network');
    expect(await screen.findByText('No stations at high risk')).toBeInTheDocument();
    expect(
      screen.getByText('Every tank with known data has more than 24 hours of fuel.'),
    ).toBeInTheDocument();
  });

  it('shows the stock of every warehouse and fuel in a dialog', async () => {
    const { user } = openApp('/network');
    await user.click(await screen.findByRole('button', { name: 'Show stock' }));
    const box = await dialog('Warehouse stock');
    const row = box.getByRole('row', { name: /Rives Depot/ });
    expect(row).toHaveTextContent('480,000 L');
    expect(box.getAllByRole('row')).toHaveLength(1 + fixtures.network.warehouses.length);
    await user.click(box.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('the next day has no resources yet (FR-13)', async () => {
    const { user } = openApp('/network');
    await alerts();
    await user.click(screen.getByRole('button', { name: 'Next day' }));
    expect(await screen.findByText('No resources uploaded for this day.')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toHaveTextContent('Wed 04 Nov 2026');
    await user.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(await screen.findByRole('button', { name: 'Show stock' })).toBeInTheDocument();
  });

  it('says why the network could not be loaded, and tries again', async () => {
    server.use(http.get(api('/network'), () => fail('ERR-SYS-01')));
    const { user } = openApp('/network');
    expect(await screen.findByText('The network could not be loaded')).toBeInTheDocument();
    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await alerts()).toHaveLength(3);
  });
});

describe('One station (FR-16)', () => {
  it('opens from the list with its tanks, takes the focus, and Esc goes back', async () => {
    const { user } = openApp('/network');
    await user.click((await alerts())[0]!);
    const details = await region('Harbor Road');
    expect(screen.getByRole('heading', { name: 'Harbor Road' })).toHaveFocus();
    expect(details).toHaveTextContent('Safety stock 3,500 L');
    expect(within(details).getAllByRole('img', { name: /^Tank \d+% full/ }).length).toBe(
      fixtures.network.stations.find((s) => s.station_id === 'ST014')!.tanks.length,
    );
    expect(within(details).getByRole('link', { name: 'Open forecast' })).toHaveAttribute(
      'href',
      '/forecast?station=ST014',
    );
    expect(within(details).getByRole('link', { name: 'Open in planner' })).toHaveAttribute(
      'href',
      `/planner?day=${DEMO_DAY}&station=ST014`,
    );
    await user.keyboard('{Escape}');
    expect(await alerts()).toHaveLength(3);
  });

  it('a station without data says so instead of a level', async () => {
    const { user } = openApp('/network');
    await alerts();
    await user.click(screen.getByRole('button', { name: /Data unavailable · 1/ }));
    await user.click(screen.getByRole('button', { name: /ST017/ }));
    expect(await screen.findAllByText('Tank level unknown.')).not.toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'All stations' }));
    expect(await alerts()).toHaveLength(3);
  });
});

describe('The map (FR-14, FR-47)', () => {
  it('has a marker with a word for each station and warehouse; a click opens the station', async () => {
    openApp('/network');
    const markers = await screen.findAllByTitle(/\((ST|WH-)[A-Z0-9]+\), /);
    expect(markers).toHaveLength(20 + fixtures.network.warehouses.length);
    expect(screen.getAllByTitle(/, high risk$/)).toHaveLength(3);
    fireEvent.click(screen.getByTitle(/\(ST017\), no data$/));
    expect(await screen.findAllByText('Tank level unknown.')).not.toHaveLength(0);
  });

  it('keeps the stations when the background fails, and says so (ERR-SYS-03)', async () => {
    openApp('/network');
    await screen.findByTitle(/\(ST017\)/);
    const tile = await waitFor(() => {
      const img = document.querySelector('.leaflet-tile');
      expect(img).not.toBeNull();
      return img!;
    });
    act(() => void fireEvent.error(tile));
    expect(
      await screen.findByText('Map background unavailable; routes are still shown.'),
    ).toBeInTheDocument();
    expect(screen.getByTitle(/\(ST017\)/)).toBeInTheDocument();
  });
});

it('shows the status of the plan once there is one', async () => {
  const { user, router } = openApp('/planner');
  await user.click(await screen.findByRole('button', { name: 'Generate plan' }));
  await region('Routes');
  await act(() => router.navigate('/network'));
  expect(await region('Key figures')).toHaveTextContent('Draft plan');
});
