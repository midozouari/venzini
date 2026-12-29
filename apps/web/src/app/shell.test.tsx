// The shell, the guards and the session (UC-01, FR-01 to FR-04, NFR-22): who sees which screens, and how a
// session ends.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, fail } from '@/mocks/http';
import { server } from '@/mocks/node';
import { store } from '@/mocks/store';
import { dialog, openApp, mockApi } from '@/test/app';

const sent = mockApi();
const MINUTE = 60_000;

const menu = async () =>
  within(await screen.findByRole('navigation', { name: 'Main' }))
    .getAllByRole('link')
    .map((l) => l.textContent)
    .filter(Boolean);

describe('What each role sees (FR-02 to FR-04, SDD 6.1.1)', () => {
  it.each([
    [
      'sara.m',
      '/network',
      'Operations manager',
      ['Network', 'Forecasts', 'Delivery plan', 'Approvals'],
    ],
    ['karim.b', '/resources', 'Dispatcher', ['Resources', 'Trips', 'Warehouse forecast']],
    ['nadia.a', '/admin/users', 'System admin', ['Users', 'Stations', 'Decision history']],
  ])('%s starts at %s with the menu of the role', async (login, home, role, entries) => {
    const { router } = openApp('/', login);
    const shown = await menu();
    expect(shown).toEqual(expect.arrayContaining(entries));
    await waitFor(() => expect(router.state.location.pathname).toBe(home));
    expect(screen.getByRole('banner')).toHaveTextContent(role);
    expect(shown.includes('Users')).toBe(login === 'nadia.a');
  });

  it.each(['/planner', '/approvals', '/network', '/admin/users', '/admin/stations'])(
    'the dispatcher cannot open %s, and is led back (ERR-AUTH-04)',
    async (path) => {
      openApp(path, 'karim.b');
      expect(await screen.findByText("You don't have access to this page.")).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Go to my home page' })).toHaveAttribute(
        'href',
        '/resources',
      );
    },
  );

  it('/admin leads each role to its own page', async () => {
    const { router } = openApp('/admin', 'sara.m');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/stations'));
  });

  it('an unknown address says so', async () => {
    openApp('/no-such-page');
    expect(await screen.findByText("We couldn't find this page.")).toBeInTheDocument();
  });
});

describe('The session (FR-01, NFR-22)', () => {
  it('without one, the login page comes first and remembers the address', async () => {
    const { router } = openApp('/forecast?station=ST005', null);
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?next=%2Fforecast%3Fstation%3DST005');
    expect(screen.queryByText(/session has expired/)).not.toBeInTheDocument();
  });

  it('Log out ends it on the server and shows the login page', async () => {
    const { user, router } = openApp('/network');
    await user.click(await screen.findByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(store.state.sessionUserId).toBeNull();
  });

  it('a log out that failed says that the user is still logged in', async () => {
    const { user, router } = openApp('/network');
    server.use(http.post(api('/auth/logout'), () => fail('ERR-SYS-01')));
    await user.click(await screen.findByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^You are still logged in\./);
    expect(router.state.location.pathname).toBe('/network');
  });

  it('ended on the server: the next answer leads to the login page, which says why (ERR-AUTH-05)', async () => {
    const { user, router } = openApp('/network');
    await screen.findByRole('list', { name: 'Stockout alerts' });
    store.state.sessionUserId = null;
    await user.click(screen.getByRole('button', { name: 'Next day' }));
    expect(
      await screen.findByText('Your session has expired. Please log in again.'),
    ).toBeInTheDocument();
    expect(router.state.location.search).toContain('next=%2Fnetwork');
  });

  it('says that Venzini could not be opened when the first answer fails, and tries again', async () => {
    server.use(http.get(api('/me'), () => fail('ERR-SYS-01')));
    const { user } = openApp('/network');
    expect(await screen.findByText('Venzini could not be opened')).toBeInTheDocument();
    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  });
});

describe('Idle for 30 minutes (NFR-22, SRS 14.3)', () => {
  afterEach(() => vi.useRealTimers());

  /** The clock and the 5-second check of the watcher are the test's; the requests stay real. */
  async function openIdle() {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const app = openApp('/history');
    await screen.findByRole('region', { name: 'Decisions' });
    sent.length = 0;
    const idle = (minutes: number) => act(() => vi.advanceTimersByTime(minutes * MINUTE));
    return { ...app, idle };
  }

  it('warns 2 minutes before the end, and Stay signed in starts again', async () => {
    const { idle } = await openIdle();
    idle(27);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    idle(1.1);
    const box = await dialog('Are you still there?');
    fireEvent.click(box.getByRole('button', { name: 'Stay signed in' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    idle(27);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Decisions' })).toBeInTheDocument();
  });

  it('a key or a click counts as activity', async () => {
    const { idle } = await openIdle();
    idle(20);
    fireEvent.keyDown(window, { key: 'a' });
    idle(20);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('at the limit it logs out, also on the server, and says why', async () => {
    const { idle, router } = await openIdle();
    idle(30.1);
    expect(
      await screen.findByText('Your session has expired. Please log in again.'),
    ).toBeInTheDocument();
    expect(sent).toEqual([expect.objectContaining({ path: '/auth/logout' })]);
    expect(store.state.sessionUserId).toBeNull();
    expect(router.state.location.search).toContain('next=%2Fhistory');
    expect(screen.queryByRole('region', { name: 'Decisions' })).not.toBeInTheDocument();
  });
});
