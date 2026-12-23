// API-09 Network overview (SDD 5.6.4; FR-14 to FR-16, FR-24, FR-27, FR-47, BR-26): the answer built from
// the loaded data and the scorer's tank risks. Pure, so every case is unit tested without a database.
//
// Never hide a danger: a tank without a level or a forecast has no risk, but the station keeps the risk of
// its other tanks (and their alerts) and is also listed in `data_unavailable` with a reason naming the fuel.
// Only a station with no tank risk at all is "data unavailable" (data_available false, risk null, FR-14).
// Risk levels, high_risk_stations and the alert order use the exact hours; the shown hours are rounded
// down to 0.1 h and the sentences to whole hours, so a shown value never looks safer than the data.
import { fillTemplate, highestRisk, type Network, type PlanStatus } from '@venzini/contracts';
import type { Station, TankRecord } from '../data/data.types';
import type { ResourceVersionRecord } from '../resources/resource.repository';
import type { TankRisk } from './engine/risk-scorer';

/**
 * The hours shown (API-09): rounded down to 0.1 h and never above the exact value, so a high-risk tank at
 * 23.98 h shows 23.9, never 24. Checked against the exact value, so binary rounding (2.3 × 10 =
 * 22.999…) never loses a tenth either.
 */
export function shownHours(hours: number): number {
  let tenths = Math.floor(hours * 10);
  if ((tenths + 1) / 10 <= hours) tenths += 1;
  return tenths / 10;
}

/**
 * The FR-27 reason of a high-risk tank (TPL-RISK-H family, catalogue tpl-1.3.0), always true:
 * an empty tank; less than 1 hour; exactly 1 whole hour (singular); otherwise whole hours rounded down.
 */
export function highRiskReason(
  stationId: string,
  fuelName: string,
  levelL: number,
  hours: number,
): string {
  const values = { station: stationId, fuel: fuelName };
  if (levelL <= 0) return fillTemplate('TPL-RISK-HE', values);
  const whole = Math.floor(hours);
  if (whole < 1) return fillTemplate('TPL-RISK-H0', values);
  if (whole === 1) return fillTemplate('TPL-RISK-H1', values);
  return fillTemplate('TPL-RISK-H', { ...values, hours: whole });
}

export interface NetworkInput {
  day: string;
  /** The request time: as_of when no tank level is known at all. */
  now: Date;
  /** Active stations in ID order, each with its tanks in fuel display order. */
  stations: readonly Station[];
  /** The tanks of the active stations, with the level reading time. */
  tanks: readonly TankRecord[];
  /** Fuel type ID → name. */
  fuelNames: ReadonlyMap<string, string>;
  /** Tanks with a level whose forecast could not be made (ERR-DATA-01), as `station|fuel`. */
  noForecast: ReadonlySet<string>;
  /** The scorer's result for every tank with a level and a forecast. */
  risks: readonly TankRisk[];
  warehouses: Network['warehouses'];
  activeTankerIds: readonly string[];
  /** The day's latest resource version, or null when none was saved. */
  resources: ResourceVersionRecord | null;
  /** The status of the day's current plan, or null when there is none. */
  planStatus: PlanStatus | null;
}

export const tankKey = (stationId: string, fuelTypeId: string) => `${stationId}|${fuelTypeId}`;

type Problem = { fuel: string; kind: 'level' | 'forecast' };

/**
 * One reason per station: what is missing, naming the fuel unless every tank misses the same thing
 * ("No tank level", the SDD's API-09 example; "No Diesel tank level"; "No forecast").
 */
function unavailableReason(problems: readonly Problem[], tankCount: number): string {
  const all = problems.length === tankCount;
  const part = (kind: Problem['kind'], what: string) => {
    const fuels = problems.filter((p) => p.kind === kind).map((p) => p.fuel);
    if (fuels.length === 0) return null;
    return all && fuels.length === tankCount ? `No ${what}` : `No ${fuels.join(' and ')} ${what}`;
  };
  const [first, second] = [part('level', 'tank level'), part('forecast', 'forecast')].filter(
    (p): p is string => p !== null,
  );
  return second ? `${first}; ${second.charAt(0).toLowerCase()}${second.slice(1)}` : first!;
}

/** The KPIs of the day (point 2 of P5-T6): resources and plan of `day`; risk of the present. */
function kpisOf(input: NetworkInput, highRiskStations: number): Network['kpis'] {
  const active = new Set(input.activeTankerIds);
  const version = input.resources;
  return {
    high_risk_stations: highRiskStations,
    tankers_available: version
      ? version.tankers.filter((t) => t.available && active.has(t.tanker_id)).length
      : 0,
    tankers_total: active.size,
    warehouse_stock: version
      ? [...version.stock]
          .sort(
            (a, b) =>
              a.warehouse_id.localeCompare(b.warehouse_id) ||
              a.fuel_display_order - b.fuel_display_order,
          )
          .map(({ warehouse_id, fuel_type_id, stock_l }) => ({
            warehouse_id,
            fuel_type_id,
            stock_l,
          }))
      : [],
    plan_status: input.planStatus,
  };
}

