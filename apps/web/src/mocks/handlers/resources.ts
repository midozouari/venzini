// API-06, API-07 resources; API-08, API-P3 trips (SDD 5.6.3, SEQ-07, SEQ-08, SM-03).
import {
  formatMessage,
  LocalDate,
  round1,
  SaveResourcesRequest,
  TripsQuery,
  UpdateTripRequest,
  type Resources,
  type SaveResourcesResponse,
  type Trip,
} from '@venzini/contracts';
import { http } from 'msw';
import { nowIso, nowMs } from '../clock';
import { fixtures } from '../fixtures';
import { api, fail, json, readBody, readQuery, route } from '../http';
import { clone, store } from '../store';
import { displayDay } from './util';

/** A departed trip that has not returned blocks nothing but raises WARN-RES-01 (FR-07). */
function openTrip(tankerId: string, day: string): Trip | undefined {
  return store.state.trips.find(
    (t) => t.tanker_id === tankerId && t.trip_status === 'departed' && t.delivery_day !== day,
  );
}

function withOpenTrips(r: Resources): Resources {
  return {
    ...clone(r),
    tankers: r.tankers.map((t) => {
      const trip = openTrip(t.tanker_id, r.delivery_day);
      return {
        ...t,
        open_trip: trip ? { route_id: trip.route_id, delivery_day: trip.delivery_day } : null,
      };
    }),
  };
}

/** Master data used for the first save of a day without resources. */
function emptyDay(day: string): Resources {
  const base = fixtures.resources[fixtures.demo.default_delivery_day]!;
  return {
    ...clone(base),
    delivery_day: day,
    resource_version_id: '',
    version_no: 0,
    locked: false,
    tankers: base.tankers.map((t) => ({ ...t, available: false })),
    drivers: base.drivers.map((d) => ({ ...d, available: false })),
    stock: base.stock.map((s) => ({ ...s, stock_l: 0 })),
  };
}

const ONCE = 'must appear only once';

function rowError(field: string, rule: string, path: string) {
  return fail('ERR-VAL-02', { field, rule }, { field: path });
}

/** True when the key was already seen (a row given twice); remembers it otherwise. */
function repeated(seen: Set<string>, key: string): boolean {
  if (seen.has(key)) return true;
  seen.add(key);
  return false;
}

/** A stock row of no warehouse x fuel pair: name the warehouse, or else the fuel type. */
function unknownStock(day: Resources, warehouseId: string, i: number) {
  return day.stock.some((x) => x.warehouse_id === warehouseId)
    ? rowError('Fuel type ID', 'must be a fuel type', `stock[${i}].fuel_type_id`)
    : rowError('Warehouse ID', 'must be an active warehouse', `stock[${i}].warehouse_id`);
}

/**
 * The day of a route that is not a trip yet: its plan is not decided, or the route has no approved stop
 * (API-08: 409 ERR-VAL-04, as the real API). The routes of the session's plans, and of the demo day's
 * prepared optimal plan before it is generated (the API's seed holds it as the day's draft). Null if unknown.
 */
function undecidedRouteDay(routeId: string): string | null {
  for (const [day, dp] of store.state.plans)
    if (dp.current.view.routes.some((r) => r.route_id === routeId)) return day;
  const prepared = fixtures.optimal.view;
  return prepared.routes.some((r) => r.route_id === routeId) ? prepared.plan.delivery_day : null;
}

/**
 * Applies the request's rows to `next` (a copy of the day's resources), in the API's order
 * (resource-save.rules.ts): per list, per row, unknown ID then duplicate. The first error, or null.
 */
