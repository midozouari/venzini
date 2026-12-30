// P9-T5: the compact copy of the trained model that the API ships (src/forecast/model/fc-ml-1.0.0.json),
// made from the LightGBM text files of ml/models. The Docker image does not contain ml/. Shared by
// copy-model.ts, which writes it, and ml-model.spec.ts, which fails when it differs from ml/models.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Tree } from '../../src/forecast/engine/ml/trees';

export const ML_MODELS = join(__dirname, '../../../../ml/models');

interface ModelAbout {
  version: string;
  inputs: string[];
  range_adjustment: number;
  files: Record<'low' | 'middle' | 'high', string>;
}

export const readMl = (file: string) => readFileSync(join(ML_MODELS, file), 'utf8');

/** The trees of one LightGBM text file ("Tree=0", then lines "name=values"). */
export function parseTrees(text: string): Tree[] {
  const blocks = text
    .split('end of trees')[0]!
    .split(/^Tree=\d+$/m)
    .slice(1);
  return blocks.map((block) => {
    const lines = new Map(
      block
        .trim()
        .split('\n')
        .map((line): [string, string] => {
          const at = line.indexOf('=');
          return [line.slice(0, at), line.slice(at + 1)];
        }),
    );
    if (lines.get('num_cat') !== '0' || lines.get('is_linear') !== '0')
      throw new Error('Only trees with plain numbers are known');
    const numbers = (name: string) =>
      (lines.get(name) ?? '').split(' ').filter(Boolean).map(Number);
    const tree = {
      feature: numbers('split_feature'),
      threshold: numbers('threshold'),
      type: numbers('decision_type'),
      left: numbers('left_child'),
      right: numbers('right_child'),
      value: numbers('leaf_value'),
    };
    if (tree.value.length !== Number(lines.get('num_leaves')))
      throw new Error('A tree does not have all its leaves');
    return tree;
  });
}

/** The text of the compact copy: one line per tree. */
export function compactModel(): string {
  const about = JSON.parse(readMl('fc-ml-1.0.0.json')) as ModelAbout;
  const part = (name: keyof ModelAbout['files']) =>
    `"${name}":[\n${parseTrees(readMl(about.files[name]))
      .map((tree) => JSON.stringify(tree))
      .join(',\n')}\n]`;
  const head = JSON.stringify({
    version: about.version,
    inputs: about.inputs,
    rangeAdjustment: about.range_adjustment,
  });
  return `${head.slice(0, -1)},\n${part('low')},\n${part('middle')},\n${part('high')}}\n`;
}
