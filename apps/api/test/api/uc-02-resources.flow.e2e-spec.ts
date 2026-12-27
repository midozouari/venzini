// P4-T6 flow test of UC-02 "Upload resources" (Requirement Elicitation 10, UC-02; SRS FR-04, FR-07 to
// FR-09, FR-11, FR-13, BR-30, AS-05; SDD SEQ-07, API-06, API-07; TC-FR-07 to TC-FR-09, TC-FR-11,
// TC-FR-13), step by step through the real API and PostgreSQL, on the demo clock (02 Nov 2026 08:00 Tunis
// time). The steps run in order and build on each other, as the dispatcher would:
// precondition (roles) → main flow 1-6 → postcondition (the manager sees it) → alternative flows (edit an
// existing day, a day without resources) → exceptions (invalid value, plan decided).
// UC-02 step 2 has the dispatcher enter compartments, capacities and home warehouses; SRS FR-07 and the
// SDD take them from the fleet master data, and the dispatcher marks availability only (as built).
import {
  CSRF_HEADER,
  CSRF_VALUE,
  Resources,
  SaveResourcesResponse,
  type SaveResourcesRequest,
} from '@venzini/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { FixedClock } from '../../src/testing/fixed-clock';
import { useApiSuite, type Role } from '../support/api-suite';

const NOW = '2026-11-02T07:00:00.000Z';
const DAY = '2026-11-03'; // the delivery day: planned, not decided
const NEW_DAY = '2026-11-02'; // no resources uploaded yet

const suite = useApiSuite({ clock: new FixedClock(NOW) });

async function read(day: string, role: Role = 'dispatcher') {
  return suite
    .http()
    .get(`/api/v1/resources/${day}`)
    .set('Cookie', await suite.loginAs(role));
}

async function save(day: string, body: Partial<SaveResourcesRequest>, role: Role = 'dispatcher') {
  return suite
    .http()
    .put(`/api/v1/resources/${day}`)
    .set(CSRF_HEADER, CSRF_VALUE)
    .set('Cookie', await suite.loginAs(role))
    .send({ tankers: [], drivers: [], stock: [], ...body });
}

async function current(day = DAY): Promise<Resources> {
  const res = await read(day);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Resources.parse(res.body);
}

