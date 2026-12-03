// What DataModule hands to other modules (SDD 5.2.2, 5.3.1): plain numbers (never Prisma Decimals),
// local dates "YYYY-MM-DD" and 24 h times "HH:MM" (SDD 5.3.2), reusing the contract types where the API
// already has one.
import type { RecordStatus } from '@venzini/contracts';
import type { z } from 'zod';

export type { Reference, Station, WarehousePoint } from '@venzini/contracts';
export type { ParameterResult, ParameterUnavailable, ParameterValue } from './engine/parameter-at';

type Status = z.infer<typeof RecordStatus>;

/** A tank with its reading time; level and time are both null when the level is unknown (ERR-DATA-01). */
export interface TankRecord {
  station_id: string;
  fuel_type_id: string;
  capacity_l: number;
  safety_stock_l: number;
  current_level_l: number | null;
  level_updated_at: string | null;
}

/** A station that cannot be shown or planned with its data: the API-09 `data_unavailable` item. */
export interface DataUnavailable {
  station_id: string;
  code: 'ERR-DATA-01';
  reason: string;
}

export interface WarehouseRecord {
  warehouse_id: string;
  name: string;
  latitude: number;
  longitude: number;
  status: Status;
}

export interface TankerRecord {
  tanker_id: string;
  capacity_l: number;
  /** Compartment sizes in position order (TBL-09). */
  compartments: number[];
  consumption_l_per_km: number;
  home_warehouse_id: string;
  status: Status;
}

export interface DriverRecord {
  driver_id: string;
  full_name: string;
  home_warehouse_id: string;
  status: Status;
}

/** One day of sales. A day without sales data has no entry (never 0 litres). */
export interface SalesDay {
  date: string;
  litres: number;
}

export interface StationSalesDay extends SalesDay {
  station_id: string;
}

/** A calendar day (external_factor kind = calendar): a public holiday, or a period such as Ramadan. */
export interface CalendarEntry {
  date: string;
  name: string;
  holiday: boolean;
}

export interface StationFilter {
  status?: Status;
}
