// The Phase 9 ForecastEngine, fc-auto-1.0.0: for each tank it uses the formula fc-stat-1.0.0 or the trained
// model fc-ml-1.0.0, whichever was better on that tank's own past (choice.ts). Pure: the model comes in from
// outside. The result carries the version really used.
import type { ForecastEngine, ForecastInput, ForecastResult } from '../forecast-engine';
import { mlFacts, mlForecast, mlWeek } from '../ml/ml-forecast';
import { type CountrySettings, ML_WINDOW_DAYS, NEAR_DAYS, TUNISIA } from '../ml/ml-inputs';
import { ML_VERSION, type MlModel } from '../ml/ml-model';
import { FC_STAT_1_0_0 } from '../stat/fc-stat.params';
import { statisticalForecast } from '../stat/statistical-engine';
import { type Choice, choose, COMPARE_DAYS } from './choice';
import { inputAt } from './past-input';

export const AUTO_VERSION = 'fc-auto-1.0.0';

/** The forecast of one tank and how it was chosen. Throws NoUsableSalesError as the formula does. */
export function autoForecast(
  input: ForecastInput,
  model: MlModel,
  country: CountrySettings = TUNISIA,
): { result: ForecastResult; choice: Choice } {
  // The formula gets exactly the days it always had, so it does not change by one number.
  const formula = statisticalForecast(
    inputAt(input, input.referenceDate, FC_STAT_1_0_0.historyDays),
  ).result;
  const choice = choose(input, model, country);
  if (choice.use === 'formula') return { result: formula, choice };
  const week = mlWeek(mlFacts(input, country), input.events, input.referenceDate)!;
  return { result: mlForecast(input, model, week, choice.widening, formula), choice };
}

export class ChoosingForecastEngine implements ForecastEngine {
  readonly modelVersion = AUTO_VERSION;
  readonly resultVersions = [FC_STAT_1_0_0.version, ML_VERSION];
  /** The oldest of the 8 past forecasts still has the full year of the formula. */
  readonly historyDays = FC_STAT_1_0_0.historyDays + COMPARE_DAYS;
  /** The weather of the 28 days before the oldest past forecast, up to the reference day. */
  readonly pastFactorDays = ML_WINDOW_DAYS + COMPARE_DAYS;
  readonly calendarDaysAhead = NEAR_DAYS - 1;

  constructor(
    private readonly model: MlModel,
    private readonly country: CountrySettings = TUNISIA,
  ) {}

  forecast(input: ForecastInput): Promise<ForecastResult> {
    // A thrown NoUsableSalesError becomes a rejected promise.
    return new Promise((resolve) => resolve(autoForecast(input, this.model, this.country).result));
  }
}
