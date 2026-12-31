import { describe, expect, it } from 'vitest';
import { dailySales, forecastInput } from '../../../testing/forecast-input';
import type { SimilarStationSales } from '../forecast-engine';
import { addDays } from '../../../data/dates';
import { forecastSeries, NoUsableSalesError, salesDaysInWindow, toSeries } from './sales-series';

const REF = '2026-11-02';
/** Sales on the last `days` days up to the reference date. */
const lastDays = (days: number, litres = 1000) =>
  dailySales(addDays(REF, -(days - 1)), REF, () => litres);
const peer = (
  stationId: string,
  capacityL: number,
  sameRegion: boolean,
  days = 28,
  litres = 1000,
): SimilarStationSales => ({ stationId, capacityL, sameRegion, sales: lastDays(days, litres) });

describe('forecastSeries (FR-83)', () => {
  it('counts the sales days of the last 28 days', () => {
    expect(salesDaysInWindow(toSeries(lastDays(40)), REF)).toBe(28);
    expect(salesDaysInWindow(toSeries(lastDays(13)), REF)).toBe(13);
  });

  it('keeps its own sales with 14 of 28 days, uses similar stations with 13', () => {
    const peers = [peer('ST009', 12_000, true)];
    expect(
      forecastSeries(forecastInput({ sales: lastDays(14), similarStations: peers })),
    ).toMatchObject({
      baseline: 'own',
      similar: null,
    });
    expect(
      forecastSeries(forecastInput({ sales: lastDays(13), similarStations: peers })),
    ).toMatchObject({
      baseline: 'similar_stations',
      similar: { scope: 'region', stationIds: ['ST009'] },
    });
  });

  it('scales each similar station by the ratio of tank capacities and averages them', () => {
    const r = forecastSeries(
      forecastInput({
        sales: lastDays(10),
        capacityL: 12_000,
        similarStations: [
          peer('ST009', 18_000, true, 28, 900),
          peer('ST010', 12_000, true, 28, 400),
        ],
      }),
    );
    // 900 × 12/18 = 600 and 400 × 12/12 = 400 → 500
    expect(r.series.get(REF)).toBe(500);
  });

  it('averages only the stations with sales on that day', () => {
    const gap = { ...peer('ST009', 12_000, true, 28, 900) };
    gap.sales = gap.sales.filter((s) => s.date !== REF);
    const r = forecastSeries(
      forecastInput({
        sales: [],
        capacityL: 12_000,
        similarStations: [gap, peer('ST010', 12_000, true, 28, 300)],
      }),
    );
    expect(r.series.get(REF)).toBe(300);
    expect(r.series.get(addDays(REF, -1))).toBe(600);
  });

  it('ignores similar stations that have a short history themselves', () => {
    const r = forecastSeries(
      forecastInput({
        sales: [],
        similarStations: [peer('ST009', 24_000, true, 13), peer('ST010', 24_000, true, 14)],
      }),
    );
    expect(r.similar).toEqual({ scope: 'region', stationIds: ['ST010'] });
  });

  it('uses the network only when no same-region station is usable', () => {
    const network = peer('ST001', 24_000, false);
    expect(
      forecastSeries(
        forecastInput({ sales: [], similarStations: [network, peer('ST009', 24_000, true)] }),
      ).similar,
    ).toEqual({ scope: 'region', stationIds: ['ST009'] });
    expect(
      forecastSeries(
        forecastInput({ sales: [], similarStations: [network, peer('ST009', 24_000, true, 5)] }),
      ).similar,
    ).toEqual({ scope: 'network', stationIds: ['ST001'] });
  });

  it('throws NoUsableSalesError when no station has usable sales', () => {
    const run = () =>
      forecastSeries(
        forecastInput({ sales: lastDays(3), similarStations: [peer('ST009', 24_000, false, 2)] }),
      );
    expect(run).toThrow(NoUsableSalesError);
    expect(run).toThrow('No station has usable sales to forecast ST014 P95');
  });
});
