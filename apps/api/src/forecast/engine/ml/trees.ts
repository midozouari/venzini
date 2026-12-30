// Reads the LightGBM trees of the trained model (P9-T5) without any library: each tree asks one question
// after another (is input x at most t?) until it reaches a leaf, and the model's answer is the sum of the
// leaves. The rules for a missing value are LightGBM's own (Tree::NumericalDecision). Pure.

/**
 * One tree as LightGBM saves it. Question i goes to `left[i]` or `right[i]`: another question when ≥ 0,
 * else the leaf −1 − n. A tree with one leaf has no question.
 */
export interface Tree {
  /** The input each question reads. */
  readonly feature: readonly number[];
  readonly threshold: readonly number[];
  /** LightGBM's decision_type: 1 = categorical, 2 = a missing value goes left, bits 2 and 3 = what is missing. */
  readonly type: readonly number[];
  readonly left: readonly number[];
  readonly right: readonly number[];
  /** The value of each leaf. */
  readonly value: readonly number[];
}

/** All the questions and leaves of a model in flat arrays: 3 times faster to read than the trees. */
export interface Forest {
  readonly roots: Int32Array;
  readonly feature: Int32Array;
  readonly threshold: Float64Array;
  readonly type: Int32Array;
  readonly left: Int32Array;
  readonly right: Int32Array;
  readonly value: Float64Array;
}

const CATEGORICAL = 1;
const DEFAULT_LEFT = 2;
/** What counts as missing: nothing (NaN is then read as 0), zero, or NaN. */
const MISSING_ZERO = 1;
const MISSING_NAN = 2;
const ZERO = 1e-35;

export function buildForest(trees: readonly Tree[]): Forest {
  const roots: number[] = [];
  const feature: number[] = [];
  const threshold: number[] = [];
  const type: number[] = [];
  const left: number[] = [];
  const right: number[] = [];
  const value: number[] = [];
  for (const tree of trees) {
    if (tree.type.some((t) => (t & CATEGORICAL) !== 0))
      throw new Error(
        'The forecast model has a categorical question, which this reader does not know',
      );
    const question = feature.length;
    const leaf = value.length;
    const place = (child: number) => (child >= 0 ? child + question : child - leaf);
    roots.push(tree.feature.length > 0 ? question : -1 - leaf);
    feature.push(...tree.feature);
    threshold.push(...tree.threshold);
    type.push(...tree.type);
    left.push(...tree.left.map(place));
    right.push(...tree.right.map(place));
    value.push(...tree.value);
  }
  return {
    roots: Int32Array.from(roots),
    feature: Int32Array.from(feature),
    threshold: Float64Array.from(threshold),
    type: Int32Array.from(type),
    left: Int32Array.from(left),
    right: Int32Array.from(right),
    value: Float64Array.from(value),
  };
}

function goesLeft(value: number, threshold: number, type: number): boolean {
  const missing = (type >> 2) & 3;
  const unknown = Number.isNaN(value);
  const x = unknown && missing !== MISSING_NAN ? 0 : value;
  if ((missing === MISSING_NAN && unknown) || (missing === MISSING_ZERO && Math.abs(x) <= ZERO))
    return (type & DEFAULT_LEFT) !== 0;
  return x <= threshold;
}

/** The answer of the model for one row of inputs. A missing input is NaN. */
export function predict(forest: Forest, inputs: ArrayLike<number>): number {
  let sum = 0;
  for (const root of forest.roots) {
    let at = root;
    while (at >= 0) {
      const left = goesLeft(inputs[forest.feature[at]!]!, forest.threshold[at]!, forest.type[at]!);
      at = left ? forest.left[at]! : forest.right[at]!;
    }
    sum += forest.value[-1 - at]!;
  }
  return sum;
}
