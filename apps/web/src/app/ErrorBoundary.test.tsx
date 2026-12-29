import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { ErrorBoundary } from './ErrorBoundary';

afterEach(() => vi.restoreAllMocks());

function Broken({ error }: { error: Error }): never {
  throw error;
}
function show(error: Error) {
  vi.spyOn(console, 'error').mockImplementation(() => {}); // React reports the error it caught
  render(
    <ErrorBoundary>
      <Broken error={error} />
    </ErrorBoundary>,
  );
}

it('a broken page offers Reload, and never shows the technical message (SDD 6.2)', () => {
  show(new Error('x is not a function'));
  expect(screen.getByText('Something went wrong')).toBeInTheDocument();
  expect(screen.getByText('The page could not be shown.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  expect(screen.queryByText(/is not a function/)).not.toBeInTheDocument();
});

it('an error of the API shows its message and the reference to give to support', () => {
  show(new ApiError(500, 'ERR-SYS-01', 'Please try again.', undefined, undefined, 'ref-123'));
  expect(screen.getByText(/Please try again\./)).toBeInTheDocument();
  expect(screen.getByText('Reference: ref-123')).toBeInTheDocument();
});