function applyRows(next: Resources, data: SaveResourcesRequest) {
  const seen = new Set<string>();
  for (const [i, t] of data.tankers.entries()) {
    const row = next.tankers.find((x) => x.tanker_id === t.tanker_id);
    if (!row) return rowError('Tanker ID', 'must be an active tanker', `tankers[${i}].tanker_id`);
    if (repeated(seen, `T|${t.tanker_id}`))
      return rowError('Tanker ID', ONCE, `tankers[${i}].tanker_id`);
    row.available = t.available;
  }
  for (const [i, d] of data.drivers.entries()) {
    const row = next.drivers.find((x) => x.driver_id === d.driver_id);
    if (!row) return rowError('Driver ID', 'must be an active driver', `drivers[${i}].driver_id`);
    if (repeated(seen, `D|${d.driver_id}`))
      return rowError('Driver ID', ONCE, `drivers[${i}].driver_id`);
    row.available = d.available;
  }
  for (const [i, s] of data.stock.entries()) {
    const row = next.stock.find(
      (x) => x.warehouse_id === s.warehouse_id && x.fuel_type_id === s.fuel_type_id,
    );
    if (!row) return unknownStock(next, s.warehouse_id, i);
    if (repeated(seen, `S|${s.warehouse_id}|${s.fuel_type_id}`))
      return rowError('Warehouse and fuel type', ONCE, `stock[${i}].warehouse_id`);
    row.stock_l = s.stock_l;
  }
  return null;
}

/** WARN-RES-01 for each available tanker still out on a trip of an earlier day (FR-07). */
function openTripWarnings(next: Resources, day: string): SaveResourcesResponse['warnings'] {
  return next.tankers
    .filter((t) => t.available)
    .flatMap((t) => {
      const trip = openTrip(t.tanker_id, day);
      if (!trip) return [];
      const ids = { tanker: t.tanker_id, trip: trip.route_id };
      return [
        {
          code: 'WARN-RES-01' as const,
          tanker_id: t.tanker_id,
          route_id: trip.route_id,
          message: formatMessage('WARN-RES-01', ids),
        },
      ];
    });
}

/** 400 ERR-VAL-02 on a trip time, naming the field. */
function timeError(field: 'actual_departure' | 'actual_return', rule: string) {
  const label = field === 'actual_departure' ? 'Actual departure' : 'Actual return';
  return fail('ERR-VAL-02', { field: label, rule }, { field });
}

/**
 * FR-79 times, in the API's order (trip.rules.ts checkTimes): a departure is needed, not in the future;
 * a return after the departure and not in the future. The first error, or null.
 */
function checkTimes(departure: string | null, ret: string | null) {
  if (!departure)
    return fail('ERR-VAL-01', { field: 'Actual departure' }, { field: 'actual_departure' });
  if (Date.parse(departure) > nowMs())
    return timeError('actual_departure', "can't be in the future");
  if (ret && Date.parse(ret) <= Date.parse(departure))
    return timeError('actual_return', 'must be after the departure');
  if (ret && Date.parse(ret) > nowMs()) return timeError('actual_return', "can't be in the future");
  return null;
}

/** Records the times: departed, or returned with the FR-84 gap (actual − estimated duration). */
function recordTimes(trip: Trip, departure: string, ret: string | null): void {
  trip.actual_departure = departure;
  trip.trip_status = 'departed';
  if (!ret) return;
  const est = (Date.parse(trip.est_return) - Date.parse(trip.est_departure)) / 60_000;
  const actual = (Date.parse(ret) - Date.parse(departure)) / 60_000;
  trip.actual_return = ret;
  trip.trip_status = 'returned';
  trip.time_gap_min = Math.round(actual - est);
  trip.time_gap_pct = round1(((actual - est) / est) * 100);
}

/** No trip for the route: 409 for a route of an undecided plan, as the API; 404 for an unknown one. */
function noTrip(routeId: string) {
  const day = undecidedRouteDay(routeId);
  return day ? fail('ERR-VAL-04', { day: displayDay(day) }) : fail('ERR-API-01');
}

