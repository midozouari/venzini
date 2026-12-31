// The two columns a plan keeps for its edits (P7; docs/phase-7-plan.md, section 2), with strict schemas: parsed
// when written and when read, an unknown key refused.
import { RiskLevel } from '@venzini/contracts';
import { z } from 'zod';
import type { RoutingProblem } from './engine/routing-types';

const Whole = z.number().int();
const Litres = Whole.min(0);
const Hours = z.number().nullable();

const Fuel = z.strictObject({
  fuelTypeId: z.string(),
  requestedL: Litres,
  fixedL: Litres.optional(),
  hoursToStockout: Hours,
  riskLevel: RiskLevel,
  levelL: Litres,
  capacityL: Litres,
  safetyStockL: Litres,
  forecastL: z.array(z.number()),
});

/** plan.inputs: the routing problem the plan was calculated from, already plain JSON (routing-types.ts). */
export const PlanInputs = z.strictObject({
  stations: z.array(
    z.strictObject({
      stationId: z.string(),
      rank: Whole.min(1),
      riskLevel: RiskLevel,
      hoursToStockout: Hours,
      stockoutMin: z.number().nullable(),
      windowOpenMin: Whole,
      windowCloseMin: Whole,
      fuels: z.array(Fuel),
    }),
  ),
  warehouses: z.array(
    z.strictObject({
      warehouseId: z.string(),
      stock: z.array(z.strictObject({ fuelTypeId: z.string(), stockL: Litres })),
    }),
  ),
  tankers: z.array(
    z.strictObject({
      tankerId: z.string(),
      homeWarehouseId: z.string(),
      compartments: z.array(z.strictObject({ position: Whole, sizeL: Litres })),
      consumptionLPerKm: z.number().nullable(),
    }),
  ),
  drivers: z.array(z.strictObject({ driverId: z.string(), homeWarehouseId: z.string() })),
  matrix: z.strictObject({
    points: z.array(z.string()),
    kmHundredths: z.array(z.array(Whole)),
    minutes: z.array(z.array(Whole)),
  }),
  params: z.strictObject({
    unloadingBaseMin: z.number(),
    unloadingMinPer1000L: z.number(),
    fuelPriceUsdPerL: z.number().nullable(),
  }),
}) satisfies z.ZodType<RoutingProblem>;

/** plan.constraints: what the manager fixed or rejected for the day, copied from plan to plan. '{}' = none. */
export const PlanConstraints = z.strictObject({
  /** Litres the next plans must deliver exactly (FR-59), one item per station and fuel. */
  fixed: z
    .array(
      z.strictObject({
        station_id: z.string(),
        fuel_type_id: z.string(),
        litres: Litres,
        /** The system's own value, kept through the re-plans (TBL-21). */
        recommended_l: Litres,
        /** The plan_edit that set the litres. */
        edit_id: z.string(),
      }),
    )
    .default([]),
  /** Stations the next plans leave out (FR-82), as they were when the manager rejected them. */
  rejected: z
    .array(
      z.strictObject({
        station_id: z.string(),
        risk_level: RiskLevel,
        hours_to_stockout: Hours,
        fuel_type_ids: z.array(z.string()).min(1),
      }),
    )
    .default([]),
});
export type PlanConstraints = z.infer<typeof PlanConstraints>;

export const NO_CONSTRAINTS: PlanConstraints = { fixed: [], rejected: [] };
