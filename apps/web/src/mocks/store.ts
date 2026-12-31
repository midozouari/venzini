// In-memory state of the mock API (SDD 7.1): filled from the fixtures at start, changed by what
// the user does, and reset when the page reloads (AC-21). Nothing is saved.
import type {
  DecisionEntry,
  Limits,
  PlanView,
  Resources,
  Role,
  Station,
  Trip,
} from '@venzini/contracts';
import { DEMO_PASSWORD } from '@venzini/sample-data';
import { nowMs, resetClock } from './clock';
import { fixtures, history } from './fixtures';

/** The failed logins of one typed login (NFR-21). */
export interface LoginTries {
  locked_until: number | null;
  failures: number[];
}

export interface UserRecord extends LoginTries {
  id: string;
  full_name: string;
  login: string;
  role: Role;
  status: 'active' | 'inactive';
  created_at: string;
  password: string;
}

export interface PlanRecord {
  view: PlanView;
  limits: Record<string, Limits>;
}

export interface EditRecord {
  edit_id: string;
  kind: 'reorder' | 'move' | 'quantity' | 'reset';
  at: string;
  summary: string;
  /** The litres a quantity edit set: the next edit of the same fuel replaces it. Never sent. */
  quantityOf?: { station: string; fuel: string };
}

export interface DayPlan {
  /** The plan shown for the day. */
  current: PlanRecord;
  /** The optimal plan the current one is compared with (FR-43, FR-60). */
  baseline: PlanRecord;
  /** True while the current plan is the untouched fixture optimal plan: scripted edits apply. */
  scriptBase: boolean;
  /** Re-plans of SDD 7.2 already used (each applies once). */
  usedReplans: Set<string>;
  /** Stations rejected so far today. */
  rejected: Set<string>;
  /** Edits since the baseline (FR-72 "edits performed"). */
  edits: EditRecord[];
}

export const clone = <T>(v: T): T => structuredClone(v);

/** The days with resources, and the days of the decision history: each a locked copy of 01 Nov, as in the seed. */
function initialResources(): Record<string, Resources> {
  const all: Record<string, Resources> = clone(fixtures.resources);
  const copied = fixtures.trips[0]!.delivery_day;
  for (const day of history.resources) all[day.delivery_day] = { ...clone(all[copied]!), ...day };
  return all;
}

function initialState() {
  return {
    sessionUserId: null as string | null,
    /** Logins that name no account, in lower case: they lock too (SEQ-01). */
    unknownLogins: new Map<string, LoginTries>(),
    users: fixtures.users.map<UserRecord>((u) => ({
      id: u.id,
      full_name: u.full_name,
      login: u.login,
      role: u.role,
      status: u.status,
      created_at: u.created_at,
      password: DEMO_PASSWORD,
      locked_until: u.locked_for_min === null ? null : nowMs() + u.locked_for_min * 60_000,
      failures: [],
    })),
    stations: clone(fixtures.stations) as Station[],
    resources: initialResources(),
    trips: clone([
      ...fixtures.trips,
      ...history.trips.flatMap(({ listed, ...trip }) => (listed ? [trip] : [])),
    ]) as Trip[],
    decisions: clone(fixtures.decisions) as DecisionEntry[],
    plans: new Map<string, DayPlan>(),
    /** Every plan generated in the session, by ID (API-12). */
    planArchive: new Map<string, PlanView>(),
    counters: { plan: 2212, rv: 193, edit: 1, stop: 100 },
  };
}

type State = ReturnType<typeof initialState>;

class Store {
  state: State = initialState();

  /** Back to the fixtures, as after a reload; the developer toolbar may keep the session. */
  reset({ keepSession = false }: { keepSession?: boolean } = {}): void {
    const session = this.state.sessionUserId;
    resetClock();
    this.state = initialState();
    if (keepSession) this.state.sessionUserId = session;
  }

  currentUser(): UserRecord | null {
    const id = this.state.sessionUserId;
    const user = id ? this.state.users.find((u) => u.id === id) : undefined;
    return user && user.status === 'active' ? user : null;
  }

  unknownLogin(login: string): LoginTries {
    const key = login.toLowerCase();
    const known = this.state.unknownLogins.get(key) ?? { locked_until: null, failures: [] };
    this.state.unknownLogins.set(key, known);
    return known;
  }

  /** The day whose plan of now has this ID. */
  findPlan(planId: string): { day: string; dp: DayPlan; cur: PlanView } | null {
    for (const [day, dp] of this.state.plans) {
      const cur = dp.current.view;
      if (cur.plan.plan_id === planId) return { day, dp, cur };
    }
    return null;
  }

  nextPlanId(): string {
    return `PL-${this.state.counters.plan++}`;
  }

  nextEditId(): string {
    return `E-${String(this.state.counters.edit++).padStart(3, '0')}`;
  }

  nextResourceVersionId(): string {
    return `RV-${String(this.state.counters.rv++).padStart(4, '0')}`;
  }

  archive(view: PlanView): void {
    this.state.planArchive.set(view.plan.plan_id, clone(view));
  }
}

export const store = new Store();
