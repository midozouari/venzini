// P7 Build 1, TC-AI-04 on the scenarios of TC-AI-03: every possible reorder and move of 20 plans (SC-01 to SC-04
// and 16 variants, unserved stations and fallbacks among them), calculated again, analysed and checked:
// - the opposite move gives exactly the first plan again, and so does undoing a chain of moves;
// - the PlanValidator, which shares no code with the engine, finds exactly the risks of the analyzer;
// - each risk removed, each false risk added and each figure changed by 1 is caught;
// - every number and name of every sentence is in the data (TC-AI-04b).
import { rngFor } from '@venzini/sample-data';
import { isDeepStrictEqual } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import { analyseEdit, type EditRisk } from '../../src/edit/engine/edit-analyzer';
import { editRiskReason } from '../../src/explanation/edit-reasons';
import { moveStop, type StopMove } from '../../src/routing/engine/recalculate';
import type { RoutingProblem, RoutingResult } from '../../src/routing/engine/routing-types';
import { HardRulePlanValidator } from '../../src/routing/engine/validator/plan-validator';
import { createPlanner } from '../../src/routing/plan-engine';
import { editedRows } from '../../src/routing/plan-rows';
import { storedResult } from '../../src/routing/stored-result';
import { groundedIn } from './edit-sentences';
import { asStored, DAY, readable, rowsOf } from './plan-rows-kit';
import { problemOf, rawInstance, SCENARIOS, tcAi03Problems } from './routing-instances';

interface Plan {
  problem: RoutingProblem;
  optimal: RoutingResult;
}
interface Edit extends Plan {
  move: StopMove;
  edited: RoutingResult;
  risks: EditRisk[];
}

const cost = new Alg05CostCalculator();
const validator = new HardRulePlanValidator();
const plans: Plan[] = [];
const edits: Edit[] = [];
let refused = 0;

/** Every place a stop can go on the trips of its warehouse, its own place included. */
function movesOf({ optimal }: Plan): StopMove[] {
  return optimal.routes.flatMap((from) =>
    from.stops.flatMap(({ stationId }) =>
      optimal.routes
        .filter((to) => to.warehouseId === from.warehouseId)
        .flatMap((to) =>
          Array.from({ length: to.stops.length + (to === from ? 0 : 1) }, (_, i) => ({
            stationId,
            to: { tankerId: to.tankerId, tripNo: to.tripNo },
            position: i + 1,
          })),
        ),
    ),
  );
}

/** The place a station has in a plan. */
function placeOf(plan: RoutingResult, stationId: string): StopMove {
  const route = plan.routes.find((r) => r.stops.some((s) => s.stationId === stationId))!;
  return {
    stationId,
    to: { tankerId: route.tankerId, tripNo: route.tripNo },
    position: route.stops.find((s) => s.stationId === stationId)!.order,
  };
}

const moved = (problem: RoutingProblem, plan: RoutingResult, move: StopMove) => {
  const outcome = moveStop(problem, cost, plan, move);
  return outcome.kind === 'plan' ? outcome.result : null;
};

const rulesOf = (
  { problem, optimal, edited }: Edit,
  risks: Parameters<typeof validator.checkEdited>[3],
) => validator.checkEdited(problem, optimal, edited, risks).map((v) => v.rule);

beforeAll(() => {
  const raws = new Map(SCENARIOS.map((s) => [s, rawInstance(s)] as const));
  const problems = [
    ...SCENARIOS.map((s) => problemOf(raws.get(s)!)),
    ...tcAi03Problems(raws).slice(0, 16),
  ];
  for (const problem of problems) {
    const outcome = createPlanner().solve(problem);
    if (outcome.kind !== 'plan') throw new Error('expected a plan');
    plans.push({ problem, optimal: outcome.result });
  }
  for (const plan of plans)
    for (const move of movesOf(plan)) {
      const edited = moved(plan.problem, plan.optimal, move);
      if (edited === null) refused++;
      else
        edits.push({
          ...plan,
          move,
          edited,
          risks: analyseEdit(plan.problem, plan.optimal, edited),
        });
    }
}, 300_000);

describe('every reorder and move of 20 plans', () => {
  it('covers every risk type, moves without risk and refused second trips', () => {
    const count = (type: string) =>
      edits.filter((e) => e.risks.some((r) => r.type === type)).length;
    const types = ['RISK-01', 'RISK-02', 'RISK-03', 'RISK-04', 'RISK-05', 'RISK-06', 'RISK-07'];
    const counts = Object.fromEntries(types.map((t) => [t, count(t)]));
    const none = edits.filter((e) => e.risks.length === 0).length;
    for (const t of types) expect(counts[t], t).toBeGreaterThan(0);
    expect(none).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });

  it('a stop dropped where it was changes nothing, without risk', () => {
    const same = edits.filter((e) =>
      isDeepStrictEqual(placeOf(e.optimal, e.move.stationId), e.move),
    );
    expect(same.length).toBeGreaterThan(200);
    for (const e of same) {
      expect(isDeepStrictEqual(e.edited, e.optimal)).toBe(true);
      expect(e.risks).toEqual([]);
    }
  });

  it('the opposite move gives exactly the optimal numbers again', () => {
    for (const e of edits) {
      const back = moved(e.problem, e.edited, placeOf(e.optimal, e.move.stationId));
      expect(isDeepStrictEqual(back, e.optimal), JSON.stringify(e.move)).toBe(true);
    }
  });

  it('undoing a chain of 6 moves, last first, gives the optimal plan again', () => {
    plans.forEach(({ problem, optimal }, p) => {
      const rng = rngFor('edit-chain', p);
      const undo: StopMove[] = [];
      let plan = optimal;
      while (undo.length < 6) {
        const move = rng.pick(movesOf({ problem, optimal: plan }));
        const next = moved(problem, plan, move);
        if (next === null) continue;
        undo.push(placeOf(plan, move.stationId));
        plan = next;
        const risks = analyseEdit(problem, optimal, plan);
        expect(validator.checkEdited(problem, optimal, plan, risks)).toEqual([]);
      }
      for (const move of undo.reverse()) plan = moved(problem, plan, move)!;
      expect(isDeepStrictEqual(plan, optimal)).toBe(true);
    });
  });
});

