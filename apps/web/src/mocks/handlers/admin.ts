// API-04 users and API-05 stations (SDD 5.6.3, UC-09, UC-11).
import {
  CreateStationRequest,
  CreateUserRequest,
  haversineKm,
  PageQuery,
  StationQuery,
  UpdateStationRequest,
  UpdateUserRequest,
  type Station,
  type Tank,
  type User,
} from '@venzini/contracts';
import { http } from 'msw';
import { nowIso } from '../clock';
import { fixtures } from '../fixtures';
import { api, fail, json, readBody, readQuery, route } from '../http';
import { store, type UserRecord } from '../store';

const toUser = (u: UserRecord): User => ({
  id: u.id,
  full_name: u.full_name,
  login: u.login,
  role: u.role,
  status: u.status,
  created_at: u.created_at,
});

const page = <T>(items: T[], p: { page: number; page_size: number }) => ({
  items: items.slice((p.page - 1) * p.page_size, p.page * p.page_size),
  page: p.page,
  page_size: p.page_size,
  total: items.length,
});

const knownFuels = new Set(fixtures.reference.fuel_types.map((f) => f.fuel_type_id));

function unknownFuel(tanks: { fuel_type_id: string }[]) {
  const i = tanks.findIndex((t) => !knownFuels.has(t.fuel_type_id));
  return i < 0
    ? null
    : fail(
        'ERR-VAL-02',
        { field: 'Fuel type ID', rule: 'must be a known fuel type' },
        { field: `tanks[${i}].fuel_type_id` },
      );
}

/** At least one active admin always remains (SRS 12). */
const otherActiveAdmin = (id: string) =>
  store.state.users.some((u) => u.id !== id && u.role === 'admin' && u.status === 'active');

/** Coordinates are kept with 6 decimals (TBL-06). */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

const fuelOrder = fixtures.reference.fuel_types.map((f) => f.fuel_type_id);

/** The station's tanks with the listed ones added or changed; the others stay (as on the API). */
function mergeTanks(current: Tank[], listed: Tank[]): Tank[] {
  const kept = current.filter((t) => !listed.some((n) => n.fuel_type_id === t.fuel_type_id));
  return [...kept, ...listed].sort(
    (a, b) => fuelOrder.indexOf(a.fuel_type_id) - fuelOrder.indexOf(b.fuel_type_id),
  );
}

/** The closest warehouse in a straight line: the mock has no roads (the API uses the driving distance, BR-17). */
function closestWarehouse(s: { latitude: number; longitude: number }): string {
  const here = { id: '', lat: s.latitude, lon: s.longitude };
  const km = (w: (typeof fixtures.reference.warehouses)[number]) =>
    haversineKm(here, { id: w.warehouse_id, lat: w.latitude, lon: w.longitude });
  return fixtures.reference.warehouses.reduce((best, w) => (km(w) < km(best) ? w : best))
    .warehouse_id;
}

/** The station's position after an edit; a station that moved gets its new closest warehouse. */
function placeOf(station: Station, d: UpdateStationRequest) {
  const place = {
    latitude: round6(d.latitude ?? station.latitude),
    longitude: round6(d.longitude ?? station.longitude),
  };
  const moved = place.latitude !== station.latitude || place.longitude !== station.longitude;
  return moved ? { ...place, serving_warehouse_id: closestWarehouse(place) } : place;
}