describe('UC-02 Upload resources: the dispatcher records and changes the resources of a day', () => {
  let start: Resources; // step 1: what the dispatcher sees first
  let karim: { id: string; full_name: string };
  let changed: SaveResourcesRequest; // steps 2-4

  beforeAll(async () => {
    const r = await suite.db.query<{ id: string; full_name: string }>(
      `SELECT id::text, full_name FROM app_user WHERE login = 'karim.b'`,
    );
    karim = r.rows[0]!;
  });

  it('precondition (FR-04): only the dispatcher saves; manager and admin get 403, admin cannot read', async () => {
    const body = { tankers: [{ tanker_id: 'T-01', available: false }] };
    for (const role of ['manager', 'admin'] as const) {
      const res = await save(DAY, body, role);
      expect([res.status, res.body.error.code]).toEqual([403, 'ERR-AUTH-04']);
    }
    expect((await read(DAY, 'admin')).status).toBe(403);
  });

  it('step 1 (FR-07 to FR-09, FR-13): opens the day and sees tankers, drivers, stock and the last update', async () => {
    start = await current();
    expect(start).toMatchObject({ delivery_day: DAY, locked: false });
    expect(start.tankers.length).toBeGreaterThan(0);
    expect(start.drivers.length).toBeGreaterThan(0);
    expect(start.stock.length).toBeGreaterThan(0);
    // FR-07: capacity, compartments and home warehouse come from the master data, not the dispatcher.
    for (const t of start.tankers) {
      expect(t.capacity_l).toBe(t.compartments.reduce((a, b) => a + b, 0));
      expect(t.home_warehouse_id).toMatch(/^WH-/);
    }
  });

  it('steps 2-6 (FR-07 to FR-09, FR-13, SEQ-07): changes a tanker, a driver and a stock figure, saves; stored with user and time', async () => {
    const t = start.tankers.find((x) => x.tanker_id === 'T-06')!;
    const d = start.drivers[0]!;
    const s = start.stock[0]!;
    changed = {
      tankers: [{ tanker_id: t.tanker_id, available: false }],
      drivers: [{ driver_id: d.driver_id, available: !d.available }],
      stock: [
        { warehouse_id: s.warehouse_id, fuel_type_id: s.fuel_type_id, stock_l: s.stock_l + 1000 },
      ],
    };
    const res = await save(DAY, changed);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const saved = SaveResourcesResponse.parse(res.body);
    expect(saved.version_no).toBe(start.version_no + 1);
    expect(saved.warnings).toEqual([]); // T-06 is now unavailable: its open trip does not matter

    const after = await current();
    expect(after).toMatchObject({
      resource_version_id: saved.resource_version_id,
      version_no: saved.version_no,
      updated_by: karim,
      updated_at: NOW,
    });
    expect(after.tankers.find((x) => x.tanker_id === 'T-06')!.available).toBe(false);
    expect(after.drivers.find((x) => x.driver_id === d.driver_id)!.available).toBe(!d.available);
    expect(after.stock[0]).toEqual({ ...s, stock_l: s.stock_l + 1000 });
  });

  it('postcondition (D-05, FR-13): the manager sees the same resources and the last update', async () => {
    const res = await read(DAY, 'manager');
    expect(res.status).toBe(200);
    expect(res.body).toEqual((await read(DAY)).body);
  });

  it('alternative flow "resources already exist" (FR-11): edits again; rows left out keep their values; an open trip only warns (FR-07, WARN-RES-01)', async () => {
    const before = await current();
    const open = before.tankers.find((x) => x.tanker_id === 'T-06')!.open_trip;
    expect(open).not.toBeNull(); // T-06 left on an earlier day and has not returned

    const res = await save(DAY, { tankers: [{ tanker_id: 'T-06', available: true }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const saved = SaveResourcesResponse.parse(res.body);
    expect(saved.version_no).toBe(before.version_no + 1);
    expect(saved.warnings).toMatchObject([
      { code: 'WARN-RES-01', tanker_id: 'T-06', route_id: open!.route_id },
    ]);

    const after = await current();
    expect(after.tankers.find((x) => x.tanker_id === 'T-06')!.available).toBe(true);
    expect(after.drivers).toEqual(before.drivers);
    expect(after.stock).toEqual(before.stock);
  });

  it('exception "invalid value" (FR-09, SRS 8.4): a negative stock is refused naming the field; nothing written', async () => {
    const before = await current();
    const s = before.stock[1]!;
    const res = await save(DAY, {
      stock: [{ warehouse_id: s.warehouse_id, fuel_type_id: s.fuel_type_id, stock_l: -1 }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'stock[0].stock_l' });
    const unknown = await save(DAY, { tankers: [{ tanker_id: 'T-99', available: true }] });
    expect([unknown.status, unknown.body.error.field]).toEqual([400, 'tankers[0].tanker_id']);
    expect(await current()).toEqual(before);
  });

  it('exception "plan already decided" (FR-11, BR-30, AS-05): the save is refused with 409 ERR-VAL-04; nothing written; still readable', async () => {
    // The decision locks the day's latest version (ResourceService.closeDay); here in SQL, because this flow makes
    // no plan. The lock through API-15 and API-16 is in decisions.e2e-spec.ts.
    await suite.db.query(
      `UPDATE resource_version SET locked = true WHERE resource_version_id =
         (SELECT resource_version_id FROM resource_version WHERE delivery_day = $1
           ORDER BY version_no DESC LIMIT 1)`,
      [DAY],
    );
    const before = await current();
    expect(before.locked).toBe(true);
    const res = await save(DAY, changed);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'ERR-VAL-04',
      message: 'The plan for 03 Nov 2026 is already decided. This data can no longer be changed.',
    });
    expect(await current()).toEqual(before);
    expect((await read(DAY, 'manager')).status).toBe(200);
  });

  it('alternative flow "no resources yet" (FR-13): 404 first; the first save makes left-out tankers and drivers unavailable and left-out stock 0 L', async () => {
    const none = await read(NEW_DAY);
    expect([none.status, none.body.error.code]).toEqual([404, 'ERR-API-01']);

    const res = await save(NEW_DAY, { tankers: [{ tanker_id: 'T-01', available: true }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(SaveResourcesResponse.parse(res.body).version_no).toBe(1);

    const first = await current(NEW_DAY);
    expect(first.updated_by).toEqual(karim);
    expect(first.tankers.filter((t) => t.available).map((t) => t.tanker_id)).toEqual(['T-01']);
    expect(first.drivers.every((d) => !d.available)).toBe(true);
    expect(first.stock.every((s) => s.stock_l === 0)).toBe(true);
  });
});
