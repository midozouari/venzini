// UI-08 Administration: users (UC-09) and stations (UC-11). What the forms send and what a refusal shows.
import { screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, fail } from '@/mocks/http';
import { server } from '@/mocks/node';
import { store } from '@/mocks/store';
import { dialog, openApp, region, mockApi } from '@/test/app';

const sent = mockApi();

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
const rowOf = (name: string | RegExp) => screen.getByRole('row', { name });
const userId = (login: string) => store.state.users.find((u) => u.login === login)!.id;

describe('Users (FR-05, UC-09)', () => {
  async function openUsers() {
    const app = openApp('/admin/users', 'nadia.a');
    await region('Users');
    return app;
  }

  it('lists every account, marks mine, and never offers to delete one (BR-13)', async () => {
    await openUsers();
    expect(rowOf(/Nadia A\./)).toHaveTextContent('(you)');
    expect(rowOf(/Omar B\./)).toHaveTextContent('Inactive');
    expect(within(rowOf(/Omar B\./)).getByRole('button', { name: /Reactivate/ })).toBeEnabled();
    expect(screen.getAllByRole('row')).toHaveLength(1 + store.state.users.length);
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
  });

  it('a refused password stays under its field, then the user is created', async () => {
    const { user } = await openUsers();
    await user.click(button('New user'));
    const box = await dialog('New user');
    await user.type(box.getByLabelText('Full name'), 'Amira S.');
    await user.type(box.getByLabelText('Login'), 'amira.s');
    await user.selectOptions(box.getByLabelText('Role'), 'manager');
    await user.type(box.getByLabelText('Initial password'), 'short');
    await user.click(box.getByRole('button', { name: 'Create user' }));
    expect(await box.findByText('Password: must be at least 10 characters')).toBeInTheDocument();
    expect(box.getByLabelText('Initial password')).toHaveAttribute('aria-invalid', 'true');
    await user.clear(box.getByLabelText('Initial password'));
    await user.type(box.getByLabelText('Initial password'), 'new-account-password');
    await user.click(box.getByRole('button', { name: 'Create user' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Amira S. can now log in as amira.s.',
    );
    expect(sent.at(-1)).toEqual({
      method: 'POST',
      path: '/users',
      body: {
        full_name: 'Amira S.',
        login: 'amira.s',
        password: 'new-account-password',
        role: 'manager',
      },
    });
    expect(await screen.findByRole('row', { name: /Amira S\./ })).toHaveTextContent(
      'Operations manager',
    );
  });

  it('a login that exists is refused (ERR-VAL-03)', async () => {
    const { user } = await openUsers();
    await user.click(button('New user'));
    const box = await dialog('New user');
    await user.type(box.getByLabelText('Full name'), 'Karim Again');
    await user.type(box.getByLabelText('Login'), 'KARIM.B');
    await user.type(box.getByLabelText('Initial password'), 'new-account-password');
    await user.click(box.getByRole('button', { name: 'Create user' }));
    expect(await box.findByText('This login already exists.')).toBeInTheDocument();
  });

  it('Edit sends only what changed, and warns that a new role ends the session', async () => {
    const { user } = await openUsers();
    await user.click(button('Edit Leila K.'));
    const box = await dialog('Edit Leila K.');
    expect(box.getByLabelText('Login')).toBeDisabled();
    expect(box.queryByText(/Changing the role ends/)).not.toBeInTheDocument();
    await user.selectOptions(box.getByLabelText('Role'), 'manager');
    expect(
      box.getByText("Changing the role ends this user's current session."),
    ).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Changes to Leila K. saved.');
    expect(sent).toEqual([
      { method: 'PATCH', path: `/users/${userId('leila.k')}`, body: { role: 'manager' } },
    ]);
  });

  it('Edit without a change closes and sends nothing', async () => {
    const { user } = await openUsers();
    await user.click(button('Edit Leila K.'));
    await user.click((await dialog('Edit Leila K.')).getByRole('button', { name: 'Save changes' }));
    await closed();
    expect(sent).toEqual([]);
  });

  it('the admin cannot deactivate their own account (ERR-VAL-07)', async () => {
    const { user } = await openUsers();
    await user.click(button('Deactivate Nadia A.'));
    const box = await dialog('Deactivate Nadia A.?');
    await user.click(box.getByRole('button', { name: 'Deactivate' }));
    expect(await box.findByRole('alert')).toHaveTextContent(
      "You can't deactivate your own admin account.",
    );
    expect(store.state.users.find((u) => u.login === 'nadia.a')!.status).toBe('active');
  });

  it('deactivates after the question, and reactivates', async () => {
    const { user } = await openUsers();
    await user.click(button('Deactivate Karim B.'));
    expect(sent).toEqual([]);
    await user.click(
      (await dialog('Deactivate Karim B.?')).getByRole('button', { name: 'Deactivate' }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Karim B. is deactivated and can no longer log in.',
    );
    await user.click(await screen.findByRole('button', { name: 'Reactivate Karim B.' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Karim B. is active again and can log in.',
      ),
    );
    expect(sent.map((s) => s.body)).toEqual([{ status: 'inactive' }, { status: 'active' }]);
  });

  it('says why a reactivation failed, and keeps the account inactive', async () => {
    const { user } = await openUsers();
    server.use(http.patch(api('/users/:id'), () => fail('ERR-API-01')));
    await user.click(button('Reactivate Omar B.'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(rowOf(/Omar B\./)).toHaveTextContent('Inactive');
  });

  it('says that the users could not be loaded', async () => {
    server.use(http.get(api('/users'), () => fail('ERR-SYS-01')));
    openApp('/admin/users', 'nadia.a');
    expect(await screen.findByText('The users could not be loaded')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New user' })).not.toBeInTheDocument();
  });
});

describe('Stations (FR-06, UC-11)', () => {
  async function openStations(login = 'sara.m') {
    const app = openApp('/admin/stations', login);
    await region('Stations');
    return app;
  }

  it('the manager has the Stations tab only; the admin has both (D-15)', async () => {
    await openStations();
    const tabs = screen.getByRole('navigation', { name: 'Administration views' });
    expect(
      within(tabs)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['Stations']);
    expect(rowOf(/^ST012/)).toHaveTextContent('Westside TerminalTunis Centre');
    expect(rowOf(/^ST012/)).toHaveTextContent('08:00–18:00');
    expect(rowOf(/^ST012/)).toHaveTextContent('Rives Depot');
    expect(rowOf(/^ST012/)).toHaveTextContent('Petrol 95 · Diesel');
  });

  it('creates a station: the refused field is named, then the station is in the list', async () => {
    const { user } = await openStations('nadia.a');
    expect(
      within(screen.getByRole('navigation', { name: 'Administration views' })).getAllByRole('link'),
    ).toHaveLength(2);
    await user.click(button('New station'));
    const box = await dialog('New station');
    await user.type(box.getByLabelText('Station ID'), 'st021');
    expect(box.getByLabelText('Station ID')).toHaveValue('ST021');
    await user.type(box.getByLabelText('Name'), 'Lac 2 Centre');
    await user.selectOptions(box.getByLabelText('Region'), 'Tunis North');
    await user.type(box.getByLabelText('Latitude'), '36.8421');
    await user.type(box.getByLabelText('Longitude'), '10.2731');
    await user.selectOptions(box.getByLabelText('Fuel type'), 'DIESEL');
    await user.type(box.getByLabelText('Capacity (L)'), '40000');
    await user.type(box.getByLabelText('Safety stock (L)'), '45000');
    await user.type(box.getByLabelText('Current level (L)'), '22500');
    await user.click(box.getByRole('button', { name: 'Create station' }));
    expect(await box.findByText('Safety stock: must be below capacity')).toBeInTheDocument();
    expect(box.getByLabelText('Safety stock (L)')).toHaveAttribute('aria-invalid', 'true');

    await user.clear(box.getByLabelText('Safety stock (L)'));
    await user.type(box.getByLabelText('Safety stock (L)'), '8000');
    await user.click(box.getByRole('button', { name: 'Create station' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Station ST021 Lac 2 Centre created.',
    );
    expect(sent.at(-1)!.body).toEqual({
      station_id: 'ST021',
      name: 'Lac 2 Centre',
      region: 'Tunis North',
      latitude: 36.8421,
      longitude: 10.2731,
      window_open: '06:00',
      window_close: '18:00',
      tanks: [
        { fuel_type_id: 'DIESEL', capacity_l: 40000, safety_stock_l: 8000, current_level_l: 22500 },
      ],
    });
    expect(await screen.findByRole('row', { name: /^ST021/ })).toBeInTheDocument();
  });

  it('Edit sends only the changed window; one that closes before it opens is refused', async () => {
    const { user } = await openStations();
    await user.click(button('Edit ST012 Westside Terminal'));
    const box = await dialog('Edit ST012 Westside Terminal');
    expect(box.getByLabelText('Station ID')).toBeDisabled();
    const closes = box.getByLabelText('Window closes');
    await user.clear(closes);
    await user.type(closes, '05:00');
    await user.click(box.getByRole('button', { name: 'Save changes' }));
    expect(
      await box.findByText('Window close: must be after the opening time'),
    ).toBeInTheDocument();
    await user.clear(closes);
    await user.type(closes, '19:00');
    await user.click(box.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Changes to ST012 Westside Terminal saved.',
    );
    expect(sent.at(-1)).toEqual({
      method: 'PATCH',
      path: '/stations/ST012',
      body: { window_close: '19:00' },
    });
  });

  it('a tank can be added and removed, never the last one, and each fuel only once', async () => {
    const { user } = await openStations();
    await user.click(button('Edit ST012 Westside Terminal'));
    const box = await dialog(/^Edit ST012/);
    await user.click(box.getByRole('button', { name: 'Remove the Petrol 95 tank' }));
    expect(box.getByRole('button', { name: 'Remove the Diesel tank' })).toBeDisabled();
    await user.click(box.getByRole('button', { name: 'Add a tank' }));
    const added = box.getAllByLabelText('Fuel type').at(-1)!;
    expect(added).not.toHaveValue('DIESEL');
    expect(within(added).getByRole('option', { name: 'Diesel' })).toBeDisabled();
    await user.selectOptions(added, 'P95');
    await user.type(box.getAllByLabelText('Capacity (L)').at(-1)!, '18000');
    await user.type(box.getAllByLabelText('Safety stock (L)').at(-1)!, '3000');
    await user.type(box.getAllByLabelText('Current level (L)').at(-1)!, '900');
    await user.click(box.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Changes to ST012 Westside Terminal saved.');
    expect(sent.at(-1)!.body).toEqual({
      tanks: [
        expect.objectContaining({ fuel_type_id: 'DIESEL' }),
        { fuel_type_id: 'P95', capacity_l: 18000, safety_stock_l: 3000, current_level_l: 900 },
      ],
    });
  });

  it('Save without a change closes and sends nothing', async () => {
    const { user } = await openStations();
    await user.click(button('Edit ST012 Westside Terminal'));
    await user.click((await dialog(/^Edit ST012/)).getByRole('button', { name: 'Save changes' }));
    await closed();
    expect(sent).toEqual([]);
  });

  it('deactivates after the question, and reactivates', async () => {
    const { user } = await openStations();
    await user.click(button('Deactivate ST012 Westside Terminal'));
    const box = await dialog('Deactivate ST012 Westside Terminal?');
    expect(box.getByText(/Its record and past decisions are kept/)).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Deactivate' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'ST012 Westside Terminal is deactivated.',
    );
    await user.click(
      await screen.findByRole('button', { name: 'Reactivate ST012 Westside Terminal' }),
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'ST012 Westside Terminal is active again.',
      ),
    );
    expect(sent.map((s) => s.body)).toEqual([{ status: 'inactive' }, { status: 'active' }]);
  });
});