export const adminHandlers = [
  http.get(
    api('/users'),
    route('API-04', ({ request }) => {
      const q = readQuery(request, PageQuery);
      if ('error' in q) return q.error;
      const users = [...store.state.users]
        .sort((a, b) => a.full_name.localeCompare(b.full_name) || a.id.localeCompare(b.id))
        .map(toUser);
      return json(page(users, q.data));
    }),
  ),

  http.post(
    api('/users'),
    route('API-04', async ({ request }) => {
      const body = await readBody(request, CreateUserRequest);
      if ('error' in body) return body.error;
      const d = body.data;
      if (store.state.users.some((u) => u.login.toLowerCase() === d.login.toLowerCase()))
        return fail('ERR-VAL-03', { item: 'login' }, { field: 'login' });
      const user: UserRecord = {
        id: crypto.randomUUID(),
        full_name: d.full_name,
        login: d.login,
        role: d.role,
        status: 'active',
        created_at: nowIso(),
        password: d.password,
        locked_until: null,
        failures: [],
      };
      store.state.users.push(user);
      return json(toUser(user), 201);
    }),
  ),

  http.patch<{ id: string }>(
    api('/users/:id'),
    // eslint-disable-next-line complexity -- MVP baseline P2-T8 (14)
    route('API-04', async ({ request, params, user: me }) => {
      const body = await readBody(request, UpdateUserRequest);
      if ('error' in body) return body.error;
      const user = store.state.users.find((u) => u.id === params.id);
      if (!user) return fail('ERR-API-01');
      const d = body.data;
      const deactivated = d.status === 'inactive' && user.status === 'active';
      const newRole = d.role !== undefined && d.role !== user.role;
      const leavesAdmins = user.role === 'admin' && user.status === 'active';
      if (
        (deactivated && user.id === me!.id) ||
        (leavesAdmins && (deactivated || newRole) && !otherActiveAdmin(user.id))
      )
        return fail('ERR-VAL-07', {}, { field: deactivated ? 'status' : 'role' });
      const revoke = deactivated || newRole || d.password !== undefined;
      Object.assign(user, {
        ...(d.full_name !== undefined ? { full_name: d.full_name } : {}),
        ...(d.role !== undefined ? { role: d.role } : {}),
        ...(d.status !== undefined ? { status: d.status } : {}),
        ...(d.password !== undefined ? { password: d.password } : {}),
      });
      // Deactivation, a new role and a new password end the user's session at once (SDD 6.1.2, API-04).
      if (revoke && store.state.sessionUserId === user.id) store.state.sessionUserId = null;
      return json(toUser(user));
    }),
  ),

  http.get(
    api('/stations'),
    route('API-05', ({ request }) => {
      const q = readQuery(request, StationQuery.extend(PageQuery.shape));
      if ('error' in q) return q.error;
      const list = store.state.stations
        .filter((s) => !q.data.status || s.status === q.data.status)
        .sort((a, b) => a.station_id.localeCompare(b.station_id));
      return json(page(list, q.data));
    }),
  ),

  http.post(
    api('/stations'),
    route('API-05', async ({ request }) => {
      const body = await readBody(request, CreateStationRequest);
      if ('error' in body) return body.error;
      const d = body.data;
      if (store.state.stations.some((s) => s.station_id === d.station_id))
        return fail('ERR-VAL-03', { item: 'station ID' }, { field: 'station_id' });
      const bad = unknownFuel(d.tanks);
      if (bad) return bad;
      const place = { latitude: round6(d.latitude), longitude: round6(d.longitude) };
      const station: Station = {
        ...d,
        ...place,
        tanks: mergeTanks([], d.tanks),
        serving_warehouse_id: closestWarehouse(place),
        status: 'active',
      };
      store.state.stations.push(station);
      return json(station, 201);
    }),
  ),

  http.patch<{ id: string }>(
    api('/stations/:id'),
    route('API-05', async ({ request, params }) => {
      const body = await readBody(request, UpdateStationRequest);
      if ('error' in body) return body.error;
      const station = store.state.stations.find((s) => s.station_id === params.id);
      if (!station) return fail('ERR-API-01');
      const d = body.data;
      const open = d.window_open ?? station.window_open;
      const close = d.window_close ?? station.window_close;
      if (open >= close)
        return fail(
          'ERR-VAL-02',
          { field: 'Window close', rule: 'must be after the opening time' },
          { field: 'window_close' },
        );
      const bad = unknownFuel(d.tanks ?? []);
      if (bad) return bad;
      Object.assign(station, d, placeOf(station, d), {
        tanks: mergeTanks(station.tanks, d.tanks ?? []),
      });
      return json(station);
    }),
  ),
];
