// UI-06 Review and approve (UC-07): what each decision sends, what it changes, and what blocks it.
import { screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { setForced } from '@/mocks/dev';
import { api, fail, json } from '@/mocks/http';
import { server } from '@/mocks/node';
import { store } from '@/mocks/store';
import { DEMO_DAY, dialog, openApp, mockApi } from '@/test/app';

const sent = mockApi();

/** Makes the plan of the day in the planner, overloads T-02 if the test needs it, and opens Approvals. */
async function openApprovals({ overload = false } = {}) {
  const app = openApp('/approvals');
  await screen.findByText('No plan to review for 03 Nov 2026');
  await app.user.click(screen.getByRole('link', { name: 'Open the planner' }));
  await app.user.click(await screen.findByRole('button', { name: 'Generate plan' }));
  await screen.findByRole('region', { name: 'Routes' });
  if (overload) {
    await app.user.click(button('Move Westside Terminal (ST012) to another tanker'));
    await app.user.click(
      (await dialog(/^Move ST012/)).getByRole('button', { name: 'Move to T-02' }),
    );
    await screen.findByText('Approval is blocked.');
  }
  await app.user.click(screen.getByRole('link', { name: 'Go to approvals' }));
  await screen.findByText('Recommendations require manager approval');
  sent.length = 0;
  return app;
}
const row = (station: string) =>
  within(screen.getByRole('listitem', { name: new RegExp(`\\(${station}\\)$`) }));
const act = (station: string, what: 'Approve' | 'Reject') =>
  row(station).getByRole('button', { name: new RegExp(`^${what} ?${station}$`) });
const button = (name: string) => screen.getByRole('button', { name });

describe('One delivery (FR-69, FR-82)', () => {
  it('Approve sends the version seen, marks the delivery and keeps the others pending', async () => {
    const { user } = await openApprovals();
    expect(screen.getByText(/17 recommended actions .* 17 pending/)).toBeInTheDocument();
    await user.click(act('ST012', 'Approve'));
    expect(await screen.findByText('ST012 approved.')).toBeInTheDocument();
    expect(sent).toEqual([
      expect.objectContaining({
        path: expect.stringMatching(/^\/plans\/.+\/stops\/.+\/decision$/),
        body: { decision: 'approve', expected_version: 1 },
      }),
    ]);
    expect(row('ST012').getByText('Approved')).toBeInTheDocument();
    expect(row('ST012').queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
    expect(screen.getByText(/16 pending/)).toBeInTheDocument();
    await user.click(button('Dismiss'));
    expect(screen.queryByText('ST012 approved.')).not.toBeInTheDocument();
  });

  it('Reject asks first, sends the note, and says what the new plan changed (FR-82)', async () => {
    const { user } = await openApprovals();
    await user.click(act('ST014', 'Reject'));
    const box = await dialog('Reject ST014 Harbor Road?');
    expect(
      box.getByText(/ST014 is high risk: rejecting it leaves it unserved on 03 Nov 2026/),
    ).toBeInTheDocument();
    await user.type(box.getByLabelText('Note (optional)'), '  Closed for works ');
    await user.click(box.getByRole('button', { name: 'Reject ST014' }));
    expect(
      await screen.findByText(/ST014 is not dispatched \(high risk\).*ST019 is now served/),
    ).toBeInTheDocument();
    expect(sent.map((s) => s.body)).toEqual([
      { decision: 'reject', expected_version: 1, note: 'Closed for works' },
    ]);
    expect(row('ST019').getByText('Pending')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Not served today' })).toHaveTextContent(
      'ST014: Not dispatched: the manager rejected this delivery.',
    );
  });

  it('names an approved delivery that the new plan no longer serves', async () => {
    const { user } = await openApprovals();
    server.use(
      http.post(api('/plans/:id/stops/:stop/decision'), ({ params }) =>
        json({
          stop: { stop_id: String(params.stop), decision_status: 'rejected' },
          plan: { plan_id: String(params.id), status: 'partly_decided', version: 1 },
          replan: {
            previous_plan_id: String(params.id),
            not_dispatched: { station_id: 'ST014', risk_level: 'high' },
            kept_approved: ['S-1'],
            returned_to_pending: [],
            newly_served: ['ST019', 'ST020'],
            no_longer_served: [{ station_id: 'ST005', risk_level: 'medium' }],
          },
          log_entry_ids: [crypto.randomUUID()],
        }),
      ),
    );
    await user.click(act('ST014', 'Reject'));
    await user.click((await dialog(/^Reject ST014/)).getByRole('button', { name: 'Reject ST014' }));
    expect(
      await screen.findByText(/ST019, ST020 are now served\. 1 approval kept, 0 returned/),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'No longer served' })).toHaveTextContent(
      'ST005 was approved, but the new plan no longer serves it.',
    );
  });

  it('a refused rejection stays in the dialog with the note', async () => {
    const { user } = await openApprovals();
    setForced('ERR-VAL-04', true);
    await user.click(act('ST014', 'Reject'));
    const box = await dialog(/^Reject ST014/);
    await user.type(box.getByLabelText('Note (optional)'), 'Closed');
    await user.click(box.getByRole('button', { name: 'Reject ST014' }));
    expect(await box.findByRole('alert')).toHaveTextContent(
      'The plan for 03 Nov 2026 is already decided. This data can no longer be changed.',
    );
    expect(box.getByLabelText('Note (optional)')).toHaveValue('Closed');
    await user.click(box.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(act('ST014', 'Reject')).toBeEnabled();
  });

  it('someone else changed the plan: the message says so, and nothing is approved (NFR-26)', async () => {
    const { user } = await openApprovals();
    store.state.plans.get(DEMO_DAY)!.current.view.plan.version = 5;
    await user.click(act('ST012', 'Approve'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This plan changed since you opened it. The latest version is now shown.',
    );
    expect(row('ST012').getByText('Pending')).toBeInTheDocument();
    expect(screen.getByText(/version 5/)).toBeInTheDocument();
  });

  it('Details opens the reason of a delivery, and Adjust leads to it in the planner (FR-81)', async () => {
    const { user, router } = await openApprovals();
    const stop = store.state.plans
      .get(DEMO_DAY)!
      .current.view.routes.flatMap((r) => r.stops)
      .find((s) => s.station_id === 'ST005')!;
    expect(screen.queryByText(stop.reason)).not.toBeInTheDocument();
    await user.click(row('ST005').getByRole('button', { name: /Details/ }));
    expect(screen.getByText(stop.reason)).toBeInTheDocument();
    await user.click(row('ST005').getByRole('link', { name: /Adjust/ }));
    expect(await screen.findByRole('region', { name: 'Routes' })).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search).toBe(
      '/planner?station=ST005',
    );
  });
});

describe('The whole plan (FR-80, BR-30)', () => {
  it('Approve all asks first, then decides the day and leads to the trips', async () => {
    const { user } = await openApprovals();
    await user.click(button('Approve all'));
    const box = await dialog('Approve all 17 pending actions?');
    expect(sent).toEqual([]);
    await user.click(box.getByRole('button', { name: 'Approve all' }));
    expect(
      await screen.findByText(/Plan for 03 Nov 2026 decided: 17 actions approved/),
    ).toBeInTheDocument();
    expect(sent.map((s) => s.body)).toEqual([{ decision: 'approve_all', expected_version: 1 }]);
    expect(screen.queryByRole('button', { name: 'Approve all' })).not.toBeInTheDocument();
    expect(await screen.findByText('Plan decided')).toBeInTheDocument();
    await user.click(button('Dismiss'));
    expect(screen.getByText(/The resources of the day are locked/)).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Go to trips' }));
    expect(
      await screen.findByText('Plan for 03 Nov 2026 decided: 6 trips to record.'),
    ).toBeInTheDocument();
  });

  it('Reject all warns that it cannot be undone; Back sends nothing', async () => {
    const { user } = await openApprovals();
    await user.click(button('Reject all'));
    let box = await dialog('Reject all 17 pending actions?');
    expect(box.getByText(/This cannot be undone/)).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent).toEqual([]);

    await user.click(button('Reject all'));
    box = await dialog('Reject all 17 pending actions?');
    await user.click(box.getByRole('button', { name: 'Reject all' }));
    expect(
      await screen.findByText('Plan for 03 Nov 2026 decided: 17 actions rejected.'),
    ).toBeInTheDocument();
    // Nothing is dispatched, so there is no trip to record.
    expect(screen.queryByRole('link', { name: 'Go to trips' })).not.toBeInTheDocument();
  });

  it('a refused Approve all closes the question and says why', async () => {
    const { user } = await openApprovals();
    setForced('ERR-VAL-04', true);
    await user.click(button('Approve all'));
    await user.click((await dialog(/^Approve all/)).getByRole('button', { name: 'Approve all' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/already decided/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(/17 pending/)).toBeInTheDocument();
  });

  it('an overload blocks Approve all and the tanker, never the other tankers (FR-77)', async () => {
    const { user, router } = await openApprovals({ overload: true });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Approval is blocked. Tanker T-02 is overloaded: 34,000 L on a 32,000 L tanker.',
    );
    expect(button('Approve all')).toBeDisabled();
    expect(button('Reject all')).toBeEnabled();
    expect(act('ST012', 'Approve')).toBeDisabled();
    expect(screen.getAllByText('Approve is off: T-02 is overloaded.').length).toBeGreaterThan(0);
    expect(act('ST014', 'Approve')).toBeEnabled();
    await user.click(screen.getByRole('link', { name: 'Fix in the planner' }));
    expect(router.state.location.search).toMatch(/^\?station=ST\d{3}$/);
  });
});

it('offers to try again when the plan could not be loaded', async () => {
  server.use(http.get(api('/plans'), () => fail('ERR-SYS-01')));
  openApp('/approvals');
  expect(await screen.findByText('The plan could not be loaded')).toBeInTheDocument();
  expect(button('Try again')).toBeInTheDocument();
});
