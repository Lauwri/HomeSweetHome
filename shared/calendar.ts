import type { Item, Note, State } from './types.ts';

const DAY = 86_400_000;
const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);

export const addDays = (date: string, n: number) => new Date(utc(date) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY);
/** 0 is Monday. */
export const weekday = (date: string) => (new Date(utc(date)).getUTCDay() + 6) % 7;
export const weekStart = (date: string) => addDays(date, -weekday(date));
export const dayOfMonth = (date: string) => Number(date.slice(8));
export const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
export const addMonths = (date: string, n: number) => {
  const d = new Date(utc(monthStart(date)));
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
const daysInMonth = (date: string) => dayOfMonth(addDays(addMonths(date, 1), -1));

/** Whole weeks, Monday first, that cover the month of `date`. */
export function monthGrid(date: string): string[] {
  const first = monthStart(date);
  const weeks = Math.ceil((weekday(first) + daysInMonth(date)) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(weekStart(first), i));
}

/** The date in the viewer's own time zone. */
export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function occursOn(item: Pick<Item, 'date' | 'repeat'>, date: string): boolean {
  if (!item.date || date < item.date) return false;
  if (item.date === date) return true;
  const gap = daysBetween(item.date, date);
  switch (item.repeat) {
    case 'daily': return true;
    case 'weekly': return gap % 7 === 0;
    case 'biweekly': return gap % 14 === 0;
    // The 31st falls on the last day of a shorter month.
    case 'monthly': return dayOfMonth(date) === Math.min(dayOfMonth(item.date), daysInMonth(date));
    default: return false;
  }
}

export type Entry =
  | { type: 'item'; key: string; date: string; title: string; start: string | null; end: string | null; done: boolean; item: Item }
  | { type: 'note'; key: string; date: string; title: string; start: string | null; end: string | null; done: boolean; note: Note };

/** Everything on one day: chores, events and dated notes. Those without a time come first, then the rest in time order. */
export function entriesOn(state: Pick<State, 'items' | 'ticks' | 'notes'>, date: string): Entry[] {
  const items: Entry[] = state.items.filter((i) => occursOn(i, date)).map((item) => ({
    type: 'item', key: `i${item.id}`, date, title: item.title, start: item.start, end: item.end, item,
    done: item.repeat ? state.ticks.includes(`${item.id}:${date}`) : item.done,
  }));
  const notes: Entry[] = state.notes.filter((n) => n.date === date).map((note) => ({
    type: 'note', key: `n${note.id}`, date, title: note.title, start: note.start, end: note.end, done: note.done, note,
  }));
  return [...items, ...notes].sort((a, b) => (a.start ?? '').localeCompare(b.start ?? '') || a.title.localeCompare(b.title));
}

export const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

const DAY_MINUTES = 24 * 60;
/** Minutes from start to end. An end before the start is on the next day. */
export const lengthOf = (start: string, end: string) => (toMinutes(end) - toMinutes(start) + DAY_MINUTES) % DAY_MINUTES;
export const addMinutes = (time: string, n: number) => {
  const total = (toMinutes(time) + n) % DAY_MINUTES;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};
/** When a timed entry is over, in minutes from the start of its day. Without an end it is given an hour. */
export const endOf = (e: { start: string | null; end: string | null }) => toMinutes(e.start!) + ((e.end && lengthOf(e.start!, e.end)) || 60);

export interface Block { entry: Entry; top: number; height: number; col: number; cols: number }

/**
 * Places timed entries on an hour grid. An entry shorter than `minHeight` is drawn that tall,
 * and entries that would touch on screen share the width side by side. Whatever is over before `fromHour` is left out.
 */
export function layOut(entries: Entry[], fromHour: number, pxPerHour: number, minHeight: number): Block[] {
  const px = (minutes: number) => (minutes * pxPerHour) / 60;
  const limit = px((24 - fromHour) * 60);
  const out: Block[] = [];
  let group: Block[] = [];
  const close = () => {
    const cols = Math.max(0, ...group.map((b) => b.col + 1));
    group.forEach((b) => { b.cols = cols; });
    group = [];
  };
  for (const entry of entries) {
    if (!entry.start || endOf(entry) <= fromHour * 60) continue;
    const start = Math.max(toMinutes(entry.start), fromHour * 60);
    const length = endOf(entry) - start;
    const top = Math.min(px(start - fromHour * 60), limit - minHeight);
    const block: Block = { entry, top, height: Math.min(Math.max(minHeight, px(length)), limit - top), col: 0, cols: 1 };
    if (group.every((b) => b.top + b.height <= top)) close();
    const taken = new Set(group.filter((b) => b.top + b.height > top).map((b) => b.col));
    while (taken.has(block.col)) block.col++;
    group.push(block);
    out.push(block);
  }
  close();
  return out;
}
