// The trained model fc-ml-1.0.0 (ml/models/MODEL-CARD.md): three groups of trees, and the steps from their
// answers to a low, a middle and a high ratio (sales of the day ÷ average of the 28 days). Pure: the file
// is read outside the engine (forecast/model/load-model.ts).
import { buildForest, predict, type Forest, type Tree } from './trees';

export const ML_VERSION = 'fc-ml-1.0.0';

/** The content of forecast/model/fc-ml-1.0.0.json, the compact copy of ml/models. */
export interface ModelFile {
  readonly version: string;
  readonly inputs: readonly string[];
  /** Added on both sides of the range (range_adjustment of the model's JSON file). */
  readonly rangeAdjustment: number;
  readonly low: readonly Tree[];
  readonly middle: readonly Tree[];
  readonly high: readonly Tree[];
}

export interface MlModel {
  readonly inputs: readonly string[];
  readonly rangeAdjustment: number;
  readonly low: Forest;
  readonly middle: Forest;
  readonly high: Forest;
}

export function buildModel(file: ModelFile): MlModel {
  return {
    inputs: file.inputs,
    rangeAdjustment: file.rangeAdjustment,
    low: buildForest(file.low),
    middle: buildForest(file.middle),
    high: buildForest(file.high),
  };
}

export interface Ratios {
  low: number;
  middle: number;
  high: number;
}

/** Always 0 ≤ low ≤ middle ≤ high (put_in_order of ml/src/models.py). */
export function putInOrder({ low, middle, high }: Ratios): Ratios {
  const m = Math.max(middle, 0);
  return { low: Math.min(Math.max(low, 0), m), middle: m, high: Math.max(high, m) };
}

/** The middle ratio alone: a third of the work, enough to compare errors. */
export function predictMiddle(model: MlModel, inputs: ArrayLike<number>): number {
  return Math.max(predict(model.middle, inputs), 0);
}

/** The final ratios, with the saved adjustment of the range ("order_of_steps" of the model's file). */
export function predictRatios(model: MlModel, inputs: ArrayLike<number>): Ratios {
  return putInOrder({
    low: predict(model.low, inputs) - model.rangeAdjustment,
    middle: predict(model.middle, inputs),
    high: predict(model.high, inputs) + model.rangeAdjustment,
  });
}