export const resourceHandlers = [
  http.get<{ day: string }>(
    api('/resources/:day'),
    route('API-06', ({ params }) => {
      if (!LocalDate.safeParse(params.day).success)
        return fail(
          'ERR-VAL-02',
          { field: 'Day', rule: 'must be a date (YYYY-MM-DD)' },
          { field: 'day' },
        );
      const r = store.state.resources[params.day];
      return r ? json(withOpenTrips(r)) : fail('ERR-API-01'); // UI: "No resources uploaded for this day" (FR-13)
    }),
  ),

  http.put<{ day: string }>(
    api('/resources/:day'),
    route('API-07', async ({ request, params, user }) => {
      const day = params.day;
      if (!LocalDate.safeParse(day).success)
        return fail(
          'ERR-VAL-02',
          { field: 'Day', rule: 'must be a date (YYYY-MM-DD)' },
          { field: 'day' },
        );
      const body = await readBody(request, SaveResourcesRequest);
      if ('error' in body) return body.error;
      const current = store.state.resources[day];
      if (current?.locked) return fail('ERR-VAL-04', { day: displayDay(day) }); // BR-30
      const base = current ?? emptyDay(day);
      const next = clone(base);

      const rowFail = applyRows(next, body.data);
      if (rowFail) return rowFail;
      const changed =
        JSON.stringify([next.tankers, next.drivers, next.stock]) !==
        JSON.stringify([base.tankers, base.drivers, base.stock]);
      if (current && !changed)
        return fail('ERR-VAL-02', {
          field: 'Resources',
          rule: 'change at least one value before saving',
        });

      next.resource_version_id = store.nextResourceVersionId();
      next.version_no = base.version_no + 1;
      next.updated_by = { id: user!.id, full_name: user!.full_name };
      next.updated_at = nowIso();
      next.tankers = next.tankers.map((t) => ({ ...t, open_trip: null }));
      store.state.resources[day] = next;

      const warnings = openTripWarnings(next, day);
      const response: SaveResourcesResponse = {
        resource_version_id: next.resource_version_id,
        version_no: next.version_no,
        warnings,
      };
      return json(response);
    }),
  ),

  http.get(
    api('/trips'),
    route('API-P3', ({ request }) => {
      // Trips exist in the mock only once the day's plan is decided, and only for routes with an
      // approved stop (onDecided in plans.ts): the API's rule. Same order and paging as the API.
      const q = readQuery(request, TripsQuery);
      if ('error' in q) return q.error;
      const { day, page, page_size } = q.data;
      const all = store.state.trips
        .filter((t) => t.delivery_day === day)
        .sort(
          (a, b) => a.route_id.length - b.route_id.length || a.route_id.localeCompare(b.route_id),
        );
      const items = all.slice((page - 1) * page_size, page * page_size);
      return json({ items, page, page_size, total: all.length });
    }),
  ),

  http.patch<{ routeId: string }>(
    api('/trips/:routeId'),
    route('API-08', async ({ request, params }) => {
      // The body first, then the trip: the real API validates before it looks the trip up.
      const body = await readBody(request, UpdateTripRequest);
      if ('error' in body) return body.error;
      const trip = store.state.trips.find((t) => t.route_id === params.routeId);
      if (!trip) return noTrip(params.routeId);
      const day = displayDay(trip.delivery_day);
      const d = body.data;

      if (d.cancel === true) {
        // SM-03: only a planned trip can be cancelled.
        if (trip.trip_status !== 'planned') return fail('ERR-VAL-04', { day });
        Object.assign(trip, { trip_status: 'cancelled', cancel_reason: d.reason });
        return json(trip);
      }
      if (trip.trip_status === 'returned' || trip.trip_status === 'cancelled')
        return fail('ERR-VAL-04', { day });
      const departure = d.actual_departure ?? trip.actual_departure;
      const ret = d.actual_return ?? null;
      const timeFail = checkTimes(departure, ret);
      if (timeFail) return timeFail;
      recordTimes(trip, departure!, ret);
      return json(trip);
    }),
  ),
];