type TankView = Network['stations'][number]['tanks'][number];
type Alert = Network['alerts'][number] & { exact: number };

interface KnownTank {
  record?: TankRecord;
  risk?: TankRisk;
  noForecast: boolean;
  fuelName: string;
}

/** What a tank misses: its level first, else its forecast; nothing when it has a risk. */
function problemOf(level: number | null, known: KnownTank): Problem | undefined {
  if (level === null) return { fuel: known.fuelName, kind: 'level' };
  if (known.noForecast || !known.risk) return { fuel: known.fuelName, kind: 'forecast' };
  return undefined;
}

/** The FR-15 alert of a high-risk tank, with its exact hours for sorting. */
function alertOf(
  stationId: string,
  fuelTypeId: string,
  level: number | null,
  known: KnownTank,
): Alert | undefined {
  const hours = known.risk?.hoursToStockout ?? null;
  if (known.risk?.riskLevel !== 'high' || hours === null || level === null) return undefined;
  return {
    station_id: stationId,
    fuel_type_id: fuelTypeId,
    hours_to_stockout: shownHours(hours),
    reason: highRiskReason(stationId, known.fuelName, level, hours),
    exact: hours,
  };
}

/** The API-09 tank: the level, its % (FR-16), the risk and the shown hours (rounded down to 0.1 h). */
function tankView(tank: Station['tanks'][number], level: number | null, risk?: TankRisk): TankView {
  const hours = risk?.hoursToStockout ?? null;
  return {
    fuel_type_id: tank.fuel_type_id,
    current_level_l: level,
    capacity_l: tank.capacity_l,
    // FR-16: level ÷ capacity × 100, rounded to the nearest whole number.
    level_pct: level === null ? null : Math.round((level / tank.capacity_l) * 100),
    safety_stock_l: tank.safety_stock_l,
    risk_level: risk?.riskLevel ?? null,
    hours_to_stockout: hours === null ? null : shownHours(hours),
  };
}

/** One tank: its view, what is missing (if anything), its reading time and its alert (if high risk). */
function viewTank(
  stationId: string,
  tank: Station['tanks'][number],
  known: KnownTank,
): { tank: TankView; problem?: Problem; reading?: string | null; alert?: Alert } {
  const level = known.record?.current_level_l ?? null;
  return {
    tank: tankView(tank, level, known.risk),
    problem: problemOf(level, known),
    // A level and its reading time are set together (TBL-07).
    reading: level === null ? null : known.record?.level_updated_at,
    alert: alertOf(stationId, tank.fuel_type_id, level, known),
  };
}

export function buildNetwork(input: NetworkInput): Network {
  const tankOf = new Map(input.tanks.map((t) => [tankKey(t.station_id, t.fuel_type_id), t]));
  const riskOf = new Map(input.risks.map((r) => [tankKey(r.stationId, r.fuelTypeId), r]));
  const fuelName = (id: string) => input.fuelNames.get(id) ?? id;
  const alerts: Alert[] = [];
  const unavailable: Network['data_unavailable'] = [];
  const readings: string[] = [];

  const stations = input.stations.map((s): Network['stations'][number] => {
    const problems: Problem[] = [];
    const views = s.tanks.map((t) => {
      const key = tankKey(s.station_id, t.fuel_type_id);
      return viewTank(s.station_id, t, {
        record: tankOf.get(key),
        risk: riskOf.get(key),
        noForecast: input.noForecast.has(key),
        fuelName: fuelName(t.fuel_type_id),
      });
    });
    for (const v of views) {
      if (v.problem) problems.push(v.problem);
      if (v.reading) readings.push(v.reading);
      if (v.alert) alerts.push(v.alert);
    }
    const tanks = views.map((v) => v.tank);
    const known = tanks.flatMap((t) => (t.risk_level === null ? [] : [t.risk_level]));
    if (problems.length > 0)
      unavailable.push({
        station_id: s.station_id,
        code: 'ERR-DATA-01',
        reason: unavailableReason(problems, s.tanks.length),
      });
    return {
      station_id: s.station_id,
      name: s.name,
      latitude: s.latitude,
      longitude: s.longitude,
      serving_warehouse_id: s.serving_warehouse_id,
      // FR-47 over the tanks with a risk; null only when no tank has one.
      risk_level: known.length > 0 ? highestRisk(known) : null,
      data_available: known.length > 0,
      tanks,
    };
  });

  // FR-15: high-risk pairs, shortest exact time first (station, then fuel, break exact ties).
  alerts.sort(
    (a, b) =>
      a.exact - b.exact ||
      a.station_id.localeCompare(b.station_id) ||
      a.fuel_type_id.localeCompare(b.fuel_type_id),
  );
  // "Levels as of": the oldest reading shown, never more optimistic than the data.
  readings.sort((a, b) => Date.parse(a) - Date.parse(b));

  return {
    as_of: readings[0] ?? input.now.toISOString(),
    delivery_day: input.day,
    kpis: kpisOf(input, stations.filter((s) => s.risk_level === 'high').length),
    stations,
    warehouses: input.warehouses,
    alerts: alerts.map(({ exact: _exact, ...a }) => a),
    data_unavailable: unavailable,
  };
}
