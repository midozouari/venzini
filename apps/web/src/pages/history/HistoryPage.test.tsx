// UI-07 Decision history (UC-08): the list, its filters and one entry; read-only for every role (NFR-14).
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { fixtures } from '@/mocks/fixtures';
import { api, fail, json } from '@/mocks/http';
import { server } from '@/mocks/node';
import { store } from '@/mocks/store';
import { openApp, region, mockApi } from '@/test/app';

const sent = mockApi();

const rows = () =>
  within(screen.getByRole('region', { name: 'Decisions' }))
    .getAllByRole('row')
    .slice(1);
const button = (name: string) => screen.getByRole('button', { name });

describe('The list (FR-73)', () => {
  it.each(['sara.m', 'karim.b', 'nadia.a'])(
    '%s reads it newest first and can change nothing (NFR-14)',
    async (login) => {
      openApp('/history', login);
      expect(await region('Decisions')).toHaveTextContent('1–20 of 30, newest first');
      expect(rows()).toHaveLength(20);
      expect(rows()[0]).toHaveTextContent('17:04, 31 Oct 2026');
      expect(rows()[0]).toHaveTextContent('RejectedST004Not dispatched');
      expect(screen.getByText('View only')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /edit|delete/i })).not.toBeInTheDocument();
    },
  );

  it('pages, filters by action, and a new filter starts at page 1', async () => {
    const { user, router } = openApp('/history');
    await region('Decisions');
    expect(button('Previous')).toBeDisabled();
    await user.click(button('Next'));
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(screen.getByText('21–30 of 30, newest first')).toBeInTheDocument();
    expect(button('Next')).toBeDisabled();
    await user.click(button('Previous'));
    await waitFor(() => expect(rows()).toHaveLength(20));
    await user.click(button('Next'));
    await waitFor(() => expect(rows()).toHaveLength(10));
    await user.selectOptions(screen.getByLabelText('Action'), 'modified');
    await waitFor(() => expect(rows()).toHaveLength(7));
    expect(router.state.location.search).toBe('?type=modified');
    for (const row of rows()) expect(row).toHaveTextContent('Modified');
  });

  it('searches after a pause in typing; Clear filters brings everything back', async () => {
    const { user, router } = openApp('/history');
    await region('Decisions');
    await user.type(screen.getByRole('searchbox'), 'ST015');
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(router.state.location.search).toBe('?q=ST015');
    await user.type(screen.getByRole('searchbox'), ' nobody');
    expect(await screen.findByText('No decisions match these filters.')).toBeInTheDocument();
    await user.click(button('Clear filters'));
    await waitFor(() => expect(rows()).toHaveLength(20));
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });

  it('refuses a range that ends before it starts, and asks nothing', async () => {
    openApp('/history');
    await region('Decisions');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-30' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-20' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'To: must be on or after the start date',
    );
    expect(screen.getByLabelText('To')).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-30' } });
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    await waitFor(() => expect(rows()[0]).toHaveTextContent('30 Oct 2026'));
  });

  it('tells an empty history from one that could not be loaded', async () => {
    store.state.decisions = [];
    openApp('/history');
    expect(await screen.findByText('No decisions recorded yet.')).toBeInTheDocument();
  });

  it('says that the history could not be loaded', async () => {
    server.use(http.get(api('/decisions'), () => fail('ERR-SYS-01')));
    openApp('/history');
    expect(await screen.findByText('The decision history could not be loaded')).toBeInTheDocument();
    expect(screen.queryByText('No decisions recorded yet.')).not.toBeInTheDocument();
  });
});

describe('One entry (FR-72)', () => {
  const edited = fixtures.decisions.find((d) => d.station_id === 'ST015' && d.was_edited)!;

  it('shows what changed, the edits, the risks and the cost, then goes back to its row', async () => {
    const { user, router } = openApp('/history?q=ST015');
    await region('Decisions');
    await waitFor(() => expect(rows()).toHaveLength(1));
    await user.click(within(rows()[0]!).getByRole('link'));
    const panel = await screen.findByRole('dialog', { name: 'Approved: ST015 Mornag Plain' });
    expect(router.state.location.pathname).toBe(`/history/${edited.entry_id}`);
    expect(within(panel).getByRole('row', { name: /^Tanker/ })).toHaveTextContent(
      'T-05T-06Changed',
    );
    expect(panel).toHaveTextContent('Moved ST015 to tanker T-06.');
    expect(panel).toHaveTextContent('This change makes ST015 arrive 101 min later than planned.');
    expect(panel).toHaveTextContent('$360.90');
    expect(panel).toHaveTextContent('+$8.60');
    expect(panel).toHaveTextContent('No note.');
    expect(within(panel).queryByRole('button', { name: /edit|delete/i })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(router.state.location.pathname + router.state.location.search).toBe('/history?q=ST015');
    expect(within(rows()[0]!).getByRole('link')).toHaveFocus();
    expect(sent).toEqual([]);
  });

  it('a whole plan lists its trips, with the deliveries that were rejected', async () => {
    const plan = fixtures.decisions.find((d) => d.scope === 'plan')!;
    const trip = {
      tanker_id: 'T-05',
      tanker_capacity_l: 20000,
      trip_no: 2,
      driver_id: 'D-05',
      driver_name: 'Hedi K.',
      warehouse_id: 'WH-MOR',
      warehouse_name: 'Mornag Depot',
      est_departure: '2026-10-30T08:00:00Z',
      est_return: '2026-10-30T10:00:00Z',
      km: 31.2,
      minutes: 120,
      litres: 3600,
      cost_usd: 41.5,
      stops: [
        {
          stop_id: 'S-08',
          stop_order: 1,
          quantities: [{ fuel_type_id: 'DIESEL', fuel_name: 'Diesel', litres: 3600 }],
          station_id: 'ST015',
          station_name: 'Mornag Plain',
          est_arrival: '2026-10-30T09:30:00Z',
          decision_status: 'rejected',
        },
      ],
    };
    server.use(
      http.get(api('/decisions/:id'), () =>
        json({
          ...plan,
          final_version: {
            plan_id: plan.plan_id,
            routes: 1,
            stops: 1,
            total_km: 31.2,
            total_minutes: 120,
            total_litres: 3600,
            total_cost_usd: 41.5,
            manager_name: 'Sara M.',
            trips: [trip],
          },
        }),
      ),
    );
    openApp(`/history/${plan.entry_id}`);
    const panel = await screen.findByRole('dialog', { name: `Whole plan ${plan.decision}` });
    expect(within(panel).getByText('Trips of the final version (1)')).toBeInTheDocument();
    expect(panel).toHaveTextContent('T-05 · trip 2 · Hedi K.');
    expect(panel).toHaveTextContent('ST015 Mornag Plain · rejected');
  });

  it('an unknown entry says so', async () => {
    openApp('/history/not-an-entry');
    expect(await screen.findByText("We couldn't find this decision.")).toBeInTheDocument();
  });

  it('an entry that could not be loaded can be tried again', async () => {
    server.use(http.get(api('/decisions/:id'), () => fail('ERR-SYS-01')));
    const { user } = openApp(`/history/${edited.entry_id}`);
    expect(await screen.findByText('This entry could not be loaded')).toBeInTheDocument();
    server.resetHandlers();
    await user.click(button('Try again'));
    expect(await screen.findByText('Moved ST015 to tanker T-06.')).toBeInTheDocument();
  });
});
