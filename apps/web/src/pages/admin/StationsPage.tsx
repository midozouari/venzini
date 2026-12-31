// UI-08 Administration, Stations tab (UC-11; FR-06, D-15): admin and operations manager create,
// edit, deactivate and reactivate stations, with tanks per fuel type and the delivery window.
// The API checks every rule (SRS 8.1) and names the field; this screen only shows the answer.
import type { CreateStationRequest, Station, UpdateStationRequest } from '@venzini/contracts';
import { Building2, MapPinPlus, Pencil, Plus, RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import {
  useCreateStation,
  useFuelName,
  useFuelTypes,
  useReference,
  useStations,
  useUpdateStation,
  useWarehouseName,
} from '@/api/hooks';
import { loadState } from '@/api/load-state';
import { ContentArea } from '@/app/Shell';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { Panel } from '@/components/ui/panel';
import { LoadFailed, Skeleton } from '@/components/ui/states';
import { Table, TABLE_ROW, type Column } from '@/components/ui/table';
import {
  AdminTabs,
  formErrors,
  RecordDialog,
  RecordStatusChip,
  ResultNote,
  type Result,
} from '@/features/admin/parts';
import { cn } from '@/lib/utils';

const COLUMNS: readonly Column[] = [
  ['ID', 'w-[80px]'],
  ['Name', 'w-[210px]'],
  ['Window', 'w-[120px]'],
  ['Warehouse', 'w-[150px]'],
  ['Tanks'],
  ['Status', 'w-[100px]'],
  ['', 'w-[230px]'],
];

type Action =
  | { kind: 'create' }
  | { kind: 'edit'; station: Station }
  | { kind: 'deactivate'; station: Station };

export function StationsPage() {
  const stations = useStations();
  const reference = useReference();
  // The regions, fuels and warehouses fill the lists of the form.
  const needed = [stations, reference];
  const load = loadState(needed);
  const update = useUpdateStation();
  const [action, setAction] = useState<Action | null>(null);
  const [result, setResult] = useState<Result>(null);
  const items = [...(stations.data?.items ?? [])].sort((a, b) =>
    a.station_id.localeCompare(b.station_id),
  );

  const open = (a: Action) => {
    setResult(null);
    setAction(a);
  };
  const done = (text: string) => {
    setAction(null);
    setResult({ tone: 'status', text });
  };

  const reactivate = (s: Station) => {
    setResult(null);
    update.mutate(
      { id: s.station_id, body: { status: 'active' } },
      {
        onSuccess: () =>
          setResult({ tone: 'status', text: `${s.station_id} ${s.name} is active again.` }),
        onError: (e) => setResult({ tone: 'alert', text: e.message }),
      },
    );
  };

  return (
    <ContentArea>
      <div className="flex min-h-full flex-col gap-[var(--vz-gap)]">
        <div>
          <AdminTabs />
        </div>

        <ResultNote result={result} />

        {load === 'loading' ? (
          <Skeleton className="h-[460px] rounded-panel" />
        ) : load === 'failed' ? (
          <LoadFailed icon={Building2} title="The stations could not be loaded" queries={needed} />
        ) : (
          <Panel
            className="p-2 animate-in fade-in-0 duration-200"
            role="region"
            aria-label="Stations"
          >
            <div className="flex items-center justify-between gap-4 px-4 pb-2 pt-3">
              <p className="text-body text-muted">
                Tanks, safety stock and delivery windows of every station.
              </p>
              <Button onClick={() => open({ kind: 'create' })}>
                <MapPinPlus aria-hidden /> New station
              </Button>
            </div>
            <Table columns={COLUMNS}>
              {items.map((s) => (
                <StationRow
                  key={s.station_id}
                  station={s}
                  busy={update.isPending}
                  onEdit={() => open({ kind: 'edit', station: s })}
                  onDeactivate={() => open({ kind: 'deactivate', station: s })}
                  onReactivate={() => reactivate(s)}
                />
              ))}
            </Table>
          </Panel>
        )}
      </div>

      {action?.kind === 'deactivate' ? (
        <DeactivateDialog station={action.station} onClose={() => setAction(null)} onDone={done} />
      ) : action ? (
        <StationDialog
          station={action.kind === 'edit' ? action.station : null}
          onClose={() => setAction(null)}
          onDone={done}
        />
      ) : null}
    </ContentArea>
  );
}

function StationRow({
  station: s,
  busy,
  onEdit,
  onDeactivate,
  onReactivate,
}: {
  station: Station;
  busy: boolean;
  onEdit: () => void;
  onDeactivate: () => void;
  onReactivate: () => void;
}) {
  const fuelName = useFuelName();
  const warehouseName = useWarehouseName();
  const cell = 'px-3 py-3 align-middle text-body text-ink';
  const label = `${s.station_id} ${s.name}`;
  return (
    <tr className={cn(TABLE_ROW, s.status === 'inactive' && '[&>td:not(:last-child)]:text-muted')}>
      <td className={cn(cell, 'pl-4 font-semibold')}>{s.station_id}</td>
      <td className={cell}>
        <p className="truncate font-medium">{s.name}</p>
        <p className="truncate text-caption text-muted">{s.region}</p>
      </td>
      <td className={cn(cell, 'tabular-nums')}>
        {s.window_open}–{s.window_close}
      </td>
      <td className={cn(cell, 'truncate')}>
        {s.serving_warehouse_id ? (
          warehouseName(s.serving_warehouse_id)
        ) : (
          <span className="text-muted">None yet</span>
        )}
      </td>
      <td className={cn(cell, 'truncate')}>
        {s.tanks.map((t) => fuelName(t.fuel_type_id)).join(' · ')}
      </td>
      <td className={cell}>
        <RecordStatusChip status={s.status} />
      </td>
      <td className={cn(cell, 'pr-4')}>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" aria-label={`Edit ${label}`} onClick={onEdit}>
            <Pencil aria-hidden /> Edit
          </Button>
          {s.status === 'active' ? (
            <Button
              variant="quiet"
              size="sm"
              aria-label={`Deactivate ${label}`}
              onClick={onDeactivate}
            >
              <X aria-hidden /> Deactivate
            </Button>
          ) : (
            <Button
              variant="quiet"
              size="sm"
              aria-label={`Reactivate ${label}`}
              disabled={busy}
              onClick={onReactivate}
            >
              <RotateCcw aria-hidden /> Reactivate
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

const STATION_FIELDS = [
  'station_id',
  'name',
  'region',
  'latitude',
  'longitude',
  'window_open',
  'window_close',
  'tanks',
];
const TANK_FIELDS = ['fuel_type_id', 'capacity_l', 'safety_stock_l', 'current_level_l'];

/** A tank row as typed: text until it is sent, so an empty box stays empty. */
interface TankDraft {
  key: number;
  fuel_type_id: string;
  capacity_l: string;
  safety_stock_l: string;
  current_level_l: string;
}

/** The form as typed. */
interface StationDraft {
  station_id: string;
  name: string;
  region: string;
  latitude: string;
  longitude: string;
  window_open: string;
  window_close: string;
  tanks: TankDraft[];
}

const toNumber = (v: string) => (v.trim() === '' ? undefined : Number(v));
const toText = (n: number | null) => (n === null ? '' : String(n));

const emptyTank = (key: number, fuel_type_id: string): TankDraft => ({
  key,
  fuel_type_id,
  capacity_l: '',
  safety_stock_l: '',
  current_level_l: '',
});

const NEW_STATION: StationDraft = {
  station_id: '',
  name: '',
  region: '',
  latitude: '',
  longitude: '',
  window_open: '06:00',
  window_close: '18:00',
  tanks: [emptyTank(0, '')],
};

const draftOf = (s: Station): StationDraft => ({
  station_id: s.station_id,
  name: s.name,
  region: s.region,
  latitude: String(s.latitude),
  longitude: String(s.longitude),
  window_open: s.window_open,
  window_close: s.window_close,
  tanks: s.tanks.map((t, key) => ({
    key,
    fuel_type_id: t.fuel_type_id,
    capacity_l: toText(t.capacity_l),
    safety_stock_l: toText(t.safety_stock_l),
    current_level_l: toText(t.current_level_l),
  })),
});

/** Sent as typed: the API validates and names the field (ERR-VAL-01/02/03). */
const bodyOf = (draft: StationDraft) => ({
  ...draft,
  latitude: toNumber(draft.latitude),
  longitude: toNumber(draft.longitude),
  tanks: draft.tanks.map((t) => ({
    fuel_type_id: t.fuel_type_id,
    capacity_l: toNumber(t.capacity_l),
    safety_stock_l: toNumber(t.safety_stock_l),
    current_level_l: toNumber(t.current_level_l),
  })),
});

/** Only what changed is sent (PATCH accepts any subset, API-05). */
function stationChanges(station: Station, draft: StationDraft): UpdateStationRequest {
  const before: Record<string, unknown> = bodyOf(draftOf(station));
  return Object.fromEntries(
    Object.entries(bodyOf(draft)).filter(
      ([field, value]) => JSON.stringify(value) !== JSON.stringify(before[field]),
    ),
  );
}

const createdText = (s: Station) =>
  `Station ${s.station_id} ${s.name} created.${
    s.serving_warehouse_id
      ? ''
      : ' It has no serving warehouse yet, because no road distances are known for it.'
  }`;

function StationDialog({
  station,
  onClose,
  onDone,
}: {
  station: Station | null;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const create = useCreateStation();
  const update = useUpdateStation();
  const mutation = station ? update : create;
  const [draft, setDraft] = useState(station ? draftOf(station) : NEW_STATION);
  const { fields, form } = formErrors(mutation.error, [
    ...STATION_FIELDS,
    ...draft.tanks.flatMap((_, i) => TANK_FIELDS.map((f) => `tanks[${i}].${f}`)),
  ]);

  const submit = () => {
    if (!station) {
      create.mutate(bodyOf(draft) as CreateStationRequest, {
        onSuccess: (s) => onDone(createdText(s)),
      });
      return;
    }
    const body = stationChanges(station, draft);
    if (Object.keys(body).length === 0) return onClose();
    update.mutate(
      { id: station.station_id, body },
      { onSuccess: (s) => onDone(`Changes to ${s.station_id} ${s.name} saved.`) },
    );
  };

  return (
    <RecordDialog
      title={station ? `Edit ${station.station_id} ${station.name}` : 'New station'}
      submit={station ? 'Save changes' : 'Create station'}
      pending={mutation.isPending}
      error={form}
      className="max-h-[calc(100vh-48px)] w-[760px] overflow-y-auto"
      formClassName="gap-6"
      onClose={onClose}
      onSubmit={submit}
    >
      <StationFields
        draft={draft}
        isNew={!station}
        errors={fields}
        onChange={(change) => setDraft((d) => ({ ...d, ...change }))}
      />
      <TankFields
        tanks={draft.tanks}
        errors={fields}
        onChange={(change) => setDraft((d) => ({ ...d, tanks: change(d.tanks) }))}
      />
    </RecordDialog>
  );
}

function StationFields({
  draft,
  isNew,
  errors,
  onChange,
}: {
  draft: StationDraft;
  isNew: boolean;
  errors: Record<string, string>;
  onChange: (change: Partial<StationDraft>) => void;
}) {
  const known = useReference().data?.regions ?? [];
  const { region } = draft;
  const regions = region && !known.includes(region) ? [region, ...known] : known;
  /** What the boxes have in common: the name, the text and its error. */
  const box = (name: Exclude<keyof StationDraft, 'tanks'>) => ({
    name,
    value: draft[name],
    onChange: (e: { target: { value: string } }) => onChange({ [name]: e.target.value }),
    error: errors[name],
  });

  return (
    <>
      <div className="grid grid-cols-[160px_1fr_1fr] gap-4">
        <TextField
          label="Station ID"
          {...box('station_id')}
          maxLength={12}
          placeholder="ST021"
          autoComplete="off"
          disabled={!isNew}
          onChange={(e) => onChange({ station_id: e.target.value.toUpperCase() })}
        />
        <TextField label="Name" {...box('name')} maxLength={80} autoComplete="off" />
        <SelectField label="Region" {...box('region')}>
          <option value="">Choose a region</option>
          {regions.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </SelectField>
      </div>

      <div className="grid grid-cols-4 gap-4">
        <TextField label="Latitude" type="number" step="any" {...box('latitude')} />
        <TextField label="Longitude" type="number" step="any" {...box('longitude')} />
        <TextField label="Window opens" type="time" {...box('window_open')} />
        <TextField label="Window closes" type="time" {...box('window_close')} />
      </div>
    </>
  );
}

const TANK_LITRES = [
  ['capacity_l', 'Capacity (L)'],
  ['safety_stock_l', 'Safety stock (L)'],
  ['current_level_l', 'Current level (L)'],
] as const;

function TankFields({
  tanks,
  errors,
  onChange,
}: {
  tanks: TankDraft[];
  errors: Record<string, string>;
  onChange: (change: (tanks: TankDraft[]) => TankDraft[]) => void;
}) {
  const fuels = useFuelTypes();
  const fuelName = useFuelName();
  const [nextKey, setNextKey] = useState(tanks.length);
  const isUsed = (fuel: string, except?: TankDraft) =>
    tanks.some((t) => t !== except && t.fuel_type_id === fuel);
  const unusedFuel = fuels.find((f) => !isUsed(f.fuel_type_id));

  return (
    <fieldset className="rounded-panel bg-cream p-4">
      <legend className="float-left mb-3 w-full text-body font-semibold text-ink">
        Tanks per fuel type
      </legend>
      <div className="clear-both flex flex-col gap-3">
        {tanks.map((t, i) => {
          const set = (change: Partial<TankDraft>) =>
            onChange((list) => list.map((x) => (x.key === t.key ? { ...x, ...change } : x)));
          return (
            <div key={t.key} className="grid grid-cols-[1.2fr_1fr_1fr_1fr_40px] items-start gap-3">
              <SelectField
                label="Fuel type"
                id={`tanks[${i}].fuel_type_id`}
                value={t.fuel_type_id}
                onChange={(e) => set({ fuel_type_id: e.target.value })}
                error={errors[`tanks[${i}].fuel_type_id`]}
              >
                <option value="">Choose</option>
                {fuels.map((f) => (
                  <option
                    key={f.fuel_type_id}
                    value={f.fuel_type_id}
                    disabled={isUsed(f.fuel_type_id, t)}
                  >
                    {f.name}
                  </option>
                ))}
              </SelectField>
              {TANK_LITRES.map(([field, label]) => (
                <TextField
                  key={field}
                  label={label}
                  id={`tanks[${i}].${field}`}
                  type="number"
                  min={0}
                  step={100}
                  value={t[field]}
                  onChange={(e) => set({ [field]: e.target.value })}
                  error={errors[`tanks[${i}].${field}`]}
                />
              ))}
              <Button
                variant="quiet"
                size="icon"
                className="mt-[26px]"
                aria-label={`Remove the ${t.fuel_type_id ? fuelName(t.fuel_type_id) : `tank ${i + 1}`} tank`}
                disabled={tanks.length === 1}
                onClick={() => onChange((list) => list.filter((x) => x.key !== t.key))}
              >
                <X aria-hidden />
              </Button>
            </div>
          );
        })}
      </div>
      {errors['tanks'] ? (
        <p className="mt-2 text-caption font-medium text-risk-high">{errors['tanks']}</p>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        className="mt-3"
        disabled={!unusedFuel || tanks.length >= fuels.length}
        onClick={() => {
          onChange((list) => [...list, emptyTank(nextKey, unusedFuel?.fuel_type_id ?? '')]);
          setNextKey((k) => k + 1);
        }}
      >
        <Plus aria-hidden /> Add a tank
      </Button>
    </fieldset>
  );
}

function DeactivateDialog({
  station,
  onClose,
  onDone,
}: {
  station: Station;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const update = useUpdateStation();
  const label = `${station.station_id} ${station.name}`;
  return (
    <ConfirmDialog
      title={`Deactivate ${label}?`}
      confirm="Deactivate"
      icon={X}
      pending={update.isPending}
      error={update.error?.message}
      onClose={onClose}
      onConfirm={() =>
        update.mutate(
          { id: station.station_id, body: { status: 'inactive' } },
          { onSuccess: () => onDone(`${label} is deactivated.`) },
        )
      }
    >
      The station no longer appears on the network map. Its record and past decisions are kept, and
      you can reactivate it later.
    </ConfirmDialog>
  );
}
