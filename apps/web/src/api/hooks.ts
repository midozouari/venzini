// TanStack Query hooks: server data lives only in the query cache (SDD 5.2.3).
import {
  DecisionEntry,
  DecisionList,
  Forecast,
  ForecastTotals,
  Limits,
  LoginResponse,
  MeResponse,
  Network,
  PlanDecisionResponse,
  PlanView,
  Reference,
  Resources,
  SaveResourcesResponse,
  Station,
  StationList,
  StopDecisionResponse,
  Trip,
  TripList,
  User,
  UserList,
  type CreateStationRequest,
  type CreateUserRequest,
  type EditRequest,
  type LoginRequest,
  type PlanDecisionRequest,
  type SaveResourcesRequest,
  type StopDecisionRequest,
  type UpdateStationRequest,
  type UpdateTripRequest,
  type UpdateUserRequest,
} from '@venzini/contracts';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ApiError, markSession, request, TIMEOUT_CODE, UNREACHABLE_CODE } from './client';

export const keys = {
  me: ['me'] as const,
  reference: ['reference'] as const,
  network: (day: string) => ['network', day] as const,
  plan: (day: string) => ['plan', day] as const,
  stations: ['stations'] as const,
  forecast: (station: string, fuel: string) => ['forecast', station, fuel] as const,
  totals: (level: string, fuel: string) => ['totals', level, fuel] as const,
  resources: (day: string) => ['resources', day] as const,
  trips: (day: string) => ['trips', day] as const,
  limits: (planId: string, stopId: string, fuel: string) =>
    ['limits', planId, stopId, fuel] as const,
  decisions: (query: string) => ['decisions', query] as const,
  decision: (id: string) => ['decisions', 'entry', id] as const,
  users: ['users'] as const,
};

/** ERR-API-03 asks for a reload; the page has just done it. */
export const PLAN_RELOADED_MESSAGE =
  'This plan changed since you opened it. The latest version is now shown.';

/**
 * After a refused change, loads again what the page shows when it may be out of date. Someone else changed
 * or removed it (409, 404): the new version is on the screen before the message is. The answer never came:
 * the change may have been saved all the same, and the message does not wait for the check.
 */
async function reloadIfOutdated(e: unknown, reload: () => Promise<unknown>) {
  if (!(e instanceof ApiError)) return;
  if (e.status === 409 || e.status === 404) await reload();
  else if (e.code === TIMEOUT_CODE || e.code === UNREACHABLE_CODE) void reload();
}

/** Treats 404 ERR-API-01 as "nothing yet" for reads that may legitimately be empty. */
async function orNull<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      const me = await request('GET', '/me', { schema: MeResponse });
      markSession(me.user.id);
      return me;
    },
    retry: false,
    staleTime: Infinity,
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: LoginRequest) =>
      request('POST', '/auth/login', { body, schema: LoginResponse }),
    onSuccess: async (res) => {
      markSession(res.user.id);
      await qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      try {
        await request('POST', '/auth/logout');
      } catch (e) {
        // No session any more: the user is logged out, which is what they asked for.
        if (!(e instanceof ApiError && e.status === 401)) throw e;
      }
    },
    onSuccess: () => {
      markSession(null);
      qc.clear();
    },
  });
}

/** API-P1: fuel types, warehouses and regions, cached for 10 minutes (SDD 5.6.4). */
export function useReference() {
  return useQuery({
    queryKey: keys.reference,
    queryFn: () => request('GET', '/reference', { schema: Reference }),
    staleTime: 10 * 60_000,
  });
}

/** The fuel types in their order on the screen; none while they load. */
export function useFuelTypes() {
  const fuels = useReference().data?.fuel_types ?? [];
  return [...fuels].sort((a, b) => a.display_order - b.display_order);
}

export function useFuelName() {
  const fuels = useReference().data?.fuel_types ?? [];
  return (id: string) => fuels.find((f) => f.fuel_type_id === id)?.name ?? id;
}

export function useWarehouseName() {
  const warehouses = useReference().data?.warehouses ?? [];
  return (id: string) => warehouses.find((w) => w.warehouse_id === id)?.name ?? id;
}

export function useNetwork(day: string) {
  return useQuery({
    queryKey: keys.network(day),
    queryFn: () => request('GET', `/network?day=${day}`, { schema: Network }),
  });
}

