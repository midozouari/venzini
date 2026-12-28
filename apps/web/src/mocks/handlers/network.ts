// API-09 network, API-10 forecasts, API-19 totals, API-P1 reference, API-P4 health (SDD 5.6.4).
import {
  dataUnavailableReason,
  displayDay,
  ForecastQuery,
  NetworkQuery,
  RiskLevel,
  TotalsQuery,
  type MissingTankData,
  type Network,
  type Station,
} from '@venzini/contracts';
import { http } from 'msw';
import { addDays } from '@/lib/format';
import { fixtures } from '../fixtures';
import { api, fail, json, readQuery, route } from '../http';
import { store } from '../store';

type NetworkStation = Network['stations'][number];

/** The level as it is now, in litres and in % (FR-16); the risk and the hours stay those of the fixture. */
function tankOf(tank: Station['tanks'][number], known?: NetworkStation) {
  const base = known?.tanks.find((t) => t.fuel_type_id === tank.fuel_type_id);
  const level = tank.current_level_l;
  return {
    ...tank,
    level_pct: level === null ? null : Math.round((level / tank.capacity_l) * 100),
    risk_level: base?.risk_level ?? null,
    hours_to_stockout: base?.hours_to_stockout ?? null,
  };
}

/** A station as edited in the session (UI-08), and what is missing to know its risk. */
function stationOf(s: Station): { station: NetworkStation; reason: string | null } {
  const known = fixtures.network.stations.find((x) => x.station_id === s.station_id);
  const tanks = s.tanks.map((t) => tankOf(t, known));
  const missing = tanks.flatMap((t): MissingTankData[] => {
    const fuel = fixtures.reference.fuel_types.find((f) => f.fuel_type_id === t.fuel_type_id)!.name;
    if (t.current_level_l === null) return [{ fuel, what: 'tank_level' }];
    return t.risk_level === null ? [{ fuel, what: 'forecast' }] : [];
  });
  // FR-47: the highest risk of the tanks that have one.
  const risk = RiskLevel.options.find((level) => tanks.some((t) => t.risk_level === level)) ?? null;
  return {
    station: {
      station_id: s.station_id,
      name: s.name,
      latitude: s.latitude,
      longitude: s.longitude,
      serving_warehouse_id: s.serving_warehouse_id,
      risk_level: risk,
      data_available: risk !== null,
      tanks,
    },
    reason: missing.length > 0 ? dataUnavailableReason(missing, tanks.length) : null,
  };
}

/** 400 for a date after the latest sales date, or more than 364 days before it (P5-T4), as on the API. */
function refDateError(asked: string | undefined) {
  const latest = fixtures.demo.reference_date;
  const earliest = addDays(latest, -364);
  if (!asked || (asked >= earliest && asked <= latest)) return null;
  const rule =
    asked > latest
      ? `can't be after ${displayDay(latest)}`
      : `can't be before ${displayDay(earliest)}`;
  return fail('ERR-VAL-02', { field: 'Reference date', rule }, { field: 'ref_date' });
}

/** A past day has no plan in the mock, but its resources are locked: its plan is decided (BR-30). */
function planStatusOf(day: string): Network['kpis']['plan_status'] {
  const plan = store.state.plans.get(day)?.current.view.plan;
  if (plan) return plan.status;
  return store.state.resources[day]?.locked ? 'decided' : null;
}

export const networkHandlers = [
  http.get(
    api('/network'),
    route('API-09', ({ request }) => {
      const q = readQuery(request, NetworkQuery);
      if ('error' in q) return q.error;
      const day = q.data.day ?? fixtures.demo.default_delivery_day;
      const base = fixtures.network;
      const shown = store.state.stations
        .filter((s) => s.status === 'active')
        .sort((a, b) => a.station_id.localeCompare(b.station_id))
        .map(stationOf);
      const stations = shown.map((s) => s.station);
      const active = new Set(stations.map((s) => s.station_id));
      const resources = store.state.resources[day];

      const network: Network = {
        ...base,
        as_of: new Date(base.as_of).toISOString(),
        delivery_day: day,
        kpis: {
          high_risk_stations: stations.filter((s) => s.risk_level === 'high').length,
          tankers_available: resources?.tankers.filter((t) => t.available).length ?? 0,
          tankers_total: base.kpis.tankers_total,
          warehouse_stock: resources?.stock ?? [],
          plan_status: planStatusOf(day),
        },
        stations,
        alerts: base.alerts.filter((a) => active.has(a.station_id)),
        data_unavailable: shown.flatMap(({ station: { station_id }, reason }) =>
          reason === null ? [] : [{ station_id, code: 'ERR-DATA-01' as const, reason }],
        ),
      };
      return json(network);
    }),
  ),

  http.get(
    api('/forecasts/totals'),
    route('API-19', ({ request, user }) => {
      const q = readQuery(request, TotalsQuery);
      if ('error' in q) return q.error;
      // D-17: a dispatcher reads per-warehouse totals only, never station-level values.
      if (q.data.level === 'network' && user!.role !== 'manager') return fail('ERR-AUTH-04');
      // As the API (P5-T4): one warehouse only at warehouse level.
      if (q.data.level === 'network' && q.data.warehouse !== undefined)
        return fail(
          'ERR-VAL-02',
          { field: 'Warehouse', rule: 'is only allowed at warehouse level' },
          { field: 'warehouse' },
        );
      const totals = fixtures.totals[q.data.level][q.data.fuel];
      if (!totals) return fail('ERR-API-01');
      const groups = q.data.warehouse
        ? totals.groups.filter((g) => g.warehouse_id === q.data.warehouse)
        : totals.groups;
      if (groups.length === 0) return fail('ERR-API-01');
      return json({ ...totals, groups });
    }),
  ),

  http.get(
    api('/forecasts'),
    route('API-10', ({ request }) => {
      const q = readQuery(request, ForecastQuery);
      if ('error' in q) return q.error;
      const { station, fuel, ref_date } = q.data;
      const outside = refDateError(ref_date);
      if (outside) return outside;
      const known = store.state.stations.find((s) => s.station_id === station);
      if (known?.status !== 'active') return fail('ERR-API-01');
      // One reference date only in the fixtures: the API calculates the older ones.
      if (ref_date && ref_date !== fixtures.demo.reference_date) return fail('ERR-API-01');
      const forecast = fixtures.forecasts.find(
        (f) => f.station_id === station && f.fuel_type_id === fuel,
      );
      return forecast ? json(forecast) : fail('ERR-API-01');
    }),
  ),

  http.get(
    api('/reference'),
    route('API-P1', () => {
      // The regions of all stations, A to Z, as on the API.
      const regions = [...new Set(store.state.stations.map((s) => s.region))];
      return json({
        ...fixtures.reference,
        regions: regions.sort((a, b) => a.localeCompare(b)),
      });
    }),
  ),

  http.get(
    api('/health'),
    route('API-P4', () => json({ status: 'ok' as const })),
  ),
];
