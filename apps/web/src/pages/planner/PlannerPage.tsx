// UI-05 Delivery planner (UC-05, UC-06; FR-36 to FR-66, FR-75 to FR-77). Left: route cards and
// stop lists, where every edit happens. Right: the route map card, the centerpiece, with the impact
// of the changes under it. The browser never computes a business value: during an edit it only
// shows the new order and greys the numbers until the server answers (SDD 5.5).
import {
  formatMessage,
  type EditRequest,
  type Network,
  type PlanRisk,
  type PlanView,
  type Route,
} from '@venzini/contracts';
import type { Map as LeafletMap } from 'leaflet';
import {
  CalendarCheck,
  Check,
  ClipboardList,
  Loader2,
  RefreshCw,
  ShieldAlert,
  TriangleAlert,
  X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useEditPlan, useGeneratePlan, useNetwork, usePlanOfDay } from '@/api/hooks';
import { loadState } from '@/api/load-state';
import { ContentArea } from '@/app/Shell';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Panel } from '@/components/ui/panel';
import { EmptyState, LoadFailed, Skeleton } from '@/components/ui/states';
import {
  findStation,
  highlightOf,
  overloads,
  previewEdit,
  type Highlight,
} from '@/features/planner/edit';
import {
  LegendEntry,
  LegendMarker,
  TilesFailedNote,
  ZoomButtons,
} from '@/features/network/MapControls';
import { MoveDialog, QuantityDialog } from '@/features/planner/EditDialogs';
import { ImpactBar, ResetButton } from '@/features/planner/ImpactBar';
import { RouteSwatch, UnservedList } from '@/features/planner/parts';
import { HoursCountedFrom, PlanNoteButton } from '@/features/planner/PlanNotes';
import { RouteList } from '@/features/planner/RouteList';
import { formatDay } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useDayStore } from '@/stores/day';

// The map library loads beside the page, not in it (NFR-02): the card shows its cream base meanwhile.
const PlanMap = lazy(() =>
  import('@/features/planner/PlanMap').then((m) => ({ default: m.PlanMap })),
);

export function PlannerPage() {
  const day = useDayStore((s) => s.day);
  const plan = usePlanOfDay(day);
  const network = useNetwork(day);
  const generate = useGeneratePlan(day);

  const load = loadState([plan, network]);
  if (load === 'loading')
    return (
      <main className="absolute inset-0 grid grid-cols-[400px_minmax(0,1fr)] gap-[var(--vz-gap)] pb-[var(--vz-gap)] pl-[var(--vz-safe-left)] pr-[var(--vz-gap)] pt-[var(--vz-safe-top)]">
        <Skeleton className="rounded-panel" />
        <Skeleton className="rounded-panel" />
      </main>
    );

  if (load === 'failed' || !network.data)
    return (
      <ContentArea>
        <LoadFailed
          icon={ClipboardList}
          title="The plan could not be loaded"
          queries={[plan, network]}
        />
      </ContentArea>
    );

  if (!plan.data)
    return (
      <ContentArea>
        <Panel className="mx-auto mt-10 w-[560px] animate-in fade-in-0 duration-200">
          <EmptyState
            icon={ClipboardList}
            title={`No plan for ${formatDay(day)} yet`}
            action={
              <Button size="lg" onClick={() => generate.mutate()} disabled={generate.isPending}>
                {generate.isPending ? (
                  <>
                    <Loader2 aria-hidden className="animate-spin" /> Calculating the plan…
                  </>
                ) : (
                  'Generate plan'
                )}
              </Button>
            }
          >
            Venzini plans the deliveries of the day from the forecasts, the resources and the
            warehouse stock, using every available tanker.
          </EmptyState>
          {generate.error ? (
            <p role="alert" className="-mt-4 px-8 pb-8 text-center text-body font-medium text-ink">
              {generate.error.message}
            </p>
          ) : null}
        </Panel>
      </ContentArea>
    );

  return <Planner key={day} day={day} view={plan.data} network={network.data} />;
}

type Notice = { tone: 'alert' | 'status'; text: string };

