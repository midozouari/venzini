// UI-05 Delivery planner (UC-05, UC-06): what the manager sees, what each edit sends, and what a refusal shows.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, fail } from '@/mocks/http';
import { server } from '@/mocks/node';
import { store } from '@/mocks/store';
import { dialog, openApp, region, mockApi } from '@/test/app';

const sent = mockApi();

const OVERLOAD =
  'Tanker T-02 is overloaded: 34,000 L on a 32,000 L tanker. Remove 2,000 L before approving.';

/** The planner with the optimal plan of the demo day. */
async function openPlan(path = '/planner') {
  const app = openApp(path);
  await app.user.click(await screen.findByRole('button', { name: 'Generate plan' }));
  await region('Routes');
  return app;
}
const card = (tanker: string, route: string) =>
  screen.getByRole('listitem', { name: `${tanker}, route ${route}` });
const stopsOf = (tanker: string) =>
  within(screen.getByRole('list', { name: `Stops of ${tanker}` })).getAllByRole('listitem');
const impact = () => screen.getByRole('region', { name: 'Impact of your changes' });
const edits = () => sent.filter((s) => s.path.endsWith('/edits')).map((s) => s.body);
const button = (name: string | RegExp) => screen.getByRole('button', { name });

async function overload(user: Awaited<ReturnType<typeof openPlan>>['user']) {
  await user.click(button('Move Westside Terminal (ST012) to another tanker'));
  await user.click((await dialog(/^Move ST012/)).getByRole('button', { name: 'Move to T-02' }));
  await screen.findByText('Approval is blocked.');
}

