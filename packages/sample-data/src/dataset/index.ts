// The v1 sample data set (P2-T5): all 26 tables for the database seed (P2-T6) and the three-year
// history for model experiments. Separate from the MVP fixtures (src/index.ts), which it never changes.
// Node only (node:crypto): the web app must not import it.
export { buildDataset } from './build';
export { HISTORY_END, HOLDOUT_DAYS, HOLDOUT_START } from './rules';
export {
  applyScenario,
  isScenario,
  SC06,
  SC07_HOURS,
  SC08,
  SCENARIO_DESCRIPTIONS,
  type Scenario,
} from './scenarios';
export type { Dataset, SequenceMaxima } from './types';