/** API-P2: the current plan of a day, or null when none exists yet. */
export function usePlanOfDay(day: string, enabled = true) {
  return useQuery({
    queryKey: keys.plan(day),
    enabled,
    queryFn: () => orNull(() => request('GET', `/plans?day=${day}`, { schema: PlanView })),
  });
}

/** API-05: station records, for the station picker (manager, admin). */
export function useStations() {
  return useQuery({
    queryKey: keys.stations,
    queryFn: () => request('GET', '/stations?page_size=200', { schema: StationList }),
    staleTime: 5 * 60_000,
  });
}

/** API-10: the 7-day forecast of a station and fuel; null when none can be shown. */
export function useForecast(station: string | null, fuel: string | null) {
  return useQuery({
    queryKey: keys.forecast(station ?? '', fuel ?? ''),
    enabled: !!station && !!fuel,
    queryFn: () =>
      orNull(() =>
        request('GET', `/forecasts?station=${station}&fuel=${fuel}`, { schema: Forecast }),
      ),
  });
}

const totalsQuery = (level: 'network' | 'warehouse', fuel: string | null) => ({
  queryKey: keys.totals(level, fuel ?? ''),
  enabled: !!fuel,
  queryFn: () =>
    request('GET', `/forecasts/totals?level=${level}&fuel=${fuel}`, { schema: ForecastTotals }),
});

/** API-19: network or per-warehouse totals (D-17: dispatchers read warehouse level only). */
export function useTotals(level: 'network' | 'warehouse', fuel: string | null) {
  return useQuery(totalsQuery(level, fuel));
}

/** The day from which the hours to stockout are counted: the first day of the forecasts. */
export function useFirstForecastDay() {
  const fuel = useReference().data?.fuel_types[0]?.fuel_type_id ?? null;
  return useQuery({
    ...totalsQuery('network', fuel),
    select: (totals) => totals.groups[0]?.days[0]?.date ?? null,
  });
}

/** API-06: the day's resources; null when none are uploaded (FR-13). */
export function useResources(day: string) {
  return useQuery({
    queryKey: keys.resources(day),
    queryFn: () => orNull(() => request('GET', `/resources/${day}`, { schema: Resources })),
  });
}

/** API-07: saves a new version of the day's resources. */
export function useSaveResources(day: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SaveResourcesRequest) =>
      request('PUT', `/resources/${day}`, { body, schema: SaveResourcesResponse }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.resources(day) }),
        qc.invalidateQueries({ queryKey: keys.network(day) }),
        // The current plan says that its resources changed (FR-11).
        qc.invalidateQueries({ queryKey: keys.plan(day) }),
      ]);
    },
    // The day was decided meanwhile, or the answer was lost: show it as it is now.
    onError: (e) =>
      reloadIfOutdated(e, () => qc.invalidateQueries({ queryKey: keys.resources(day) })),
  });
}

/** API-P3: trips of a day. */
export function useTrips(day: string) {
  return useQuery({
    queryKey: keys.trips(day),
    queryFn: () => request('GET', `/trips?day=${day}`, { schema: TripList }),
  });
}

/** API-08: records departure or return times, or cancels a planned trip. */
export function useUpdateTrip(day: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ routeId, body }: { routeId: string; body: UpdateTripRequest }) =>
      request('PATCH', `/trips/${routeId}`, { body, schema: Trip }),
    onSuccess: async () => {
      // Open trips also change the warnings on the resources of later days.
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.trips(day) }),
        qc.invalidateQueries({ queryKey: ['resources'] }),
      ]);
    },
    onError: (e) => reloadIfOutdated(e, () => qc.invalidateQueries({ queryKey: keys.trips(day) })),
  });
}

/** API-11: generates the optimal plan of a day (UC-05). */
export function useGeneratePlan(day: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => request('POST', '/plans', { body: { delivery_day: day }, schema: PlanView }),
    onSuccess: async (view) => {
      qc.setQueryData(keys.plan(day), view);
      await qc.invalidateQueries({ queryKey: keys.network(day) });
    },
    onError: (e) => afterPlanError(qc, day, e),
  });
}

/** ERR-API-03 says "reload the page": once the latest plan is on the screen, the message says that instead. */
async function afterPlanError(qc: QueryClient, day: string, e: unknown) {
  await reloadIfOutdated(e, () => afterDecision(qc, day));
  const reloaded = qc.getQueryState(keys.plan(day))?.status === 'success';
  if (e instanceof ApiError && e.code === 'ERR-API-03' && reloaded)
    e.message = PLAN_RELOADED_MESSAGE;
}