describe('the PlanValidator on edited plans, both ways', () => {
  it('accepts every edit with the risks of the analyzer', () => {
    for (const e of edits)
      expect(
        validator.checkEdited(e.problem, e.optimal, e.edited, e.risks),
        JSON.stringify(e.move),
      ).toEqual([]);
  });

  it('catches each risk 01 to 03 removed', () => {
    let removed = 0;
    for (const e of edits)
      e.risks.forEach((risk, i) => {
        if (risk.type > 'RISK-03') return;
        removed++;
        expect(
          rulesOf(
            e,
            e.risks.filter((_, j) => j !== i),
          ),
        ).toEqual(['FR-62']);
      });
    expect(removed).toBeGreaterThan(100);
  });

  it('catches each false risk 01 to 03 added, and a risk shown twice', () => {
    let added = 0;
    for (const e of edits.filter((_, i) => i % 5 === 0)) {
      const has = (type: string, id: string) =>
        e.risks.some((r) => r.type === type && 'stationId' in r && r.stationId === id);
      const trips = e.edited.routes
        .map(({ tankerId, tripNo }) => ({ tankerId, tripNo }))
        .filter((t) => !e.risks.some((r) => r.type === 'RISK-01' && isDeepStrictEqual(r.trip, t)));
      const stations = e.edited.routes.flatMap((r) => r.stops.map((s) => s.stationId));
      const wrong = [
        ...trips.map((trip) => ({ type: 'RISK-01' as const, trip })),
        ...(['RISK-02', 'RISK-03'] as const).flatMap((type) =>
          stations.filter((id) => !has(type, id)).map((stationId) => ({ type, stationId })),
        ),
        ...e.risks.filter((r) => r.type <= 'RISK-03'),
      ];
      for (const risk of wrong) expect(rulesOf(e, [...e.risks, risk])).toEqual(['FR-62']);
      added += wrong.length;
    }
    expect(added).toBeGreaterThan(1000);
  }, 60_000); // about 3 s, more with coverage and on CI

  it('catches each figure of an edited plan changed by 1', () => {
    const withRisk = (type: string) => edits.find((e) => e.risks.some((r) => r.type === type))!;
    const empty = edits.find((e) => e.edited.routes.some((r) => r.stops.length === 0))!;
    const missed: string[] = [];
    let changed = 0;
    for (const e of [withRisk('RISK-01'), withRisk('RISK-02'), withRisk('RISK-03'), empty]) {
      for (const path of figures({
        routes: e.edited.routes,
        totals: e.edited.totals,
        cost: e.edited.cost,
      })) {
        for (const by of [1, -1]) {
          changed++;
          const edited = structuredClone(e.edited);
          const at = path
            .slice(0, -1)
            .reduce<Node>((node, key) => node[key] as Node, edited as never);
          (at[path.at(-1)!] as number) += by;
          if (rulesOf({ ...e, edited }, e.risks).length === 0) missed.push(path.join('.'));
        }
      }
    }
    expect(changed).toBeGreaterThan(500);
    expect([...new Set(missed)]).toEqual([]);
  });
});

type Node = Record<string | number, unknown>;

/** The path of every number inside a value. */
function figures(value: unknown, path: (string | number)[] = []): (string | number)[][] {
  if (typeof value === 'number') return [path];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, v]) => figures(v, [...path, key]));
}

describe('a stored plan read back (rows → result → rows)', () => {
  it('gives the same result and the same rows for the 20 plans', () => {
    for (const { problem, optimal } of plans) {
      const rows = rowsOf(problem, optimal);
      const result = storedResult(asStored(rows, problem), problem);
      expect(result).toEqual(readable(optimal));
      expect(editedRows(DAY, rows, result)).toEqual(rows);
      expect(validator.check(problem, result)).toEqual([]);
    }
  });

  it('an edit made, stored, read back and undone gives the first rows again', () => {
    for (const e of edits.filter((_, i) => i % 7 === 0)) {
      const rows = rowsOf(e.problem, e.optimal);
      const stored = asStored(editedRows(DAY, rows, e.edited), e.problem);
      const result = storedResult(stored, e.problem);
      expect(isDeepStrictEqual(result, readable(e.edited)), JSON.stringify(e.move)).toBe(true);
      expect(analyseEdit(e.problem, e.optimal, result)).toEqual(e.risks);
      const back = moved(e.problem, result, placeOf(e.optimal, e.move.stationId))!;
      expect(editedRows(DAY, rows, back)).toEqual(rows);
    }
  });
});

describe('TC-AI-04b: the sentences of the risks', () => {
  it('every number and name of every sentence is in the data', () => {
    let sentences = 0;
    for (const e of edits)
      for (const risk of e.risks) {
        const text = editRiskReason(risk, (id) => `fuel ${id}`);
        expect(groundedIn(text, risk.type, e), text).toBe(true);
        sentences++;
      }
    expect(sentences).toBeGreaterThan(1000);
  });
});
