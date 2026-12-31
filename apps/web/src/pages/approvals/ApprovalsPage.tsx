// UI-06 Review and approve (UC-07; FR-67 to FR-71, FR-77, FR-80 to FR-82). Every recommended action
// is decided knowingly: Approve (primary), Reject with ✕ (secondary, never red) and Adjust (opens
// the planner on the station). Approve all and Reject all ask for confirmation. An overload
// (RISK-01) blocks approval, and the screen says why and how to fix it.
import type { PlanRisk, PlanView, Route, Stop, StopDecisionResponse } from '@venzini/contracts';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ClipboardList,
  Info,
  ShieldAlert,
  SlidersHorizontal,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { usePlanDecision, usePlanOfDay, useStopDecision } from '@/api/hooks';
import { loadState } from '@/api/load-state';
import { ContentArea } from '@/app/Shell';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import {
  Dialog,
  DialogActions,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Panel } from '@/components/ui/panel';
import { RiskBadge } from '@/components/ui/risk-badge';
import { EmptyState, LoadFailed, Skeleton } from '@/components/ui/states';
import { findStop, overloads, routeKey } from '@/features/planner/edit';
import {
  DecisionChip,
  LitresLine,
  RouteSwatch,
  UncertainMark,
  UnservedList,
} from '@/features/planner/parts';
import { HoursCountedFrom, PlanNoteList } from '@/features/planner/PlanNotes';
import { formatDay, formatHours, formatTime, lowerFirst } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useDayStore } from '@/stores/day';

type Lost = NonNullable<StopDecisionResponse['replan']>['no_longer_served'];
type Result = {
  tone: 'status' | 'alert';
  text: string;
  trips?: boolean;
  /** Approved deliveries that the plan made after a rejection no longer has. */
  lost?: Lost;
};

export function ApprovalsPage() {
  const day = useDayStore((s) => s.day);
  const plan = usePlanOfDay(day);

  return (
    <ContentArea>
      {plan.isPending ? (
        <div className="flex flex-col gap-[var(--vz-gap)]">
          <Skeleton className="h-24 rounded-panel" />
          <Skeleton className="h-[420px] rounded-panel" />
        </div>
      ) : loadState([plan]) === 'failed' ? (
        <LoadFailed icon={ClipboardList} title="The plan could not be loaded" queries={[plan]} />
      ) : !plan.data ? (
        <Panel className="mx-auto mt-10 w-[540px] animate-in fade-in-0 duration-200">
          <EmptyState
            icon={ClipboardList}
            title={`No plan to review for ${formatDay(day)}`}
            action={
              <Button asChild>
                <Link to="/planner">
                  Open the planner <ArrowRight aria-hidden />
                </Link>
              </Button>
            }
          >
            Generate the day's plan in the planner first.
          </EmptyState>
        </Panel>
      ) : (
        <Approvals key={day} day={day} view={plan.data} />
      )}
    </ContentArea>
  );
}

