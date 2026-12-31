import type { Resources } from '@venzini/contracts';
import type { ResourceVersionRecord } from './resource.repository';

/** The stock of a version as the API shows it (API-06, API-09): by warehouse, then fuel display order. */
export const stockRows = ({ stock }: ResourceVersionRecord): Resources['stock'] =>
  [...stock]
    .sort(
      (a, b) =>
        a.warehouse_id.localeCompare(b.warehouse_id) || a.fuel_display_order - b.fuel_display_order,
    )
    .map(({ warehouse_id, fuel_type_id, stock_l }) => ({ warehouse_id, fuel_type_id, stock_l }));
