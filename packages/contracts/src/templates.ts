// Fixed explanation sentences with typed blanks (ALG-08, D-11). No text is generated.

export const TEMPLATE_CATALOG_VERSION = 'tpl-1.9.0';

export const TEMPLATES = {
  'TPL-FC-01': 'Recent {fuel} sales average {litres} per day on {weekday}s.',
  'TPL-FC-02': '{month} demand is usually {pct} {higher_lower} than average.',
  'TPL-FC-03': '{condition} weather ({temp} °C) on {date} {raises_lowers} demand by {pct}.',
  'TPL-FC-04': '{event} on {date} {raises_lowers} expected demand by {pct}.',
  'TPL-FC-05': '{holiday} on {date} {raises_lowers} demand by {pct}.',
  'TPL-FC-06': 'Deliveries in the last 28 days were {pct} {above_below} sales.',
  'TPL-FC-07': 'Current stock ({litres}) runs out on {date} if no delivery arrives.',
  'TPL-FC-08': 'Confidence is {pct}: {missing_input} is missing for {days} of 7 days.',
  'TPL-FC-09':
    'Little sales history for {station} {fuel}: forecast based on similar stations, confidence {pct}.',
  // tpl-1.2.0 (P5-T4): the uncertain reasons, and a true sentence for each factor in every case.
  'TPL-FC-10': 'Confidence is {pct}: sales data is missing for {days} of the last 28 days.',
  'TPL-FC-11': 'Confidence is {pct}: sales here usually go up or down by about {spread}.',
  'TPL-FC-12':
    '{fuel} sales at similar stations average {litres} per day on {weekday}s, adjusted to the size of this tank.',
  'TPL-FC-13': 'Recent {fuel} sales average {litres} per day over the last 4 weeks.',
  'TPL-FC-14':
    '{fuel} sales at similar stations average {litres} per day over the last 4 weeks, adjusted to the size of this tank.',
  'TPL-FC-15':
    '{month} demand is usually {pct} {higher_lower} than average; no extra change is applied this week.',
  'TPL-FC-16': '{month} demand is usually {pct} {higher_lower} than in {ref_month}.',
  'TPL-FC-17': '{month} demand is usually close to the yearly average.',
  'TPL-FC-18': 'Seasonality is not used: not enough sales history to compare months.',
  'TPL-FC-19': 'No hot or rainy days are expected this week, so weather does not change demand.',
  'TPL-FC-20': 'Weather is missing for {days} of 7 days; those days assume no weather effect.',
  'TPL-FC-21': 'No local events are expected this week.',
  'TPL-FC-22':
    '{holiday} on {date}: too few past holidays to estimate its effect, so none is applied.',
  'TPL-FC-23': 'No public holidays this week.',
  'TPL-FC-24': 'Previous orders are not used in this forecast yet.',
  'TPL-FC-25': 'Current stock ({litres}) lasts beyond {date} at the forecast demand.',
  'TPL-FC-26': 'Current stock is unknown: this station has no tank level.',
  'TPL-FC-27':
    '{condition} weather ({temp} °C) on {date} {raises_lowers} demand by {pct}; weather is missing for {days} of 7 days.',
  'TPL-FC-28': '{event} on {date} is not expected to change demand.',
  'TPL-FC-29': '{holiday} on {date}: past holidays show no clear change in demand.',
  'TPL-FC-30': 'This tank is empty: no fuel is left at {station}.',
  // tpl-1.8.0 (P9-T5): the factors of the trained model. It knows the temperature but not the rain, and the
  // time of the year but no monthly index, so the sentences of the formula would be false for it.
  'TPL-FC-31':
    'The time of the year {raises_lowers} the forecast by {pct}, compared with the average of the year.',
  'TPL-FC-32': 'The time of the year does not change the forecast this week.',
  'TPL-FC-33': 'A temperature of {temp} °C on {date} {raises_lowers} the forecast by {pct}.',
  'TPL-FC-34':
    'A temperature of {temp} °C on {date} {raises_lowers} the forecast by {pct}; weather is missing for {days} of 7 days.',
  'TPL-FC-35': 'The temperature does not change the forecast this week.',
  'TPL-FC-36': 'The temperature is not used: weather is missing for some of the last 28 days.',
  'TPL-FC-37': '{holiday} on {date} does not change the forecast.',
  'TPL-FC-38':
    'No public holidays this week; a holiday just before or after it {raises_lowers} the forecast by {pct}.',
  'TPL-RISK-H':
    '{station} is high risk: current {fuel} stock covers {hours} hours of forecast demand.',
  // tpl-1.3.0 (P5-T6): TPL-RISK-H stays true for every time to stockout. {hours} is whole hours rounded
  // down (2 or more); one hour, less than one hour and an empty tank have their own sentence.
  'TPL-RISK-H1': '{station} is high risk: current {fuel} stock covers 1 hour of forecast demand.',
  'TPL-RISK-H0':
    '{station} is high risk: current {fuel} stock covers less than 1 hour of forecast demand.',
  'TPL-RISK-HE': '{station} is high risk: the {fuel} tank is empty.',
  'TPL-RISK-M':
    '{station} is medium risk: current {fuel} stock covers {hours} hours of forecast demand.',
  'TPL-RISK-L': '{station} is low risk: current {fuel} stock lasts more than 3 days.',
  // tpl-1.4.0 (P6-T5): the FR-27 general reason, when the fuel or the tank level of a stop is not known.
  // {time} is "14 hours", "1 hour", "less than 1 hour" or "more than 7 days".
  'TPL-RISK-G': '{station} is {level} risk: {time} to stockout.',
  'TPL-PRI-01': 'Priority {rank}: {level} risk, {hours} hours to stockout, needs {litres}.',
  'TPL-UNS-01': "{station} is not served today: {reason}. It moves up in tomorrow's plan.",
  // tpl-1.4.0 (P6-T5): the {reason} of TPL-UNS-01, one text per cause found by the routing engine. The
  // litres and the checks are those of the whole delivery (all its fuels), so no fuel is named there.
  'TPL-UNS-DISTANCE': 'no road distance is known for this station',
  'TPL-UNS-STOCK': 'no {fuel} stock left at {warehouse}',
  'TPL-UNS-STOCK-ALL': 'no {fuel} stock left at any warehouse',
  'TPL-UNS-PAIR': 'no tanker with a driver is available at {warehouse}',
  'TPL-UNS-CAPACITY':
    'the delivery needs {need}, but the tankers of {warehouse} have at most {free} left',
  'TPL-UNS-COMPARTMENTS': 'the delivery does not fit the tanker compartments left at {warehouse}',
  'TPL-UNS-WINDOW': 'no tanker of {warehouse} can add it and keep every delivery on time',
  'TPL-UNS-DEPOT': 'no tanker of {warehouse} can add it and be back by the depot closing time',
  // tpl-1.5.0 (P7): the {reason} of a station whose quantities the manager set to 0 (FR-58).
  'TPL-UNS-ZERO': 'the manager set its quantity to 0',
  // tpl-1.6.0 (P7): why litres set by the manager cannot be delivered, only in ERR-PLAN-03 (FR-59).
  'TPL-UNS-SHORT': 'no warehouse has all of it left',
  'TPL-UNS-TANK': 'the tank has only {free} of free space',
  'TPL-UNS-DATA': 'no data is available for this tank',
  // A full sentence of its own: a rejected delivery is not promised for tomorrow (FR-82).
  'TPL-UNS-02': 'Not dispatched: the manager rejected this delivery.',
  // tpl-1.7.0 (P8-T2): a station that gets its other fuel is served today, so TPL-UNS-01 would be false.
  'TPL-UNS-03': '{station} gets no {fuel} today: {reason}.',
  // tpl-1.7.0 (P8-T2): what the manager should know about a plan, from the fields of PlanView.
  'TPL-NOTE-PARTLY': '{station} gets {delivered} of the {requested} of {fuel} it needs.',
  'TPL-NOTE-PAIR': 'Tanker {tanker} is not used: no driver is available at its warehouse.',
  'TPL-NOTE-TIME':
    'The calculation reached its time limit: this is the best plan found until then.',
  'TPL-FB-01': '{station} gets {fuel} from {warehouse} today: {nearest} has none left.',
  'TPL-TRIP-01': 'Plan for {date} decided: {n} trips to record.',
  'TPL-TRIP-02': 'Tanker {tanker} makes a second trip, leaving at {time} after reloading.',
  'TPL-TRIP-03': 'Trip {trip} cancelled: {reason}.',
  'TPL-EDIT-01':
    'Tanker {tanker} is overloaded: {load} on a {capacity} tanker. Remove {excess} before approving.',
  // tpl-1.5.0 (P7): the total fits but its split does not (BR-31), so {excess} names the fuel to reduce.
  'TPL-EDIT-01C':
    'Tanker {tanker} is overloaded: its load does not fit its compartments. Remove {excess} before approving.',
  'TPL-EDIT-02': '{station} may run out of {fuel} {minutes} min before the tanker arrives.',
  'TPL-EDIT-03': '{station} would be reached at {time}, outside its {open}–{close} window.',
  'TPL-EDIT-04': 'The tanker would reach {station} {minutes} min later than planned.',
  'TPL-EDIT-05': 'This change adds {amount} ({pct}) of distance to the plan.',
  'TPL-EDIT-06': 'This change adds {amount} ({pct}) of time to the plan.',
  'TPL-EDIT-07': 'This change adds {amount} ({pct}) of cost to the plan.',
  'TPL-WHY-01': 'The recommended plan was {usd} cheaper and {km} shorter.',
  // One text per binding limit (FR-75, SDD 5.9.8): tanker, tank, warehouse, tank level unknown.
  'TPL-LIM-01':
    'Max for this stop: {max}. Tanker {tanker} has {free} left for {fuel} ({capacity} capacity, {assigned} already assigned).',
  'TPL-LIM-02': "Max for this stop: {max}. The station's tank has {free} of free space.",
  'TPL-LIM-03': 'Max for this stop: {max}. {warehouse} has {free} of {fuel} left.',
  'TPL-LIM-04': 'Max for this stop: not available. The tank level of {station} is unknown.',
  // The edits of a decision in the history (FR-80).
  'TPL-HIST-01': 'Moved {station} to stop {position} on tanker {tanker}.',
  'TPL-HIST-02': 'Moved {station} to tanker {tanker}, stop {position}.',
  'TPL-HIST-03': 'Set {station} {fuel} to {litres}.',
} as const;

export type TemplateId = keyof typeof TEMPLATES;

/** FR-66: shown when an edit creates no risk. */
export const NO_RISK_MESSAGE =
  'No risk: this change keeps all deliveries on time and within limits.';

/** Fills a template. Every blank must be given a value (ALG-08: never invented). */
export function fillTemplate(id: TemplateId, values: Record<string, string | number>): string {
  return TEMPLATES[id].replace(/\{(\w+)\}/g, (_blank, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`Template ${id}: no value for {${name}}`);
    return String(value);
  });
}
