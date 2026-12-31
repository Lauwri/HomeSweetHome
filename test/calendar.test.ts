import { describe, expect, it } from 'vitest';
import { addMonths, entriesOn, layOut, lengthOf, monthGrid, occursOn, weekStart, type Entry } from '../shared/calendar.ts';
import type { Item, Note } from '../shared/types.ts';

const item = (over: Partial<Item>): Item => ({
  id: 1, kind: 'chore', title: 'x', people: [], everyone: false, date: '2026-12-28', start: null, end: null,
  repeat: null, adultsOnly: false, createdBy: null, done: false, ...over,
});

describe('dates', () => {
  it('starts weeks on Monday and crosses the year', () => {
    expect(weekStart('2027-01-03')).toBe('2026-12-28');
    expect(addMonths('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('covers a month in whole weeks', () => {
    const grid = monthGrid('2026-12-15');
    expect(grid[0]).toBe('2026-11-30');
    expect(grid.at(-1)).toBe('2027-01-03');
    expect(grid.length % 7).toBe(0);
    expect(monthGrid('2027-02-10')).toHaveLength(28);
  });
});

describe('repeats', () => {
  it('never happens before its first day', () => expect(occursOn(item({ repeat: 'daily' }), '2026-12-27')).toBe(false));
  it('follows the interval', () => {
    expect(occursOn(item({ repeat: 'weekly' }), '2027-01-04')).toBe(true);
    expect(occursOn(item({ repeat: 'weekly' }), '2027-01-05')).toBe(false);
    expect(occursOn(item({ repeat: 'biweekly' }), '2027-01-04')).toBe(false);
    expect(occursOn(item({ repeat: 'biweekly' }), '2027-01-11')).toBe(true);
  });
  it('moves the 31st to the last day of a short month', () => {
    const monthly = item({ date: '2026-12-31', repeat: 'monthly' });
    expect(occursOn(monthly, '2027-02-28')).toBe(true);
    expect(occursOn(monthly, '2027-03-28')).toBe(false);
    expect(occursOn(monthly, '2027-03-31')).toBe(true);
  });
});

describe('a day', () => {
  it('puts dated notes among the chores, in time order after what has no time, and ticks repeats per day', () => {
    const note: Note = { id: 5, listId: 1, title: 'Call', body: '', date: '2026-12-29', start: '08:00', end: null, flagged: false, urgent: false, done: false };
    const state = { items: [item({ id: 1, repeat: 'daily', start: '09:00' }), item({ id: 2, date: '2026-12-29' })], notes: [note], ticks: ['1:2026-12-28'] };
    expect(entriesOn(state, '2026-12-29').map((e) => [e.key, e.done])).toEqual([['i2', false], ['n5', false], ['i1', false]]);
    expect(entriesOn(state, '2026-12-28')[0]!.done).toBe(true);
  });

  const entry = (start: string, end: string | null, id: number): Entry => ({ type: 'item', key: `i${id}`, date: '', title: '', start, end, done: false, item: item({ id }) });
  it('places overlapping entries side by side and gives later ones the full width', () => {
    const blocks = layOut([entry('17:00', '18:00', 1), entry('17:15', '18:15', 2), entry('19:00', '20:00', 3)], 8, 60, 44);
    expect(blocks.map((b) => [b.top, b.height, b.col, b.cols])).toEqual([[540, 60, 0, 2], [555, 60, 1, 2], [660, 60, 0, 1]]);
  });
  it('leaves out what is over, and cuts off what began before the first hour', () => {
    const blocks = layOut([entry('09:00', '10:00', 1), entry('12:00', '15:00', 2)], 13, 60, 44);
    expect(blocks.map((b) => [b.entry.key, b.top, b.height])).toEqual([['i2', 0, 120]]);
  });
  it('runs past midnight when the end is before the start', () => {
    expect(lengthOf('22:00', '01:00')).toBe(180);
    const [b] = layOut([entry('22:00', '01:00', 1)], 20, 60, 44);
    expect([b!.top, b!.height]).toEqual([120, 120]);
  });
  it('keeps a late entry inside the grid', () => {
    const [b] = layOut([entry('23:50', null, 1)], 8, 60, 44);
    expect(b!.top + b!.height).toBeLessThanOrEqual(16 * 60);
  });
});
