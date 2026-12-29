// Shared by the speed scripts of the routing (P6-T4, P6-T6): the NFR-24 instances and the quantiles.
import { rngFor } from '@venzini/sample-data';
import type { RoutingProblem } from '../../src/routing/engine/routing-types';
import { kitProblem } from '../../src/testing/routing-kit';

/** Instance i of the NFR-24 size: points on 200 × 200 km, one or two fuels, stock for about every order. */
export function nfr24(i: number, stations = 100): RoutingProblem {
  const rng = rngFor('routing-speed', i);
  const warehouses = Array.from({ length: 10 }, (_, w) => ({
    id: `W${String(w + 1).padStart(2, '0')}`,
    x: rng.int(-100, 100),
    y: rng.int(-100, 100),
    stock: { P95: rng.int(40, 120) * 1000, DIESEL: rng.int(40, 120) * 1000 },
  }));
  const tankers = Array.from({ length: 30 }, (_, t) => ({
    id: `T${String(t + 1).padStart(2, '0')}`,
    home: warehouses[t % 10]!.id,
    sizes: [10_000, 10_000, 10_000],
    consumption: rng.int(28, 38) / 100,
  }));
  return kitProblem({
    warehouses,
    stations: Array.from({ length: stations }, (_, s) => {
      const open = rng.int(300, 600);
      return {
        id: `S${String(s + 1).padStart(3, '0')}`,
        x: rng.int(-100, 100),
        y: rng.int(-100, 100),
        fuels: [
          { fuel: 'P95', litres: rng.int(20, 120) * 100, hours: rng.int(6, 120) },
          ...(rng.chance(0.5)
            ? [{ fuel: 'DIESEL', litres: rng.int(20, 80) * 100, hours: 100 }]
            : []),
        ],
        ...(rng.chance(1 / 3) ? { open, close: open + rng.int(120, 300) } : {}),
      };
    }),
    tankers,
    drivers: Object.fromEntries(tankers.map((t) => [t.id.replace('T', 'D'), t.home])),
  });
}

export const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!;
};
