// UI-04 Resources, trips and warehouse forecast (UC-02, UC-10): what the dispatcher saves, and what the manager
// may only read.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { setForced } from '@/mocks/dev';
import { api, fail } from '@/mocks/http';
import { server } from '@/mocks/node';
import { store } from '@/mocks/store';
import { useDayStore } from '@/stores/day';
import { DEMO_DAY, dialog, openApp, region, mockApi } from '@/test/app';

const sent = mockApi();

const PAST_DAY = '2026-11-01';
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const OPEN_TRIP = 'Tanker T-06 has not returned from trip R-11. Check before marking it available.';

describe('Resources of the day (FR-07 to FR-13)', () => {
  async function openResources(login = 'karim.b') {
    const app = openApp('/resources', login);
    await region('Tankers');
    return app;
  }

  it('saves after a question that lists every change, with the open-trip warning (WARN-RES-01)', async () => {
    const { user } = await openResources();
    expect(button('Save resources')).toBeDisabled();
    expect(screen.getByText('No changes yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'T-06 available' }));
    const stock = screen.getByLabelText('Stock, Mornag Depot, Petrol 95, litres');
    await user.clear(stock);
    await user.type(stock, '25000');
    const driver = store.state.resources[DEMO_DAY]!.drivers.find((d) => d.available)!;
    await user.click(screen.getByRole('switch', { name: `${driver.full_name} available` }));
    expect(screen.getByText('3 changes not saved yet.')).toBeInTheDocument();

    await user.click(button('Save resources'));
    const box = await dialog('Save the resources for 03 Nov 2026?');
    expect(box.getAllByRole('listitem')).toHaveLength(3);
    expect(box.getByText(OPEN_TRIP)).toBeInTheDocument();
    expect(box.getByText('25,000 L').parentElement).toHaveTextContent('17,700 L → 25,000 L');
    expect(sent).toEqual([]);
    await user.click(box.getByRole('button', { name: 'Save resources' }));

    const note = (await screen.findByText('Saved as version 4.')).closest('[role=status]');
    expect(note).toHaveTextContent(OPEN_TRIP);
    expect(sent).toEqual([
      expect.objectContaining({ method: 'PUT', path: `/resources/${DEMO_DAY}` }),
    ]);
    const saved = store.state.resources[DEMO_DAY]!;
    expect(saved.tankers.find((t) => t.tanker_id === 'T-06')!.available).toBe(true);
    expect(saved.drivers.find((d) => d.driver_id === driver.driver_id)!.available).toBe(false);
    expect(await screen.findByText('No changes yet.')).toBeInTheDocument();
  });

  it('refuses a negative stock under its field, and Save stays off', async () => {
    const { user } = await openResources();
    const stock = screen.getByLabelText('Stock, Rives Depot, Diesel, litres');
    await user.clear(stock);
    await user.type(stock, '-5');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Stock: must be a whole number, 0 or more.',
    );
    expect(stock).toHaveAttribute('aria-invalid', 'true');
    expect(button('Save resources')).toBeDisabled();
  });

  it('puts a refusal of the server under the field it names, until that field changes', async () => {
    const { user } = await openResources();
    const first = store.state.resources[DEMO_DAY]!.stock[0]!;
    server.use(
      http.put(api('/resources/:day'), () =>
        fail(
          'ERR-VAL-02',
          { field: 'Stock', rule: 'is more than the tank holds' },
          { field: 'stock[0].stock_l' },
        ),
      ),
    );
    const box = screen.getAllByLabelText(/^Stock, /)[0] as HTMLInputElement;
    expect(box).toHaveValue(String(first.stock_l));
    await user.clear(box);
    await user.type(box, '999999');
    await user.click(button('Save resources'));
    await user.click(
      (await dialog(/^Save the resources/)).getByRole('button', { name: 'Save resources' }),
    );
    expect(await screen.findByText('Stock: is more than the tank holds')).toBeInTheDocument();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    await user.type(box, '{Backspace}');
    expect(box).not.toHaveAttribute('aria-invalid');
  });

  it('says in the question why the save was refused; Keep editing keeps the change', async () => {
    const { user } = await openResources();
    setForced('ERR-VAL-04', true);
    await user.click(screen.getByRole('switch', { name: 'T-01 available' }));
    await user.click(button('Save resources'));
    const box = await dialog(/^Save the resources/);
    await user.click(box.getByRole('button', { name: 'Save resources' }));
    expect(await box.findByRole('alert')).toHaveTextContent(/already decided/);
    await user.click(box.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('1 change not saved yet.')).toBeInTheDocument();
  });

  it('a decided day is locked, also for the dispatcher (BR-30)', async () => {
    useDayStore.setState({ day: PAST_DAY });
    await openResources();
    expect(
      screen.getByText(
        'The plan for 01 Nov 2026 is already decided. This data can no longer be changed.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save resources' })).not.toBeInTheDocument();
  });

  it('the manager reads the same values and can change nothing (FR-04)', async () => {
    await openResources('sara.m');
    expect(screen.getAllByText('Not available').length).toBeGreaterThan(0);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save resources' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Warehouse forecast' })).not.toBeInTheDocument();
  });

  it('says that nothing was uploaded for a day (FR-13)', async () => {
    useDayStore.setState({ day: '2026-11-02' });
    openApp('/resources', 'karim.b');
    expect(await screen.findByText('No resources uploaded for this day')).toBeInTheDocument();
  });
});