/**
 * API-13: one edit of the plan (reorder, move, quantity, reset). The answer replaces the plan;
 * the screen shows the new order meanwhile from the mutation's variables (SDD 5.5).
 */
export function useEditPlan(day: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ planId, edit }: { planId: string; edit: EditRequest }) =>
      request('POST', `/plans/${planId}/edits`, { body: edit, schema: PlanView }),
    onSuccess: async (view) => {
      qc.setQueryData(keys.plan(day), view);
      // The plan status of the network page: read again when that page opens.
      await qc.invalidateQueries({ queryKey: keys.network(day), refetchType: 'none' });
    },
    onError: (e) => afterPlanError(qc, day, e),
  });
}

/** API-14: the maximum quantity of a stop and fuel, with its binding limit (FR-75). */
export function useLimits(planId: string, stopId: string, fuel: string) {
  return useQuery({
    queryKey: keys.limits(planId, stopId, fuel),
    queryFn: () =>
      request('GET', `/plans/${planId}/limits?stop=${stopId}&fuel=${fuel}`, { schema: Limits }),
  });
}

/** Everything a decision changes: the plan, the network status, the locked day and its trips. */
async function afterDecision(qc: QueryClient, day: string) {
  await Promise.all([
    qc.invalidateQueries({ queryKey: keys.plan(day) }),
    qc.invalidateQueries({ queryKey: keys.network(day) }),
    qc.invalidateQueries({ queryKey: keys.resources(day) }),
    qc.invalidateQueries({ queryKey: keys.trips(day) }),
    qc.invalidateQueries({ queryKey: ['decisions'] }),
  ]);
}

/** API-15: approves or rejects one recommended action (FR-69, FR-82). */
export function useStopDecision(day: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      planId,
      stopId,
      body,
    }: {
      planId: string;
      stopId: string;
      body: StopDecisionRequest;
    }) =>
      request('POST', `/plans/${planId}/stops/${stopId}/decision`, {
        body,
        schema: StopDecisionResponse,
      }),
    onSuccess: () => afterDecision(qc, day),
    onError: (e) => afterPlanError(qc, day, e),
  });
}

/** API-16: approves or rejects every pending action at once (FR-80). */
export function usePlanDecision(day: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ planId, body }: { planId: string; body: PlanDecisionRequest }) =>
      request('POST', `/plans/${planId}/decision`, { body, schema: PlanDecisionResponse }),
    onSuccess: () => afterDecision(qc, day),
    onError: (e) => afterPlanError(qc, day, e),
  });
}

/** API-17: one page of the decision history, newest first (FR-73). `query` is a URL query string. */
export function useDecisions(query: string, enabled = true) {
  return useQuery({
    queryKey: keys.decisions(query),
    enabled,
    queryFn: () => request('GET', `/decisions?${query}`, { schema: DecisionList }),
    placeholderData: (previous) => previous,
  });
}

/** API-18: one full decision log entry; null when the ID is unknown. */
export function useDecision(id: string | undefined) {
  return useQuery({
    queryKey: keys.decision(id ?? ''),
    enabled: !!id,
    queryFn: () => orNull(() => request('GET', `/decisions/${id}`, { schema: DecisionEntry })),
  });
}

/** API-04: every user account (admin). */
export function useUsers() {
  return useQuery({
    queryKey: keys.users,
    queryFn: () => request('GET', '/users?page_size=200', { schema: UserList }),
  });
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateUserRequest) => request('POST', '/users', { body, schema: User }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.users }),
  });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateUserRequest }) =>
      request('PATCH', `/users/${id}`, { body, schema: User }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.users }),
  });
}

/** Station records feed the map and the station pickers, so every change reloads both. */
async function afterStationChange(qc: QueryClient) {
  await Promise.all([
    qc.invalidateQueries({ queryKey: keys.stations }),
    qc.invalidateQueries({ queryKey: ['network'] }),
  ]);
}

export function useCreateStation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStationRequest) =>
      request('POST', '/stations', { body, schema: Station }),
    onSuccess: () => afterStationChange(qc),
  });
}

export function useUpdateStation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateStationRequest }) =>
      request('PATCH', `/stations/${id}`, { body, schema: Station }),
    onSuccess: () => afterStationChange(qc),
  });
}