describe('Generating the plan (UC-05)', () => {
  it('makes the plan of the day and shows its cost, routes and unserved stations (FR-36, FR-38)', async () => {
    await openPlan();
    expect(sent).toEqual([
      { method: 'POST', path: '/plans', body: { delivery_day: '2026-11-03' } },
    ]);
    expect(impact()).toHaveTextContent('Optimal plan, no changes');
    expect(impact()).toHaveTextContent('No risk: this is the optimal plan.');
    expect(screen.getByRole('region', { name: 'Not served today' })).toHaveTextContent(
      'ST019 is not served today: the delivery needs 11,700 L, but the tankers of WH-RIV have at most 11,500 L left.',
    );
    expect(button('Reset to optimal')).toBeDisabled();
  });

  it('says why no plan can be made (ERR-PLAN-01)', async () => {
    const day = store.state.resources['2026-11-03']!;
    day.drivers = day.drivers.map((d) => ({ ...d, available: false }));
    const { user } = openApp('/planner');
    await user.click(await screen.findByRole('button', { name: 'Generate plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No plan can be made: no drivers for 03 Nov 2026.',
    );
    expect(screen.queryByRole('region', { name: 'Routes' })).not.toBeInTheDocument();
  });

  it('offers to try again when the plan could not be loaded', async () => {
    server.use(http.get(api('/plans'), () => fail('ERR-SYS-01'), { once: true }));
    const { user } = openApp('/planner');
    expect(await screen.findByText('The plan could not be loaded')).toBeInTheDocument();
    await user.click(button('Try again'));
    expect(await screen.findByText('No plan for 03 Nov 2026 yet')).toBeInTheDocument();
  });
});

describe('Editing the route (UC-06)', () => {
  it('Move down sends the new position, and the bar says the change has no risk (FR-55, FR-66)', async () => {
    const { user } = await openPlan();
    await user.click(button('Move Westside Terminal (ST012) down'));
    await waitFor(() =>
      expect(impact()).toHaveTextContent(
        'No risk: this change keeps all deliveries on time and within limits.',
      ),
    );
    expect(edits()).toEqual([expect.objectContaining({ kind: 'reorder', position: 2 })]);
    const [first, second] = stopsOf('T-01');
    expect(first).toHaveTextContent('ST014');
    expect(second).toHaveTextContent('ST012');
    expect(button('Move Harbor Road (ST014) up')).toBeDisabled();
    expect(button('Move Westside Terminal (ST012) down')).toBeDisabled();
  });

  it('shows the new order at once and holds back the numbers until the answer (SDD 5.5)', async () => {
    const { user } = await openPlan();
    let answer = () => {};
    const waiting = new Promise<void>((done) => (answer = done));
    server.use(
      http.post(api('/plans/:id/edits'), async () => {
        await waiting;
        return undefined;
      }),
    );
    await user.click(button('Move Westside Terminal (ST012) down'));
    expect(await screen.findByText('Recalculating…')).toBeInTheDocument();
    expect(impact()).toHaveAttribute('aria-busy', 'true');
    expect(stopsOf('T-01')[0]).toHaveTextContent('ST014');
    // A second edit waits for the first: nothing more is sent.
    await user.click(button('Move Westside Terminal (ST012) up'));
    answer();
    await waitFor(() => expect(impact()).toHaveAttribute('aria-busy', 'false'));
    expect(edits()).toHaveLength(1);
  });

  it('offers only tankers of the same warehouse, and an overload blocks the approval (WARN-EDIT-01, FR-77)', async () => {
    const { user } = await openPlan();
    await user.click(button('Move Westside Terminal (ST012) to another tanker'));
    const move = await dialog('Move ST012 to another tanker');
    expect(move.getAllByRole('radio')).toHaveLength(1);
    expect(move.getByRole('radio', { name: /T-02/ })).toBeChecked();
    const places = move.getByLabelText('Position');
    expect(within(places).getAllByRole('option').at(-1)).toHaveTextContent('(last)');
    await user.click(move.getByRole('button', { name: 'Move to T-02' }));

    expect(
      (await screen.findByText('Approval is blocked.')).closest('[role=alert]'),
    ).toHaveTextContent(OVERLOAD);
    expect(edits()).toEqual([expect.objectContaining({ kind: 'move', to_route_id: 'R-02' })]);
    expect(card('T-02', 'R-02')).toHaveTextContent('Overloaded');
    expect(impact()).toHaveTextContent('+$4.65 (+3.6%)');
    expect(impact()).toHaveTextContent('Blocks approval.');
  });

  it('Back in the move dialog changes nothing', async () => {
    const { user } = await openPlan();
    await user.click(button('Move Westside Terminal (ST012) to another tanker'));
    await user.click((await dialog(/^Move ST012/)).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(edits()).toEqual([]);
  });

  it('a chosen risk is marked, and chosen again it is not (FR-65)', async () => {
    const { user } = await openPlan();
    await overload(user);
    const risk = within(impact()).getByRole('button', { name: /T-02 is overloaded/ });
    await user.click(button('Show on map'));
    expect(risk).toHaveAttribute('aria-pressed', 'true');
    await user.click(risk);
    expect(risk).toHaveAttribute('aria-pressed', 'false');
  });

  it('Reset asks first, then brings the optimal plan back (FR-60)', async () => {
    const { user } = await openPlan();
    await overload(user);
    await user.click(button('Reset to optimal'));
    await user.click(
      (await dialog('Reset to the optimal plan?')).getByRole('button', { name: 'Keep my changes' }),
    );
    expect(edits()).toHaveLength(1);
    await user.click(await screen.findByRole('button', { name: 'Reset to optimal' }));
    await user.click(
      (await dialog('Reset to the optimal plan?')).getByRole('button', {
        name: 'Reset to optimal',
      }),
    );
    await waitFor(() => expect(impact()).toHaveTextContent('Optimal plan, no changes'));
    expect(edits()[1]).toEqual(expect.objectContaining({ kind: 'reset' }));
    expect(screen.queryByText('Approval is blocked.')).not.toBeInTheDocument();
  });

  it('a refused edit puts the old order back and says why, until it is dismissed', async () => {
    const { user } = await openPlan();
    server.use(http.post(api('/plans/:id/edits'), () => fail('ERR-SYS-01')));
    await user.click(button('Move Westside Terminal (ST012) down'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "The change couldn't be calculated and was undone. Please try again.",
    );
    expect(stopsOf('T-01')[0]).toHaveTextContent('ST012');
    await user.click(button('Dismiss'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('someone else changed the plan: the newest version is shown, and said (ERR-API-03, NFR-26)', async () => {
    const { user } = await openPlan();
    store.state.plans.get('2026-11-03')!.current.view.plan.version = 7;
    await user.click(button('Move Westside Terminal (ST012) down'));
    expect(
      await screen.findByText(
        'This plan changed since you opened it. The latest version is now shown.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Routes' })).toHaveTextContent('version 7');
  });
});

describe('Dragging a stop (FR-55, FR-56)', () => {
  /** jsdom has no layout, so the test places the cards: each tanker's card is 100 pixels high, in order. */
  async function drag(name: string, onto: HTMLElement) {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const cards = screen.getAllByRole('listitem', { name: /^T-\d+, route/ });
      const at = cards.findIndex((c) => c === this);
      return at < 0 ? new DOMRect(0, -500, 10, 10) : new DOMRect(0, at * 100, 300, 90);
    });
    const y = onto.getBoundingClientRect().y + 45;
    const pointer = { isPrimary: true, button: 0, clientX: 20 };
    fireEvent.pointerDown(button(name), { ...pointer, clientY: 10 });
    fireEvent.pointerMove(document, { ...pointer, clientY: 30 });
    await screen.findByText(/Westside Terminal · ST012/, { selector: '.shadow-dialog *' });
    fireEvent.pointerMove(document, { ...pointer, clientY: y });
    await waitFor(() => expect(onto).toHaveClass(/opacity-50|bg-navy-tint/));
    fireEvent.pointerUp(document, { ...pointer, clientY: y });
    // After a drop, @dnd-kit/core stops every click on the page for 50 ms: the next test would lose its first one.
    await act(() => new Promise((done) => setTimeout(done, 100)));
  }
  afterEach(() => vi.restoreAllMocks());

  const HANDLE = 'Drag Westside Terminal (ST012) to reorder or move it';

  it('onto a tanker of the same warehouse moves it to the end of that route', async () => {
    await openPlan();
    await drag(HANDLE, card('T-02', 'R-02'));
    await screen.findByText('Approval is blocked.');
    expect(edits()).toEqual([expect.objectContaining({ kind: 'move', to_route_id: 'R-02' })]);
  });

  it('onto a tanker of another warehouse is refused and sends nothing (WARN-EDIT-01)', async () => {
    await openPlan();
    await drag(HANDLE, card('T-03', 'R-03'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This tanker loads at another warehouse. Stations can only move between tankers of WH-RIV.',
    );
    expect(edits()).toEqual([]);
  });
});

describe('The route map (FR-45 to FR-54, FR-65)', () => {
  const stops = () => screen.findAllByTitle(/^Stop \d+ of T-\d+: /);

  it('has a numbered marker with the risk in words for each stop, and one for a station left out', async () => {
    await openPlan();
    expect(await stops()).toHaveLength(17);
    expect(
      screen.getByTitle('Stop 1 of T-01: Westside Terminal (ST012), medium risk'),
    ).toBeInTheDocument();
    expect(screen.getByTitle(/\(ST019\), not served today, /)).toBeInTheDocument();
  });

  it('shows one tanker on demand (FR-54)', async () => {
    const { user } = await openPlan();
    await stops();
    await user.click(screen.getByRole('radio', { name: 'T-01' }));
    expect(await stops()).toHaveLength(2);
    expect(screen.queryByTitle(/not served today/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'All routes' }));
    expect(await stops()).toHaveLength(17);
  });

  it('a click on a stop opens the station in its route card', async () => {
    await openPlan();
    await stops();
    fireEvent.click(screen.getByTitle(/\(ST005\)/));
    expect(await screen.findByRole('button', { name: /Borj Louzir · ST005/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('a chosen risk stands out and the other routes step back', async () => {
    const { user } = await openPlan();
    await stops();
    await overload(user);
    await user.click(button('Show on map'));
    const marker = (title: RegExp) => screen.getByTitle(title).querySelector('.vz-stop');
    await waitFor(() => expect(marker(/\(ST012\)/)).not.toHaveClass('vz-stop--dim'));
    expect(marker(/\(ST005\)/)).toHaveClass('vz-stop--dim');
  });
});

describe('Changing a quantity (FR-58, FR-59, FR-75, FR-76)', () => {
  async function openQuantity() {
    const app = await openPlan();
    await app.user.click(button(/Westside Terminal · ST012/));
    await app.user.click(button(/Edit quantity ?of Petrol 95 for ST012/));
    const box = await dialog('Petrol 95 for ST012');
    await box.findByText(/Max for this stop: 6,400 L/);
    return { ...app, box, litres: box.getByLabelText('Litres') };
  }

  it('refuses an empty, wrong or too large quantity before it is sent (ERR-VAL-05a)', async () => {
    const { user, box, litres } = await openQuantity();
    const save = box.getByRole('button', { name: 'Save quantity' });
    expect(save).toBeDisabled(); // nothing changed yet
    for (const [typed, message] of [
      ['7000', 'This quantity exceeds the space left on tanker T-01. Enter 6,400 L or less.'],
      ['12.5', 'Litres: must be a whole number, 0 or more.'],
    ] as const) {
      await user.clear(litres);
      expect(box.getByRole('alert')).toHaveTextContent('Litres is required.');
      await user.type(litres, typed);
      expect(box.getByRole('alert')).toHaveTextContent(message);
      expect(save).toBeDisabled();
    }
    expect(edits()).toEqual([]);
  });

  it('saves an allowed quantity and shows the new plan', async () => {
    const { user, box, litres } = await openQuantity();
    await user.clear(litres);
    await user.type(litres, '6,400');
    await user.click(box.getByRole('button', { name: 'Save quantity' }));
    expect(
      await screen.findByText('New optimal plan made with the changed quantity for ST012.'),
    ).toBeInTheDocument();
    expect(edits()).toEqual([
      expect.objectContaining({ kind: 'quantity', fuel_type_id: 'P95', litres: 6400 }),
    ]);
    expect(card('T-01', 'R-01')).toHaveTextContent('Petrol 95 6,400 L');
  });

  it('keeps the dialog open with the message when the server refuses', async () => {
    const { user, box, litres } = await openQuantity();
    server.use(http.post(api('/plans/:id/edits'), () => fail('ERR-SYS-01')));
    await user.clear(litres);
    await user.type(litres, '5000');
    await user.click(box.getByRole('button', { name: 'Save quantity' }));
    expect(await box.findByRole('alert')).toHaveTextContent(
      "The change couldn't be calculated and was undone. Please try again.",
    );
    expect(litres).toHaveValue('5000');
    await user.click(box.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('asks to confirm that the route changes are replaced (FR-59)', async () => {
    const { user } = await openPlan();
    await user.click(button('Move Westside Terminal (ST012) down'));
    await waitFor(() => expect(edits()).toHaveLength(1));
    await user.click(button(/Westside Terminal · ST012/));
    await user.click(button(/Edit quantity ?of Petrol 95 for ST012/));
    const box = await dialog('Petrol 95 for ST012');
    await user.clear(box.getByLabelText('Litres'));
    await user.type(box.getByLabelText('Litres'), '5000');
    const save = box.getByRole('button', { name: 'Save quantity' });
    expect(save).toBeDisabled();
    await user.click(box.getByRole('checkbox', { name: /Replace my route changes/ }));
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(edits()[1]).toEqual(expect.objectContaining({ confirm_replace_route_edits: true }));
  });
});

describe('The state of the day', () => {
  it('"Good to know" lists what is missing, for example a station without data (P8-T2)', async () => {
    const { user } = await openPlan();
    await user.click(button('Good to know (1)'));
    const box = await dialog('Good to know about this plan');
    expect(box.getByText('Data unavailable for ST017: no tank level.')).toBeInTheDocument();
  });

  it('?station= opens the station with its reason; choosing it again closes it (FR-50, FR-81)', async () => {
    const { user, router } = await openPlan('/planner?station=ST005');
    const row = button(/Borj Louzir · ST005/);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(row.closest('li')).toHaveTextContent(/Priority \d+/);
    await user.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(router.state.location.search).toBe('');
  });

  it('a decided plan is read-only (ERR-VAL-04, BR-30)', async () => {
    const { user, router } = await openPlan();
    await act(() => router.navigate('/approvals'));
    await user.click(await screen.findByRole('button', { name: 'Approve all' }));
    await user.click((await dialog(/^Approve all/)).getByRole('button', { name: 'Approve all' }));
    await screen.findByText(/actions approved/);
    await act(() => router.navigate('/planner'));
    expect(
      await screen.findByText(
        'The plan for 03 Nov 2026 is already decided. This data can no longer be changed.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Drag|Move) / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset to optimal' })).not.toBeInTheDocument();
  });

  it('offers a new plan when the resources changed (FR-11)', async () => {
    const { user } = await openPlan();
    store.state.resources['2026-11-03']!.resource_version_id = 'RV-0999';
    await user.click(button('Move Westside Terminal (ST012) down'));
    await user.click(await screen.findByRole('button', { name: 'Make a new plan' }));
    expect(await screen.findByText('New optimal plan made.')).toBeInTheDocument();
    expect(
      screen.queryByText('The resources changed after this plan was made.'),
    ).not.toBeInTheDocument();
    expect(sent.filter((s) => s.path === '/plans')).toHaveLength(2);
  });
});