describe('Trips (UC-10, FR-79, FR-84)', () => {
  async function openTrips(login = 'karim.b') {
    useDayStore.setState({ day: PAST_DAY });
    const app = openApp('/resources/trips', login);
    await region('Trips of 01 Nov 2026');
    return app;
  }
  const trip = (name: string) => within(screen.getByText(name).closest('li')!);

  it('records the departure, refuses a return before it, then shows the gap', async () => {
    const { user } = await openTrips();
    expect(
      screen.getByText('Plan for 01 Nov 2026 decided: 3 trips to record.'),
    ).toBeInTheDocument();
    await user.click(trip('R-09 · T-03').getByRole('button', { name: 'Record departure' }));
    let box = await dialog('Record the departure of R-09');
    fireEvent.change(box.getByLabelText('Time'), { target: { value: '06:00' } });
    await user.click(box.getByRole('button', { name: 'Record departure' }));
    expect(await trip('R-09 · T-03').findByText('Departed')).toBeInTheDocument();
    // 06:00 in Tunis is 05:00 UTC.
    expect(Date.parse((sent[0]!.body as { actual_departure: string }).actual_departure)).toBe(
      Date.parse('2026-11-01T05:00:00Z'),
    );

    await user.click(trip('R-09 · T-03').getByRole('button', { name: 'Record return' }));
    box = await dialog('Record the return of R-09');
    fireEvent.change(box.getByLabelText('Time'), { target: { value: '05:30' } });
    await user.click(box.getByRole('button', { name: 'Record return' }));
    expect(await box.findByRole('alert')).toHaveTextContent(
      'Actual return: must be after the departure',
    );
    fireEvent.change(box.getByLabelText('Time'), { target: { value: '13:00' } });
    await user.click(box.getByRole('button', { name: 'Record return' }));
    expect(await trip('R-09 · T-03').findByText('Returned')).toBeInTheDocument();
    expect(trip('R-09 · T-03').getByText('Gap −40 min (−8.7%)')).toBeInTheDocument();
    expect(trip('R-09 · T-03').queryByRole('button')).not.toBeInTheDocument();
  });

  it('cancels a planned trip only with a reason', async () => {
    const { user } = await openTrips();
    await user.click(trip('R-12 · T-05').getByRole('button', { name: 'Cancel trip' }));
    const box = await dialog('Cancel trip R-12?');
    await user.click(box.getByRole('button', { name: 'Cancel trip' }));
    expect(box.getByRole('alert')).toHaveTextContent('Reason is required.');
    expect(sent).toEqual([]);
    await user.type(box.getByLabelText('Reason'), 'Tanker breakdown');
    await user.click(box.getByRole('button', { name: 'Cancel trip' }));
    expect(await trip('R-12 · T-05').findByText('Cancelled')).toBeInTheDocument();
    expect(trip('R-12 · T-05').getByText('Reason: Tanker breakdown')).toBeInTheDocument();
    expect(sent[0]!.body).toEqual({ cancel: true, reason: 'Tanker breakdown' });
    expect(screen.getByLabelText('2 to record')).toBeInTheDocument();
  });

  it('the manager sees the gaps and records nothing (FR-79)', async () => {
    await openTrips('sara.m');
    expect(screen.getByText('Gap +45 min (+9.4%)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record|Cancel trip/ })).not.toBeInTheDocument();
  });

  it('says when a day has no trip yet', async () => {
    openApp('/resources/trips', 'karim.b');
    expect(await screen.findByText('No trips for 03 Nov 2026')).toBeInTheDocument();
  });

  it('never says "no trips" when they could not be loaded', async () => {
    server.use(http.get(api('/trips'), () => fail('ERR-SYS-01')));
    openApp('/resources/trips', 'karim.b');
    expect(await screen.findByText('The trips could not be loaded')).toBeInTheDocument();
    expect(screen.queryByText(/^No trips/)).not.toBeInTheDocument();
  });
});

it('the dispatcher reads the forecast per warehouse only, never per network (FR-85, D-17)', async () => {
  openApp('/resources/warehouse-forecast', 'karim.b');
  for (const name of ['La Soukra Depot', 'Rives Depot', 'Mornag Depot'])
    expect(await region(`Petrol 95 forecast total, ${name}`)).toBeInTheDocument();
  expect(screen.queryByRole('radio', { name: 'Network' })).not.toBeInTheDocument();
});
