import { expect, it } from 'vitest';
import { ApiError } from '@/api/client';
import { formErrors } from './parts';

it('puts an error under its field, or under the form when the form has no such field', () => {
  const e = new ApiError(400, 'ERR-VAL-02', 'Too long.', 'name');
  expect(formErrors(e, ['name'])).toEqual({ fields: { name: 'Too long.' } });
  expect(formErrors(e, ['login'])).toEqual({ fields: {}, form: 'Too long.' });
  expect(formErrors(null, ['name'])).toEqual({ fields: {} });
});
