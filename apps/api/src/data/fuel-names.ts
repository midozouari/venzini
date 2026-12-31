/** The name of a fuel type for the sentences and the log; the ID itself for an unknown one. */
export function fuelNamer(
  fuels: readonly { fuel_type_id: string; name: string }[],
): (id: string) => string {
  const names = new Map(fuels.map((f) => [f.fuel_type_id, f.name]));
  return (id) => names.get(id) ?? id;
}
