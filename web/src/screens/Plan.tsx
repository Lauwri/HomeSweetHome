import type { CSSProperties } from 'react';
import { addDays, addMonths, dayOfMonth, entriesOn, monthGrid, weekStart, type Entry } from '../../../shared/calendar.ts';
import type { Item, State } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { dayAndMonth, dayName, longDay, monthName } from '../format.ts';
import { useNow, useWide } from '../hooks.ts';
import { asksMe, entryLook, isOpen, itemMeta, whoLabel } from '../model.ts';
import { go } from '../router.ts';
import { useStore } from '../store.tsx';
import { Avatars, Button, Icon, PageBar, PeriodNav, Segments, Sheet } from '../ui.tsx';
import { Planner } from './Planner.tsx';
import { useEntryActions } from './Rows.tsx';
import { DayLine } from './Timeline.tsx';

export type View = 'week' | 'month' | 'backlog';
export const backlogOf = (state: State) => state.items.filter((i) => !i.date && !i.done);
export const planPath = (view: View, date: string) => `/plan/${view}/${date}`;

/** The day in the address, if there is one. */
export function planDate(path: string) {
  const date = path.match(/^\/plan\/\w+\/(\d{4}-\d{2}-\d{2})$/)?.[1];
  return date && !Number.isNaN(Date.parse(date)) ? date : undefined;
}

export function periodLabel(view: View, date: string) {
  if (view === 'month') return monthName(date);
  const monday = weekStart(date);
  return `${dayAndMonth(monday)} to ${dayAndMonth(addDays(monday, 6))}`;
}
export const step = (view: View, date: string, n: number) => (view === 'month' ? addMonths(date, n) : addDays(date, 7 * n));

/** The three views, with how much waits in the backlog. */
export function ViewSwitch({ view, date }: { view: View; date: string }) {
  const { state } = useStore();
  const waiting = backlogOf(state).length;
  return <Segments label="View" value={view} onChange={(v) => go(planPath(v, date), true)} options={[['week', 'Week'], ['month', 'Month'], ['backlog', 'Backlog', waiting]]} />;
}

export const weekOf = (date: string) => Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i));
/** What happens every day is told once above the week, so that the days show what sets them apart. */
export const isDaily = (e: Entry) => e.type === 'item' && e.item.repeat === 'daily';
/** An event cannot be ticked, so it counts as done when its day is over. */
export const isOver = (e: Entry, today: string) => e.done || (e.type === 'item' && e.item.kind === 'event' && e.date < today);

export function EveryDay({ days, entries }: { days: string[]; entries: Entry[] }) {
  const { state } = useStore();
  const { open } = useEntryActions();
  // The last day has every one of them, also those that begin during the week.
  const daily = entries.filter(isDaily);
  if (!daily.length) return null;
  return (
    <div className="every-day">
      <span>Every day:</span>
      {daily.map((e) => e.type === 'item' && (
        <button type="button" key={e.key} onClick={() => open({ ...e, date: e.item.date! > days[0]! ? e.item.date! : days[0]! })}>
          <EntryDot entry={e} /><strong>{e.title}</strong>{[e.start, e.item.date! > days[0]! && `from ${dayName(e.item.date!)}`].filter(Boolean).join(', ')}<span className="sr">, {whoLabel(e.item, state.members)}</span>
        </button>
      ))}
    </div>
  );
}

function EntryDot({ entry }: { entry: Entry }) {
  const look = entryLook(entry, useStore().state, '5px');
  return <span className={`dot ${look.className}`} style={{ background: look.color ?? undefined }} />;
}