/** The decisions being sent, their results, and the dialog that is open. */
function useDecisions(day: string, view: PlanView) {
  const stopDecision = useStopDecision(day);
  const planDecision = usePlanDecision(day);
  const [outcome, setResult] = useState<Result | null>(null);
  // The station, not the stop: a new plan gives the stops new IDs.
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [all, setAll] = useState<'approve_all' | 'reject_all' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const version = view.plan.version;
  const closeReject = () => {
    setRejecting(null);
    setRejectError(null);
  };

  const dismiss = () => {
    setResult(null);
    closeReject();
  };

  const approve = (stop: Stop) => {
    setResult(null);
    setBusy(stop.stop_id);
    stopDecision.mutate(
      {
        planId: view.plan.plan_id,
        stopId: stop.stop_id,
        body: { decision: 'approve', expected_version: version },
      },
      {
        onSuccess: (r) =>
          setResult(
            r.plan.status === 'decided'
              ? { tone: 'status', text: `Plan for ${formatDay(day)} decided.`, trips: true }
              : { tone: 'status', text: `${stop.station_id} approved.` },
          ),
        onError: (e) => setResult({ tone: 'alert', text: e.message }),
        onSettled: () => setBusy(null),
      },
    );
  };

  const reject = (stop: Stop, note: string) => {
    setResult(null);
    setRejectError(null);
    setBusy(stop.stop_id);
    stopDecision.mutate(
      {
        planId: view.plan.plan_id,
        stopId: stop.stop_id,
        body: { decision: 'reject', expected_version: version, ...(note ? { note } : {}) },
      },
      {
        onSuccess: (r) => {
          setRejecting(null);
          setResult({
            tone: 'status',
            text: `${replanSummary(r)}${r.plan.status === 'decided' ? ` Plan for ${formatDay(day)} decided.` : ''}`,
            trips: r.plan.status === 'decided',
            lost: r.replan?.no_longer_served,
          });
        },
        onError: (e) => setRejectError(e.message),
        onSettled: () => setBusy(null),
      },
    );
  };

  const decideAll = (decision: 'approve_all' | 'reject_all') => {
    setResult(null);
    planDecision.mutate(
      { planId: view.plan.plan_id, body: { decision, expected_version: version } },
      {
        onSuccess: (r) => {
          setAll(null);
          setResult({
            tone: 'status',
            text: `Plan for ${formatDay(day)} decided: ${r.decided_actions} actions ${decision === 'approve_all' ? 'approved' : 'rejected'}.`,
            trips: decision === 'approve_all',
          });
        },
        onError: (e) => {
          setAll(null);
          setResult({ tone: 'alert', text: e.message });
        },
      },
    );
  };

  const pending = view.routes
    .flatMap((r) => r.stops)
    .filter((s) => s.decision_status === 'pending');
  const rejectStop = pending.find((s) => s.station_id === rejecting);
  // The error stays in the dialog with the note, unless there is nothing to reject any more.
  const result: Result | null =
    rejectError && !rejectStop ? { tone: 'alert', text: rejectError } : outcome;

  return {
    pending,
    /** The stop being decided. */
    busy,
    working: stopDecision.isPending || planDecision.isPending,
    result,
    dismiss,
    approve,
    rejectStop,
    rejectError,
    openReject: (stop: Stop) => setRejecting(stop.station_id),
    closeReject,
    reject,
    all,
    setAll,
    decideAll,
  };
}

function Approvals({ day, view }: { day: string; view: PlanView }) {
  const decisions = useDecisions(day, view);
  const { pending, working, result, rejectStop, all, setAll } = decisions;
  const decided = view.plan.status === 'decided';
  const blocking = overloads(view)[0];

  return (
    <div className="flex flex-col gap-[var(--vz-gap)]">
      <ReviewHeader
        view={view}
        pending={pending.length}
        working={working}
        blocked={!!blocking}
        onDecideAll={setAll}
      />

      {blocking && !decided ? <OverloadNote view={view} risk={blocking} /> : null}

      {decided && !result ? (
        <Callout icon={Check} tone="strong" role="status">
          Plan for {formatDay(day)} decided. The resources of the day are locked. <TripsLink />
        </Callout>
      ) : null}
      {result ? <ResultNote result={result} onDismiss={decisions.dismiss} /> : null}

      <div className="grid grid-cols-[minmax(0,1fr)_300px] items-start gap-[var(--vz-gap)]">
        <div className="flex flex-col gap-[var(--vz-gap)]">
          {view.routes
            .filter((r) => r.stops.length > 0)
            .map((route) => (
              <RouteGroup
                key={routeKey(route)}
                route={route}
                view={view}
                decided={decided}
                busy={decisions.busy}
                working={working}
                onApprove={decisions.approve}
                onReject={decisions.openReject}
              />
            ))}
        </div>
        <Panel className="sticky top-0 flex flex-col gap-5 p-5">
          {view.unserved.length > 0 ? (
            <UnservedList view={view} />
          ) : (
            <p className="text-body text-muted">
              {view.data_unavailable.length === 0
                ? 'Every station that needs fuel is served.'
                : 'Every station that needs fuel is served, except those without data.'}
            </p>
          )}
          <PlanNoteList view={view} />
        </Panel>
      </div>

      {rejectStop ? (
        <RejectDialog
          stop={rejectStop}
          day={day}
          routeEdits={view.plan.kind === 'edited'}
          error={decisions.rejectError}
          working={working}
          onClose={decisions.closeReject}
          onReject={(note) => decisions.reject(rejectStop, note)}
        />
      ) : null}
      {all ? (
        <DecideAllDialog
          decision={all}
          count={pending.length}
          warnings={view.risks.length}
          day={day}
          working={working}
          onClose={() => setAll(null)}
          onConfirm={() => decisions.decideAll(all)}
        />
      ) : null}
    </div>
  );
}

