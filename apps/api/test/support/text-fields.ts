// P8-T1 (SEC-P6-05): the text fields of a request schema, to find one that lets a NUL character through.
import type { z } from 'zod';

/** What the walk reads of a Zod definition. */
interface Def {
  type: string;
  shape?: Record<string, z.ZodType>;
  element?: z.ZodType;
  innerType?: z.ZodType;
  in?: z.ZodType;
  options?: z.ZodType[];
}

/** They take no free text. */
const NO_TEXT = new Set(['number', 'boolean', 'enum', 'literal', 'undefined']);

/** Every text of the schema with its path (`tanks.fuel_type_id`). An unknown kind of schema throws. */
export function textFields(schema: z.ZodType, path: string[] = []): [string, z.ZodType][] {
  const def = schema.def as unknown as Def;
  if (def.type === 'string') return [[path.join('.'), schema]];
  if (NO_TEXT.has(def.type)) return [];
  if (def.shape)
    return Object.entries(def.shape).flatMap(([key, value]) => textFields(value, [...path, key]));
  const inner = def.options ?? [def.element ?? def.innerType ?? def.in];
  return inner.flatMap((s) => {
    if (!s) throw new Error(`textFields does not know the schema type "${def.type}"`);
    return textFields(s, path);
  });
}

/** True when some text with a NUL passes, whatever length the field asks for. */
export const acceptsNul = (text: z.ZodType): boolean =>
  Array.from({ length: 40 }, (_, n) => `\0${'A'.repeat(n)}`).some((v) => text.safeParse(v).success);
