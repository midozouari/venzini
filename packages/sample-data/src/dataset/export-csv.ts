// Exports the v1 history to CSV for model experiments (P2-T5), for example with Python and pandas.
// Run: pnpm --filter @venzini/sample-data export:csv  →  packages/sample-data/out/ (git-ignored).
// truth.csv is for EVALUATION ONLY and must never be used as model input (data leakage).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIZE_PROFILE, STATIONS } from '../master';
import { generateHistory } from './history';
import { HOLDOUT_START, STATION_PROFILES } from './rules';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'out');

/** One CSV field: quoted when it holds a comma, a quote or a line break. */
function field(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function toCsv(columns: string[], rows: Record<string, unknown>[], comment?: string): string {
  const lines = rows.map((r) => columns.map((c) => field(r[c])).join(','));
  return `${comment ? `${comment}\n` : ''}${columns.join(',')}\n${lines.join('\n')}\n`;
}

const history = generateHistory();
mkdirSync(out, { recursive: true });

writeFileSync(
  join(out, 'sales_history.csv'),
  toCsv(
    ['station_id', 'fuel_type_id', 'sale_date', 'litres_sold', 'split'],
    history.sales.map((s) => ({ ...s, split: s.sale_date >= HOLDOUT_START ? 'holdout' : 'train' })),
  ),
);

writeFileSync(
  join(out, 'external_factors.csv'),
  toCsv(
    [
      'factor_date',
      'area',
      'kind',
      'temp_c',
      'condition',
      'event_name',
      'impact_pct',
      'holiday',
      'name',
    ],
    history.external.map((e) => {
      const v = e.value as Record<string, unknown>;
      return {
        factor_date: e.factor_date,
        area: e.area,
        kind: e.kind,
        temp_c: v.temp_c,
        condition: v.condition,
        event_name: e.kind === 'event' ? v.name : null,
        impact_pct: v.impact_pct,
        holiday: v.holiday,
        name: e.kind === 'calendar' ? v.name : null,
      };
    }),
  ),
);

writeFileSync(
  join(out, 'stations.csv'),
  toCsv(
    ['station_id', 'name', 'region', 'size', 'archetype', 'p95_capacity_l', 'diesel_capacity_l'],
    STATIONS.map((s) => ({
      station_id: s.id,
      name: s.name,
      region: s.region,
      size: s.size,
      archetype: STATION_PROFILES[s.id]?.archetype,
      p95_capacity_l: SIZE_PROFILE[s.size].P95.capacity,
      diesel_capacity_l: SIZE_PROFILE[s.size].DIESEL.capacity,
    })),
  ),
);

writeFileSync(
  join(out, 'truth.csv'),
  toCsv(
    [
      'station_id',
      'fuel_type_id',
      'sale_date',
      'split',
      'litres_sold',
      'missing_reason',
      'expected_l',
      'base_l',
      'trend',
      'yearly',
      'weekly',
      'calendar',
      'calendar_effects',
      'weather',
      'event',
      'noise',
      'outlier',
      'outlier_factor',
    ],
    history.truth as unknown as Record<string, unknown>[],
    '# EVALUATION ONLY: never use this file as model input (data leakage). See docs/sample-data-rules.md. Read with pandas.read_csv(path, comment="#").',
  ),
);

console.log(`CSV files written to ${out}`);
