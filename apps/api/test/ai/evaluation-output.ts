// The output of an evaluation, on the screen and in docs/evaluation-results/, where Git shows any change.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const FOLDER = resolve(__dirname, '../../../../docs/evaluation-results');

export function printAndSave(file: string, lines: readonly string[]): void {
  const text = `${lines.join('\n').trimEnd()}\n`;
  process.stdout.write(text);
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(resolve(FOLDER, file), text);
}
