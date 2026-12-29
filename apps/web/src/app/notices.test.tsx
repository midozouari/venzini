import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/api/queryClient';
import { OutdatedNotice } from './OutdatedNotice';
import { SlowNotice } from './SlowNotice';

function show(queryFn: () => Promise<string>) {
  const client = createQueryClient();
  const Page = () => <p>{useQuery({ queryKey: ['x'], queryFn }).data ?? 'nothing'}</p>;
  render(
    <QueryClientProvider client={client}>
      <Page />
      <OutdatedNotice />
      <SlowNotice />
    </QueryClientProvider>,
  );
  return client;
}

afterEach(() => vi.useRealTimers());

describe('notices of the whole product (P8-T2)', () => {
  it('says that an answer is late after 5 seconds, not before', async () => {
    vi.useFakeTimers();
    show(() => new Promise(() => {}));
    await act(() => vi.advanceTimersByTimeAsync(4_900));
    expect(screen.queryByRole('status')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(screen.getByRole('status')).toHaveTextContent('Still waiting for an answer');
  });

  it('keeps the data when loading again fails, says why, and tries again', async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('first')
      .mockRejectedValueOnce(new Error('No answer.'))
      .mockResolvedValue('second');
    const client = show(load);
    expect(await screen.findByText('first')).toBeInTheDocument();
    await act(() => client.invalidateQueries());
    expect(await screen.findByText(/may be out of date\. No answer\./)).toBeInTheDocument();
    expect(screen.getByText('first')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('second')).toBeInTheDocument();
    expect(screen.queryByText(/out of date/)).toBeNull();
  });
});