export function Plan({ path }: { path: string }) {
  const { today } = useNow();
  const wide = useWide();
  const view = (path.match(/^\/plan\/(week|month|backlog)\//)?.[1] ?? 'week') as View;
  const date = planDate(path) ?? today;
  return wide ? <Planner view={view} date={date} today={today} /> : <PhonePlan view={view} date={date} today={today} />;
}

function PhonePlan({ view, date, today }: { view: View; date: string; today: string }) {
  const { state } = useStore();
  const current = view === 'month' ? date.slice(0, 7) === today.slice(0, 7) : weekStart(date) === weekStart(today);
  const pick = (d: string) => go(planPath(view, d), true);
  return (
    <div className={`stack plan-${view}`} style={{ gap: 12 }}>
      <PageBar><ViewSwitch view={view} date={date} /></PageBar>
      {view === 'backlog' ? <Backlog items={backlogOf(state)} today={today} /> : (
        <>
          <PeriodNav unit={view} label={periodLabel(view, date)} onStep={(n) => pick(step(view, date, n))} back={current ? undefined : () => pick(today)} />
          {view === 'week' ? <WeekList days={weekOf(date)} today={today} /> : <MonthGrid date={date} today={today} />}
        </>
      )}
    </div>
  );
}

/** The whole week at a glance. A day with nothing left to do takes one line. */
function WeekList({ days, today }: { days: string[]; today: string }) {
  const { state, setSheet } = useStore();
  return (
    <>
      <EveryDay days={days} entries={entriesOn(state, days[6]!)} />
      <div className="days">
        {days.map((d) => {
          const entries = entriesOn(state, d).filter((e) => !isDaily(e));
          const over = entries.every((e) => isOver(e, today));
          return (
            <button type="button" key={d} className={`day${over ? ' quiet' : ''}`} aria-current={d === today ? 'date' : undefined} onClick={() => setSheet({ type: 'day', date: d })}>
              <DayNumber date={d} today={today} />
              <span className="grow">
                {!entries.length ? 'Free' : over ? <span className="row" style={{ gap: 8 }}><Icon name="check" size={18} />{entries.length > 1 ? `All ${entries.length} done` : '1 done'}</span>
                  : entries.map((e) => (
                    <span className="entry" key={e.key}>
                      <EntryDot entry={e} /><time>{e.start ?? 'any'}</time><span className={`grow${e.done ? ' done' : ''}`}>{e.title}</span><span className="sr">, {entryLook(e, state).label}. </span>
                    </span>
                  ))}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

export function DayNumber({ date, today }: { date: string; today: string }) {
  return <span className={`day-number${date === today ? ' today' : ''}`}><span>{dayName(date)}</span><b>{dayOfMonth(date)}</b></span>;
}

function MonthGrid({ date, today }: { date: string; today: string }) {
  const { state } = useStore();
  const days = monthGrid(date);
  return (
    <div className="month">
      {days.slice(0, 7).map((d) => <span key={d} aria-hidden="true" className="small">{dayName(d)}</span>)}
      {days.map((d) => {
        // Only a few fit, so what is still to do goes first, and what happens every day is left to the week.
        const entries = entriesOn(state, d).filter((e) => !isDaily(e)).sort((a, b) => +a.done - +b.done);
        return (
          <button type="button" key={d} aria-label={`Open the week of ${longDay(d)}, ${entries.length} planned`} aria-current={d === today ? 'date' : undefined}
            className={d.slice(0, 7) === date.slice(0, 7) ? '' : 'outside'} onClick={() => go(planPath('week', d))}>
            <b>{dayOfMonth(d)}</b>
            {entries.slice(0, 2).map((e) => { const look = entryLook(e, state, '4px'); return <span key={e.key} className={`name ${look.className}${e.done ? ' done' : ''}`} style={{ background: look.className ? undefined : look.color ?? undefined, '--list': look.color } as CSSProperties}>{e.title}</span>; })}
            {entries.length > 2 && <span className="more">+{entries.length - 2}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** One day of the calendar with everything on it, to tick off or to add to. */
export function DaySheet({ date, close }: { date: string; close: () => void }) {
  const { state, setSheet } = useStore();
  const entries = entriesOn(state, date);
  const dinner = state.meals.find((m) => m.date === date)?.title;
  return (
    <Sheet title={longDay(date)} onClose={close}>
      {entries.length ? <DayLine date={date} entries={entries} /> : <p className="lead">Nothing planned.</p>}
      {dinner && <p>Dinner: <strong>{dinner}</strong></p>}
      <Button big onClick={() => setSheet({ type: 'add', preset: { date } })}>Add something</Button>
    </Sheet>
  );
}

export function Backlog({ items, today }: { items: Item[]; today: string }) {
  const { state, act, setSheet } = useStore();
  if (!items.length) return <p className="lead">The backlog is empty. Anything you add without a day waits here.</p>;
  return (
    <>
      <p className="lead">Things without a day yet. Take one, or plan it for someone.</p>
      {items.map((i) => (
        <article className="card pad stack" key={i.id}>
          <div className="row"><span className="grow"><strong style={{ fontSize: 17 }}>{i.title}</strong><br /><span className="small">{[whoLabel(i, state.members), itemMeta(i, state.me)].filter(Boolean).join(', ')}</span></span><Avatars item={i} members={state.members} /></div>
          <div className="two">
            {asksMe(i, state.me)
              ? <Button onClick={() => void act(() => api('POST', `/items/${i.id}/answer`, { yes: true }), `${i.title} is yours.`)}>I’ll do it</Button>
              : isOpen(i)
                ? <Button onClick={() => void act(() => api('PATCH', `/items/${i.id}`, { people: [state.me.id], date: today }), `${i.title} is yours, today.`)}>Take it today</Button>
                : <Button onClick={() => void act(() => api('PATCH', `/items/${i.id}`, { date: today }), `${i.title} moved to today.`)}>Do it today</Button>}
            <Button kind="soft" onClick={() => setSheet({ type: 'item', item: i, date: null })}>Plan it</Button>
          </div>
        </article>
      ))}
    </>
  );
}