/** What is to decide, and the two buttons that decide everything at once (FR-80). */
function ReviewHeader({
  view,
  pending,
  working,
  blocked,
  onDecideAll,
}: {
  view: PlanView;
  pending: number;
  working: boolean;
  blocked: boolean;
  onDecideAll: (decision: 'approve_all' | 'reject_all') => void;
}) {
  const { delivery_day: day, status, version } = view.plan;
  const actions = view.routes.reduce((sum, r) => sum + r.stops.length, 0);
  return (
    <Panel className="flex flex-wrap items-center gap-x-8 gap-y-4 px-6 py-5 animate-in fade-in-0 duration-200">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-body font-semibold text-ink">
          <Info aria-hidden className="size-4" />
          Recommendations require manager approval
        </p>
        <p className="mt-1 text-caption text-muted">
          {actions} recommended actions for {formatDay(day)} · {pending} pending · version {version}
        </p>
        <HoursCountedFrom day={day} />
        <p
          aria-label="Risk levels"
          className="mt-2 flex items-center gap-2 text-caption text-muted"
        >
          Risk:
          <RiskBadge level="high" />
          <RiskBadge level="medium" />
          <RiskBadge level="low" />
        </p>
      </div>
      {status !== 'decided' ? (
        <div className="flex items-center gap-3">
          <Button
            variant="secondary"
            disabled={pending === 0 || working}
            onClick={() => onDecideAll('reject_all')}
          >
            <X aria-hidden /> Reject all
          </Button>
          <Button
            disabled={pending === 0 || working || blocked}
            aria-describedby={blocked ? 'approval-blocked' : undefined}
            onClick={() => onDecideAll('approve_all')}
          >
            <Check aria-hidden /> Approve all
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}

/** Where to fix an overload: the first stop it names, or the first one of its route. */
function stationToFix(view: PlanView, risk: PlanRisk): string | undefined {
  return (
    findStop(view, risk.affected.stops[0] ?? '')?.stop.station_id ??
    view.routes.find((r) => r.route_id === risk.affected.routes[0])?.stops[0]?.station_id
  );
}

function OverloadNote({ view, risk }: { view: PlanView; risk: PlanRisk }) {
  const station = stationToFix(view, risk);
  return (
    <div
      id="approval-blocked"
      role="alert"
      className="flex items-start gap-3 rounded-panel border border-navy-900/30 bg-note-strong px-6 py-4 text-body text-ink shadow-float animate-in fade-in-0 slide-in-from-top-1 duration-200"
    >
      <ShieldAlert aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Approval is blocked. {risk.reason}</p>
        <p className="mt-0.5 text-caption text-muted">
          Approve all and the approvals on this tanker stay off until the overload is gone. Move a
          station back or to another tanker, lower a quantity, or reset to the optimal plan.
        </p>
      </div>
      <Button asChild variant="secondary" size="sm">
        <Link to={`/planner${station ? `?station=${station}` : ''}`}>
          Fix in the planner <ArrowRight aria-hidden />
        </Link>
      </Button>
    </div>
  );
}

const TripsLink = () => (
  <Link to="/resources/trips" className="font-semibold underline underline-offset-2">
    Go to trips
  </Link>
);

function ResultNote({ result, onDismiss }: { result: Result; onDismiss: () => void }) {
  const Icon = result.tone === 'alert' ? TriangleAlert : Check;
  return (
    <div
      role={result.tone}
      className="flex items-start gap-3 rounded-panel border border-navy-900/30 bg-note-strong px-6 py-4 text-body text-ink shadow-float animate-in fade-in-0 duration-200"
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        {result.text}
        {result.trips ? (
          <>
            {' '}
            <TripsLink />
          </>
        ) : null}
        {result.lost?.length ? (
          <ul aria-label="No longer served" className="mt-2 flex flex-col gap-1.5">
            {result.lost.map((l) => (
              <li key={l.station_id} className="flex items-center gap-2">
                <RiskBadge level={l.risk_level} />
                {l.station_id} was approved, but the new plan no longer serves it.
              </li>
            ))}
          </ul>
        ) : null}
      </div>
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

/** FR-82: what the rejection changed, from the server's re-plan answer. */
function replanSummary(r: StopDecisionResponse): string {
  if (!r.replan) return 'Rejected.';
  const { not_dispatched: nd, newly_served: served, kept_approved: kept } = r.replan;
  const back = r.replan.returned_to_pending.length;
  const servedText =
    served.length > 0
      ? `: ${served.join(', ')} ${served.length === 1 ? 'is' : 'are'} now served`
      : '';
  return `${nd.station_id} is not dispatched (${nd.risk_level} risk). A new optimal plan was made${servedText}. ${kept.length} ${kept.length === 1 ? 'approval' : 'approvals'} kept, ${back} returned to pending.`;
}

function RouteGroup({
  route,
  view,
  decided,
  busy,
  working,
  onApprove,
  onReject,
}: {
  route: Route;
  view: PlanView;
  decided: boolean;
  busy: string | null;
  working: boolean;
  onApprove: (s: Stop) => void;
  onReject: (s: Stop) => void;
}) {
  const blocked = overloads(view, route.route_id).length > 0;
  return (
    <Panel
      role="region"
      aria-label={`Actions of ${route.tanker_id}, route ${route.route_id}`}
      className="p-2 animate-in fade-in-0 duration-200"
    >
      <div className="flex items-center gap-3 px-4 pb-1 pt-3">
        <RouteSwatch route={route} />
        <h2 className="text-body font-semibold text-ink">{route.tanker_id}</h2>
        <p className="text-caption text-muted">
          {route.route_id}
          {route.trip_no === 2 ? ' · second trip' : ''} · {route.driver.full_name} · leaves{' '}
          {formatTime(route.est_departure)} from {route.home_warehouse_id}
        </p>
        {blocked ? <RiskBadge level="high" suffix="Overloaded" className="ml-auto" /> : null}
      </div>
      <ul className="flex flex-col">
        {route.stops.map((s) => (
          <ActionRow
            key={s.station_id}
            stop={s}
            route={route}
            view={view}
            blocked={blocked}
            decided={decided}
            busy={busy === s.stop_id}
            working={working}
            onApprove={() => onApprove(s)}
            onReject={() => onReject(s)}
          />
        ))}
      </ul>
    </Panel>
  );
}

function ActionRow({
  stop: s,
  route,
  view,
  blocked,
  decided,
  busy,
  working,
  onApprove,
  onReject,
}: {
  stop: Stop;
  route: Route;
  view: PlanView;
  blocked: boolean;
  decided: boolean;
  busy: boolean;
  working: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const isPending = s.decision_status === 'pending';

  return (
    <li
      aria-label={`${s.station_name} (${s.station_id})`}
      className="rounded-control transition-colors duration-150 hover:bg-navy-tint"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_92px_auto] items-center gap-4 px-4 py-3">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={detailsId}
            className="group flex max-w-full items-center gap-2 rounded-control text-left"
          >
            <span className="truncate text-body font-semibold text-ink">
              {s.stop_order}. {s.station_name} · {s.station_id}
            </span>
            <ChevronDown
              aria-hidden
              className={cn(
                'size-3.5 text-muted transition-transform duration-200',
                open && 'rotate-180',
              )}
            />
            <span className="sr-only">Details</span>
          </button>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted">
            <RiskBadge level={s.risk_level} className="py-0" />
            <LitresLine stop={s} className="text-ink" />
            <span>Arrives {formatTime(s.est_arrival)}</span>
            {s.uncertain ? <UncertainMark /> : null}
          </p>
        </div>
        <span className="justify-self-start">
          <DecisionChip status={s.decision_status} />
        </span>
        <div className="flex items-center justify-end gap-2">
          {isPending && !decided ? (
            <ActionButtons
              stationId={s.station_id}
              overloaded={blocked ? route.tanker_id : null}
              busy={busy}
              working={working}
              onApprove={onApprove}
              onReject={onReject}
            />
          ) : null}
        </div>
      </div>
      {isPending && blocked && !decided ? (
        <p className="-mt-2 px-4 pb-3 text-right text-caption font-medium text-ink">
          Approve is off: {route.tanker_id} is overloaded.
        </p>
      ) : null}
      {open ? <ActionDetails id={detailsId} stop={s} view={view} /> : null}
    </li>
  );
}

/** Adjust, Reject and Approve of one action; `overloaded` names the tanker that blocks the approval. */
function ActionButtons({
  stationId,
  overloaded,
  busy,
  working,
  onApprove,
  onReject,
}: {
  stationId: string;
  overloaded: string | null;
  busy: boolean;
  working: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  return (
    <>
      <Button asChild variant="quiet" size="sm">
        <Link to={`/planner?station=${stationId}`}>
          <SlidersHorizontal aria-hidden /> Adjust
          <span className="sr-only"> {stationId}</span>
        </Link>
      </Button>
      <Button variant="secondary" size="sm" disabled={working} onClick={onReject}>
        <X aria-hidden /> Reject<span className="sr-only"> {stationId}</span>
      </Button>
      <Button
        size="sm"
        disabled={working || !!overloaded}
        title={overloaded ? `Blocked: ${overloaded} is overloaded` : undefined}
        onClick={onApprove}
      >
        <Check aria-hidden />
        {busy ? 'Saving…' : 'Approve'}
        <span className="sr-only"> {stationId}</span>
      </Button>
    </>
  );
}

function ActionDetails({ id, stop: s, view }: { id: string; stop: Stop; view: PlanView }) {
  const fallback = view.fallback_forecast.find((f) => f.station_id === s.station_id);
  return (
    <div
      id={id}
      className="mx-4 mb-3 rounded-control bg-cream px-4 py-3 text-caption text-ink animate-in fade-in-0 slide-in-from-top-1 duration-200"
    >
      <p>{s.reason}</p>
      <p className="mt-1 text-muted">
        Priority {s.priority_rank} · stockout in {lowerFirst(formatHours(s.hours_to_stockout))}
        {s.wait_min > 0 ? ` · waits ${s.wait_min} min for the station to open` : ''}
        {fallback ? ` · forecast confidence ${fallback.confidence}%` : ''}
      </p>
    </div>
  );
}

function RejectDialog({
  stop,
  day,
  routeEdits,
  error,
  working,
  onClose,
  onReject,
}: {
  stop: Stop;
  day: string;
  /** The plan has reorders or moves, which the new plan does not keep. */
  routeEdits: boolean;
  error: string | null;
  working: boolean;
  onClose: () => void;
  onReject: (note: string) => void;
}) {
  const [note, setNote] = useState('');
  return (
    <Dialog open onOpenChange={(o) => !o && !working && onClose()}>
      <DialogContent className="w-[500px]">
        <DialogTitle>
          Reject {stop.station_id} {stop.station_name}?
        </DialogTitle>
        <DialogDescription>
          {stop.station_id} is {stop.risk_level} risk: rejecting it leaves it unserved on{' '}
          {formatDay(day)}. Venzini then makes a new optimal plan without it; approvals that stay
          the same are kept.
          {routeEdits ? ' The route changes of this plan (reorders and moves) are replaced.' : ''}
        </DialogDescription>
        <form
          className="mt-6"
          onSubmit={(e) => {
            e.preventDefault();
            onReject(note.trim());
          }}
        >
          <label htmlFor="reject-note" className="text-caption font-semibold text-ink">
            Note (optional)
          </label>
          <textarea
            id="reject-note"
            rows={3}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="mt-1.5 w-full rounded-control border border-line-strong bg-panel px-4 py-3 text-body text-ink focus:border-navy-900 focus:outline-none"
          />
          {error ? (
            <p role="alert" className="mt-3 text-caption font-medium text-risk-high">
              {error}
            </p>
          ) : null}
          <DialogActions>
            <Button variant="secondary" onClick={onClose} disabled={working}>
              Back
            </Button>
            <Button type="submit" variant="secondary" disabled={working}>
              <X aria-hidden />
              {working ? 'Rejecting…' : `Reject ${stop.station_id}`}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DecideAllDialog({
  decision,
  count,
  warnings,
  day,
  working,
  onClose,
  onConfirm,
}: {
  decision: 'approve_all' | 'reject_all';
  count: number;
  warnings: number;
  day: string;
  working: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const approve = decision === 'approve_all';
  return (
    <Dialog open onOpenChange={(o) => !o && !working && onClose()}>
      <DialogContent className="w-[500px]">
        <DialogTitle>
          {approve ? 'Approve' : 'Reject'} all {count} pending actions?
        </DialogTitle>
        <DialogDescription>
          {approve
            ? `The plan for ${formatDay(day)} is then decided: its resources can no longer be changed, and its trips can be recorded.${warnings > 0 ? ` The ${warnings} risk warnings are recorded with your approval.` : ''}`
            : `None of these deliveries will be dispatched on ${formatDay(day)}. This cannot be undone.`}
        </DialogDescription>
        <DialogActions>
          <Button variant="secondary" onClick={onClose} disabled={working}>
            Back
          </Button>
          {approve ? (
            <Button onClick={onConfirm} disabled={working}>
              <Check aria-hidden />
              {working ? 'Approving…' : 'Approve all'}
            </Button>
          ) : (
            <Button variant="secondary" onClick={onConfirm} disabled={working}>
              <X aria-hidden />
              {working ? 'Rejecting…' : 'Reject all'}
            </Button>
          )}
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
