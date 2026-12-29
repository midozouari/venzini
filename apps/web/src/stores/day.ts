// View state (SDD 5.2.3): the delivery day chosen in the top bar. A reload keeps it, for this tab only; in
// the demo a reload starts everything again.
import { create } from 'zustand';
import { addDays, tomorrow } from '@/lib/format';

const KEY = 'vz:day';
const kept = import.meta.env.VITE_USE_MOCKS !== 'true';

function savedDay(): string | null {
  if (!kept) return null;
  try {
    const day = sessionStorage.getItem(KEY);
    return day && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) ? day : null;
  } catch {
    return null; // storage switched off in the browser
  }
}

function saveDay(day: string) {
  if (!kept) return;
  try {
    sessionStorage.setItem(KEY, day);
  } catch {
    // the day is then forgotten by a reload
  }
}

interface DayState {
  day: string;
  setDay: (day: string) => void;
  shift: (days: number) => void;
}

export const useDayStore = create<DayState>((set) => ({
  day: savedDay() ?? (import.meta.env.VITE_DEFAULT_DELIVERY_DAY || tomorrow()),
  setDay: (day) => set({ day }),
  shift: (days) => set((s) => ({ day: addDays(s.day, days) })),
}));

useDayStore.subscribe((s) => saveDay(s.day));
