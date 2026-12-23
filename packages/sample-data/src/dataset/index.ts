// The v1 sample data set (P2-T5): all 26 tables for the database seed (P2-T6) and the three-year
// history for model experiments. Separate from the MVP fixtures (src/index.ts), which it never changes.
// Node only (node:crypto): the web app must not import it.
export { buildDataset, datasetHash, type DatasetResult } from './build';
export {
  calendarDay,
  EID_AL_ADHA,
  EID_AL_FITR,
  ISLAMIC_NEW_YEAR,
  MOULED,
  RAMADAN,
} from './calendar';
export {
  generateHistory,
  type ExternalFactorRow,
  type SalesHistoryRow,
  type TruthRow,
} from './history';
export {
  EVENT_TYPES,
  HISTORY_END,
  HISTORY_RULES,
  HISTORY_START,
  HOLDOUT_DAYS,
  HOLDOUT_START,
  STATION_PROFILES,
  WEEKLY_PROFILE,
} from './rules';
export {
  applyScenario,
  isScenario,
  SC06,
  SC07_HOURS,
  SC08,
  SCENARIO_DESCRIPTIONS,
  SCENARIOS,
  type Scenario,
} from './scenarios';
export * from './types';