/** The station chosen on the page; "Adjust" on Approvals and "Open in planner" on the network name one (FR-81). */
function useSelectedStation() {
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<string | null>(params.get('station'));
  const stationParam = params.get('station');
  const [seenParam, setSeenParam] = useState(stationParam);
  if (stationParam !== seenParam) {
    setSeenParam(stationParam);
    if (stationParam) setSelected(stationParam);
  }
  const select = (id: string | null) => {
    setSelected(id);
    if (stationParam)
      setParams(
        (p) => {
          p.delete('station');
          return p;
        },
        { replace: true },
      );
  };

  return [selected, select] as const;
}

function Planner({ day, view: base, network }: { day: string; view: PlanView; network: Network }) {
  const edit = useEditPlan(day);
  const generate = useGeneratePlan(day);
  const [selected, select] = useSelectedStation();
  const [riskId, setRiskId] = useState<string | null>(null);
  // The dialogs remember the station: an edit, also someone else's, gives the stops new IDs.
  const [moving, setMoving] = useState<string | null>(null);
  const [quantity, setQuantity] = useState<{ station: string; fuel: string } | null>(null);
  const [quantityError, setQuantityError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const pending = edit.isPending;
  const view = pending && edit.variables ? previewEdit(base, edit.variables.edit) : base;
  const readOnly = base.plan.status === 'decided';
  const risk = view.risks.find((r) => r.risk_id === riskId) ?? null;
  const highlight = highlightOf(risk);
  const blocking = overloads(view)[0];
  const movingStop = stationStop(base, moving);
  const quantityStop = stationStop(base, quantity?.station);

  const run = (e: EditRequest, after?: () => void) => {
    if (pending) return;
    setNotice(null);
    setRiskId(null);
    edit.mutate(
      { planId: base.plan.plan_id, edit: { ...e, expected_version: base.plan.version } },
      {
        onSuccess: () => after?.(),
        onError: (err) => {
          if (e.kind === 'quantity') setQuantityError(err.message);
          // A quantity's message is in its dialog, unless the new plan has no such stop any more.
          setNotice({ tone: 'alert', text: err.message });
        },
      },
    );
  };

  const replan = () => {
    setNotice(null);
    generate.mutate(undefined, {
      onSuccess: () => setNotice({ tone: 'status', text: 'New optimal plan made.' }),
      onError: (e) => setNotice({ tone: 'alert', text: e.message }),
    });
  };

  return (
    <main className="absolute inset-0 grid grid-cols-[400px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] gap-[var(--vz-gap)] pb-[var(--vz-gap)] pl-[var(--vz-safe-left)] pr-[var(--vz-gap)] pt-[var(--vz-safe-top)]">
      {/* Left: where every edit happens. */}
      <Panel
        role="region"
        aria-label="Routes"
        className="flex min-h-0 flex-col overflow-hidden animate-in fade-in-0 slide-in-from-left-2 duration-300"
      >
        <RoutesHeader
          base={base}
          view={view}
          pending={pending}
          onReset={() => run({ kind: 'reset', expected_version: base.plan.version })}
        />
        <RouteMessages
          plan={base.plan}
          notice={quantityStop ? null : notice}
          onDismiss={() => setNotice(null)}
          replanning={generate.isPending}
          onReplan={replan}
        />
        <div className="min-h-0 flex-1 overflow-auto px-4 pb-4 pt-3">
          <RouteList
            view={view}
            readOnly={readOnly}
            pending={pending}
            selected={selected}
            highlight={highlight}
            actions={{
              onSelect: select,
              onEdit: (e) => run(e),
              onRefused: (warehouse) =>
                setNotice({ tone: 'alert', text: formatMessage('WARN-EDIT-01', { warehouse }) }),
              onMoveTo: (stop) => setMoving(stop.station_id),
              onQuantity: (stop, fuel) => {
                setQuantityError(null);
                setQuantity({ station: stop.station_id, fuel });
              },
            }}
          />
        </div>
        <UnservedList
          view={view}
          selected={selected}
          className="max-h-[42%] shrink-0 overflow-auto border-t border-line bg-panel px-4 pb-3 pt-2.5"
        />
      </Panel>

      {/* Right: the map card, the centerpiece. */}
      <div className="flex min-h-0 flex-col gap-[var(--vz-gap)]">
        {blocking ? (
          <BlockedNote risk={blocking} onShow={() => setRiskId(blocking.risk_id)} />
        ) : null}

        <MapCard
          view={view}
          network={network}
          highlight={highlight}
          selected={selected}
          onSelect={select}
        />
      </div>

      {/* Bottom bar across both columns: the impact of the changes (SDD UI-05). */}
      <div className="col-span-2">
        <ImpactBar
          view={view}
          pending={pending}
          highlighted={riskId}
          onHighlight={(r: PlanRisk | null) => setRiskId(r?.risk_id ?? null)}
        />
      </div>

      {movingStop ? (
        <MoveDialog
          view={base}
          key={movingStop.stop_id}
          stop={movingStop}
          onClose={() => setMoving(null)}
          onMove={(e) => {
            setMoving(null);
            run(e);
          }}
        />
      ) : null}
      {quantity && quantityStop ? (
        <QuantityDialog
          view={base}
          stop={quantityStop}
          fuel={quantity.fuel}
          saving={pending}
          error={quantityError}
          onClose={() => {
            setQuantity(null);
            setNotice(null);
          }}
          onSave={(e) => {
            setQuantityError(null);
            run(e, () => {
              setQuantity(null);
              setNotice({
                tone: 'status',
                text: `New optimal plan made with the changed quantity for ${quantity.station}.`,
              });
            });
          }}
        />
      ) : null}
    </main>
  );
}

const stationStop = (view: PlanView, stationId: string | null | undefined) =>
  stationId ? findStation(view, stationId)?.stop : undefined;

/** `base` is the plan the server sent, `view` the same one with the edit still on its way. */
function RoutesHeader({
  base,
  view,
  pending,
  onReset,
}: {
  base: PlanView;
  view: PlanView;
  pending: boolean;
  onReset: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
      <div>
        {/* The notes take no height of their own: the route list needs it to drag a delivery. */}
        <div className="flex items-baseline gap-3">
          <h2 className="text-section text-ink">Routes</h2>
          <PlanNoteButton view={base} />
        </div>
        <p className="text-caption text-muted">
          {view.routes.length} routes · {view.routes.reduce((sum, r) => sum + r.stops.length, 0)}{' '}
          stops · version {base.plan.version}
        </p>
        <HoursCountedFrom day={base.plan.delivery_day} />
      </div>
      {base.plan.status === 'decided' ? null : (
        <ResetButton
          disabled={(base.plan.kind === 'optimal' && !base.comparison) || pending}
          onReset={onReset}
        />
      )}
    </div>
  );
}

/** Why the plan is locked, that it is out of date, and what the last change did. */
function RouteMessages({
  plan,
  notice,
  onDismiss,
  replanning,
  onReplan,
}: {
  plan: PlanView['plan'];
  notice: Notice | null;
  onDismiss: () => void;
  replanning: boolean;
  onReplan: () => void;
}) {
  const readOnly = plan.status === 'decided';
  return (
    <div className="flex flex-col gap-2 px-4 empty:hidden">
      {readOnly ? (
        <Callout icon={CalendarCheck} tone="strong">
          {formatMessage('ERR-VAL-04', { day: formatDay(plan.delivery_day) })}
        </Callout>
      ) : null}
      {plan.resources_changed && !readOnly ? (
        <Callout icon={RefreshCw} title="The resources changed after this plan was made.">
          {/* Once a delivery is decided, a new plan is refused (SM-01): no button. */}
          {plan.status !== 'partly_decided' ? (
            <Button
              variant="secondary"
              size="sm"
              className="mt-2"
              disabled={replanning}
              onClick={onReplan}
            >
              {replanning ? 'Calculating the plan…' : 'Make a new plan'}
            </Button>
          ) : null}
        </Callout>
      ) : null}
      {notice ? <NoticeBox notice={notice} onDismiss={onDismiss} /> : null}
    </div>
  );
}

/** What the last change did, or why it was refused. */
function NoticeBox({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
  const Icon = notice.tone === 'alert' ? TriangleAlert : Check;
  return (
    <div
      role={notice.tone}
      className="flex items-start gap-3 rounded-panel border border-navy-900/30 bg-note-strong px-4 py-3 text-body text-ink animate-in fade-in-0 duration-200"
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 flex-1">{notice.text}</p>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="rounded-control p-0.5 text-muted hover:text-ink"
      >
        <X aria-hidden className="size-4" />
      </button>
    </div>
  );
}

/** An overload blocks the approval (FR-77): which one, and how to fix it. */
function BlockedNote({ risk, onShow }: { risk: PlanRisk; onShow: () => void }) {
  return (
    <div
      role="alert"
      className="flex shrink-0 items-center gap-3 rounded-panel border border-navy-900/30 bg-note-strong px-5 py-2.5 text-body text-ink shadow-float animate-in fade-in-0 slide-in-from-top-1 duration-200"
    >
      <ShieldAlert aria-hidden className="size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p>
          <span className="font-semibold">Approval is blocked.</span> {risk.reason}
        </p>
        <p className="text-caption text-muted">
          Fix it: move a station back or to another tanker, lower a quantity, or reset.
        </p>
      </div>
      <Button variant="secondary" size="sm" onClick={onShow}>
        Show on map
      </Button>
    </div>
  );
}

/** The route map with its tanker filter (FR-54), legend and zoom. */
function MapCard({
  view,
  network,
  highlight,
  selected,
  onSelect,
}: {
  view: PlanView;
  network: Network;
  highlight: Highlight | null;
  selected: string | null;
  onSelect: (stationId: string) => void;
}) {
  const [tanker, setTanker] = useState<string | null>(null);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [map, setMap] = useState<LeafletMap | null>(null);
  const onTilesFailed = useCallback(() => setTilesFailed(true), []);
  return (
    <Panel
      role="region"
      aria-label="Route map"
      className="relative isolate min-h-0 flex-1 overflow-hidden animate-in fade-in-0 duration-300"
    >
      <Suspense fallback={<div className="h-full w-full bg-cream" />}>
        <PlanMap
          view={view}
          network={network}
          tanker={tanker}
          highlight={highlight}
          selected={selected}
          onSelect={onSelect}
          onTilesFailed={onTilesFailed}
          onReady={setMap}
        />
      </Suspense>
      <TankerFilter routes={view.routes} tanker={tanker} onChange={setTanker} />
      <div className="absolute bottom-4 left-4 z-[1000] flex items-end gap-3">
        <div
          aria-label="Map legend"
          className="flex items-center gap-4 rounded-control border border-line bg-panel px-4 py-2 text-caption text-ink shadow-panel"
        >
          <LegendMarker level="high" label="High" />
          <LegendMarker level="medium" label="Medium" />
          <LegendMarker level="low" label="Low" />
          <LegendEntry label="Warehouse">
            <span className="vz-legend-square" />
          </LegendEntry>
          <LegendEntry label="Not served">
            <span className="vz-unserved size-[18px] border-[1.5px]">
              <X aria-hidden className="size-2.5" />
            </span>
          </LegendEntry>
          <ZoomButtons map={map} className="pl-3" />
        </div>
        {tilesFailed ? <TilesFailedNote /> : null}
      </div>
    </Panel>
  );
}

function TankerFilter({
  routes,
  tanker,
  onChange,
}: {
  routes: Route[];
  tanker: string | null;
  onChange: (tanker: string | null) => void;
}) {
  const tankers = [...new Map(routes.map((r) => [r.tanker_id, r])).values()];
  return (
    <div
      role="radiogroup"
      aria-label="Show routes"
      className="absolute left-4 top-4 z-[1000] flex items-center gap-1 rounded-control border border-line bg-panel p-1 shadow-panel"
    >
      {[null, ...tankers.map((r) => r.tanker_id)].map((t) => {
        const route = tankers.find((r) => r.tanker_id === t);
        return (
          <button
            key={t ?? 'all'}
            type="button"
            role="radio"
            aria-checked={tanker === t}
            onClick={() => onChange(t)}
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-caption font-semibold transition-colors duration-150',
              tanker === t ? 'bg-navy-900 text-panel' : 'text-ink hover:bg-navy-tint',
            )}
          >
            {route ? <RouteSwatch route={route} className="w-3.5" /> : null}
            {t ?? 'All routes'}
          </button>
        );
      })}
    </div>
  );
}
