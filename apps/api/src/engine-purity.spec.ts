// Engines are pure (SDD Appendix B, ADR-02; P5-T1): no file in an engine/ folder imports NestJS or Prisma,
// reads the environment or a clock, or draws random numbers, so the same input always gives the same result
// (NFR-13) and an engine can be swapped or tested alone. Comments are ignored.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = __dirname;

const FORBIDDEN: { rule: string; pattern: RegExp }[] = [
  { rule: 'imports NestJS', pattern: /from\s+['"]@nestjs\// },
  {
    rule: 'imports Prisma',
    pattern: /from\s+['"](@prisma\/|[^'"]*generated\/prisma|[^'"]*\/prisma\/)/,
  },
  { rule: 'imports the Clock', pattern: /from\s+['"][^'"]*core\/clock/ },
  { rule: 'reads process.env', pattern: /process\.env/ },
  { rule: 'reads Date.now()', pattern: /Date\.now\s*\(/ },
  { rule: 'reads the clock with new Date()', pattern: /new\s+Date\s*\(\s*\)/ },
  { rule: 'uses Math.random', pattern: /Math\.random/ },
];

/** Every non-test .ts file under an engine/ folder of src. */
function engineFiles(): string[] {
  return readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .map((p) => p.replaceAll('\\', '/'))
    .filter((p) => /(^|\/)engine\//.test(p) && p.endsWith('.ts') && !p.endsWith('.spec.ts'));
}

const withoutComments = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** The broken rules of one source text. */
function impurities(code: string): string[] {
  const text = withoutComments(code);
  return FORBIDDEN.filter((f) => f.pattern.test(text)).map((f) => f.rule);
}

describe('engine purity', () => {
  it('finds the engine folders, the forecast, risk, routing and cost engines included', () => {
    const files = engineFiles();
    expect(files).toEqual(
      expect.arrayContaining([
        'forecast/engine/forecast-engine.ts',
        'forecast/engine/stat/statistical-engine.ts',
        'forecast/engine/ml/trees.ts',
        'forecast/engine/ml/ml-model.ts',
        'forecast/engine/ml/ml-inputs.ts',
        'forecast/engine/ml/ml-forecast.ts',
        'forecast/engine/auto/past-input.ts',
        'forecast/engine/auto/choice.ts',
        'forecast/engine/auto/choosing-engine.ts',
        'risk/engine/risk-scorer.ts',
        'risk/engine/alg03-risk-scorer.ts',
        'routing/engine/insertion-local-search-planner.ts',
        'routing/engine/local-search.ts',
        'routing/engine/objective.ts',
        'routing/engine/placement.ts',
        'routing/engine/validator/plan-validator.ts',
        'cost/engine/cost-calculator.ts',
      ]),
    );
  });

  it.each(engineFiles())('%s is pure', (file) => {
    expect(impurities(readFileSync(join(SRC, file), 'utf8')), relative(SRC, file)).toEqual([]);
  });

  it('catches each forbidden use, and ignores it in comments', () => {
    const bad = [
      "import { Injectable } from '@nestjs/common';",
      "import type { Prisma } from '../../generated/prisma/client';",
      "import { Clock } from '../../core/clock/clock';",
      'const seed = process.env.FORECAST_SEED;',
      'const t = Date.now();',
      'const d = new Date();',
      'const r = Math.random();',
    ].join('\n');
    expect(impurities(bad)).toHaveLength(FORBIDDEN.length);
    expect(
      impurities('// Math.random and new Date() are not used here\n/* process.env */'),
    ).toEqual([]);
    expect(impurities("const day = new Date('2026-11-02');")).toEqual([]);
  });
});
