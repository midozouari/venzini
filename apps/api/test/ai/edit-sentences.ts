// TC-AI-04b for the sentences of an edit (P7 Build 1): reads a sentence back into its values and works each one out
// again from the two plans and the problem, without the analyzer's code or values.
import type { RoutingProblem, RoutingResult } from '../../src/routing/engine/routing-types';

interface Data {
  problem: RoutingProblem;
  optimal: RoutingResult;
  edited: RoutingResult;
}

const PATTERNS: Record<string, RegExp> = {
  'RISK-01':
    /^Tanker (?<tanker>\S+) is overloaded: (?:(?<load>[\d,]+) L on a (?<capacity>[\d,]+) L tanker|its load does not fit its compartments)\. Remove (?<excess>.+) before approving\.$/,
  'RISK-02':
    /^(?<station>\S+) may run out of fuel (?<fuel>\S+) (?<minutes>[\d,]+) min before the tanker arrives\.$/,
  'RISK-03':
    /^(?<station>\S+) would be reached at (?<time>\d\d:\d\d(?: the next day)?), outside its (?<open>\d\d:\d\d)–(?<close>\d\d:\d\d) window\.$/,
  'RISK-04':
    /^This change makes (?<station>\S+) arrive (?<minutes>[\d,]+) min later than planned\.$/,
  'RISK-05': /^This change adds (?<amount>[\d.]+) km \((?<pct>.+)\) of distance to the plan\.$/,
  'RISK-06': /^This change adds (?<amount>[\d,]+) min \((?<pct>.+)\) of time to the plan\.$/,
  'RISK-07': /^This change adds \$(?<amount>[\d.]+) \((?<pct>.+)\) of cost to the plan\.$/,
};

const num = (text: string) => Number(text.replaceAll(',', ''));
const minuteOf = (text: string) =>
  num(text.slice(0, 2)) * 60 + num(text.slice(3, 5)) + (text.endsWith('the next day') ? 1440 : 0);
const stopOf = (plan: RoutingResult, id: string) =>
  plan.routes.flatMap((r) => r.stops).find((s) => s.stationId === id);
const near = (a: number, b: number, by: number) => Math.abs(a - b) <= by + 1e-9;

/** The most litres of a load the compartments can take, one fuel each: compartment after compartment. */
function mostCarried(sizes: readonly number[], left: Record<string, number>): number {
  const [size, ...rest] = sizes;
  if (size === undefined) return 0;
  return Math.max(
    mostCarried(rest, left),
    ...Object.entries(left).map(([fuel, litres]) => {
      const taken = Math.min(size, litres);
      return taken + mostCarried(rest, { ...left, [fuel]: litres - taken });
    }),
  );
}

type Values = Record<string, string>;

function overload(v: Values, { problem, edited }: Data): boolean {
  const sizes = problem.tankers
    .find((t) => t.tankerId === v['tanker'])!
    .compartments.map((c) => c.sizeL);
  const parts = v['excess']!.split(' and ').map((p) => /^([\d,]+) L(?: of fuel (\S+))?$/.exec(p)!);
  const excess = parts.reduce((sum, p) => sum + num(p[1]!), 0);
  return edited.routes
    .filter((r) => r.tankerId === v['tanker'])
    .some((r) => {
      const load: Record<string, number> = {};
      for (const q of r.stops.flatMap((s) => s.quantities))
        load[q.fuelTypeId] = (load[q.fuelTypeId] ?? 0) + q.litres;
      const total = Object.values(load).reduce((a, b) => a + b, 0);
      if (excess !== total - mostCarried(sizes, load)) return false;
      if (v['load'] !== undefined)
        return num(v['load']) === total && num(v['capacity']!) === sizes.reduce((a, b) => a + b, 0);
      // The compartment text names the fuels: without these litres the load fits whole.
      for (const [, litres, fuel] of parts) load[fuel!]! -= num(litres!);
      return mostCarried(sizes, load) === total - excess;
    });
}

function stopSentence(type: string, v: Values, { problem, optimal, edited }: Data): boolean {
  const station = problem.stations.find((s) => s.stationId === v['station']);
  const now = stopOf(edited, v['station']!);
  const before = stopOf(optimal, v['station']!);
  if (!station || !now || !before) return false;
  if (type === 'RISK-04') return num(v['minutes']!) === now.arrivalMin - before.arrivalMin;
  if (type === 'RISK-03')
    return (
      minuteOf(v['time']!) === now.arrivalMin &&
      minuteOf(v['open']!) === station.windowOpenMin &&
      minuteOf(v['close']!) === station.windowCloseMin
    );
  const fuel = station.fuels.find((f) => f.fuelTypeId === v['fuel']);
  return (
    now.quantities.some((q) => q.fuelTypeId === v['fuel']) &&
    num(v['minutes']!) === now.arrivalMin - Math.floor(fuel!.hoursToStockout! * 60)
  );
}

function totalSentence(type: string, v: Values, { optimal, edited }: Data): boolean {
  const of = (plan: RoutingResult) =>
    ({
      'RISK-05': plan.totals.kmHundredths / 100,
      'RISK-06': plan.totals.minutes,
      'RISK-07': plan.routes.reduce((sum, r) => sum + r.cost!.shownUsd, 0),
    })[type]!;
  const added = of(edited) - of(optimal);
  const pct = (added / of(optimal)) * 100;
  const pctOk = v['pct']!.startsWith('less than')
    ? pct > 0 && pct < 0.1
    : near(Number(/^\+([\d.]+)%$/.exec(v['pct']!)![1]), pct, 0.05);
  return pctOk && near(num(v['amount']!), added, type === 'RISK-05' ? 0.05 : 0) && added > 0;
}

/** Whether every number and name of the sentence of a risk is in the data. */
export function groundedIn(sentence: string, type: string, data: Data): boolean {
  const values = PATTERNS[type]!.exec(sentence)?.groups;
  if (!values) return false;
  if (type === 'RISK-01') return overload(values, data);
  return type <= 'RISK-04' ? stopSentence(type, values, data) : totalSentence(type, values, data);
}
