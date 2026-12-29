// P3-T9 response contracts: a copy of a contracts schema whose objects are strict at every level, so a
// response with one key beyond the contract (a hash, a status, a timestamp) fails to parse. The contracts
// use plain z.object for responses (unknown keys are dropped by .parse()); this proves nothing extra is
// sent in the first place. Refinements are not copied: the original schema is parsed as well.
import { z } from 'zod';

export function deepStrict(schema: z.ZodType): z.ZodType {
  if (schema instanceof z.ZodObject) {
    const shape = Object.fromEntries(
      Object.entries(schema.shape as Record<string, z.ZodType>).map(([key, value]) => [
        key,
        deepStrict(value),
      ]),
    );
    return z.strictObject(shape);
  }
  if (schema instanceof z.ZodArray) return z.array(deepStrict(schema.element as z.ZodType));
  if (schema instanceof z.ZodNullable) return deepStrict(schema.unwrap() as z.ZodType).nullable();
  if (schema instanceof z.ZodOptional) return deepStrict(schema.unwrap() as z.ZodType).optional();
  if (schema instanceof z.ZodUnion) {
    const options = (schema.options as z.ZodType[]).map(deepStrict);
    return z.union(options as [z.ZodType, z.ZodType, ...z.ZodType[]]);
  }
  return schema;
}
