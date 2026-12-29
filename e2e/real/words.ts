// How the pages write a value (NFR-31), written once more here on purpose: the tests don't use the code of
// the pages to check the pages.
export const litres = (n: number) => `${n.toLocaleString('en-US')} L`;
export const usd = (n: number) => `$${n.toFixed(2)}`;
/** The word beside every risk color (BR-09). */
export const RISK = { high: 'High', medium: 'Medium', low: 'Low' } as const;

/** "17 h", or "More than 7 days" when the forecast ends before the tank does. */
export const hours = (n: number | null) =>
  n === null ? 'More than 7 days' : n < 1 ? 'Less than 1 h' : `${Math.floor(n)} h`;

/** "07:35" in Tunis. */
export const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    timeZone: 'Africa/Tunis',
    hour: '2-digit',
    minute: '2-digit',
  });

/** "2026-11-03" as "03 Nov 2026". */
export const day = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]} ${y}`;
};

/** A text with signs that mean something in a pattern. */
export const exact = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
