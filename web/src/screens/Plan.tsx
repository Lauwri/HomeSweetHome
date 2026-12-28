import type { CSSProperties } from 'react';
import { addDays, addMonths, dayOfMonth, entriesOn, monthGrid, weekStart } from '../../../shared/calendar.ts';
import type { Item, State } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { dayAndMonth, dayName, longDay, monthName, relativeDay } from '../format.ts';
import { useNow, useWide } from '../hooks.ts';
import { asksMe, entryLook, isOpen, itemMeta, whoLabel } from '../model.ts';
import { go } from '../router.ts';
import { useStore } from '../store.tsx';
import { Avatars, IconButton, Segments } from '../ui.tsx';
import { Planner } from './Planner.tsx';
import { EntryRows } from './Rows.tsx';
import { DayLine, HourGrid } from './Timeline.tsx';

export type View = 'day' | 'week' | 'month' | 'backlog';
export const backlogOf = (state: State) => state.items.filter((i) => !i.date && !i.done);
export const planPath = (view: View, date: string) => `/plan/${view}/${date}`;

export function periodLabel(view: View, date: string) {
  if (view === 'day') return longDay(date);
  if (view === 'month') return monthName(date);
  const monday = weekStart(date);
  return `${dayAndMonth(monday)} to ${dayAndMonth(addDays(monday, 6))}`;
}
export const step = (view: View, date: string, n: number) => (view === 'month' ? addMonths(date, n) : addDays(date, view === 'day' ? n : 7 * n));

export function Plan({ path }: { path: string }) {
  const { today } = useNow();
  const wide = useWide();
  const [, viewPart, datePart] = path.match(/^\/plan\/(day|week|month|backlog)\/(\d{4}-\d{2}-\d{2})$/) ?? [];
  const view = (viewPart ?? 'week') as View;
  const date = datePart && !Number.isNaN(Date.parse(datePart)) ? datePart : today;
  // On a wide screen the backlog is always beside the calendar.
  return wide ? <Planner view={view === 'backlog' ? 'week' : view} date={date} today={today} /> : <PhonePlan view={view} date={date} today={today} />;
}

function PhonePlan({ view, date, today }: { view: View; date: string; today: string }) {
  const { state, setSheet } = useStore();
  const entries = entriesOn(state, date);
  const backlog = backlogOf(state);
  const dinner = state.meals.find((m) => m.date === date)?.title;
  const pick = (d: string) => go(planPath(view, d), true);
  return (
    <div className="stack wide" style={{ gap: 16 }}>
      <header className="row between"><h1>Plan</h1>{date !== today && view !== 'backlog' && <button type="button" className="btn soft" onClick={() => pick(today)}>Today</button>}</header>
      <Segments label="View" value={view} onChange={(v) => go(planPath(v, date), true)} options={[['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['backlog', 'Backlog']]} />
      {view === 'backlog' ? <Backlog items={backlog} today={today} /> : (
        <>
          <div className="row between">
            <IconButton icon="left" label={`Previous ${view}`} onClick={() => pick(step(view, date, -1))} />
            <h2>{periodLabel(view, date)}</h2>
            <IconButton icon="right" label={`Next ${view}`} onClick={() => pick(step(view, date, 1))} />
          </div>
          {view === 'day' && (
            <>
              {dinner && <p className="small">Dinner: {dinner}</p>}
              {entries.some((e) => !e.start) && <section className="stack"><h2>Any time</h2><EntryRows entries={entries.filter((e) => !e.start)} /></section>}
              <HourGrid key={date} date={date} hourHeight={60} columns={[{ key: 'all', name: 'Everyone', entries }]} onPick={(start) => setSheet({ type: 'add', preset: { date, start } })} />
            </>
          )}
          {view === 'week' && <DayButtons className="strip" days={Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i))} date={date} today={today} onPick={pick} />}
          {view === 'month' && <DayButtons className="month" days={monthGrid(date)} date={date} today={today} onPick={pick} />}
          {view !== 'day' && (
            <>
              <section className="stack">
                <div className="row between"><h2>{date === today ? 'Today' : longDay(date)}</h2>{dinner && <span className="small">Dinner: {dinner}</span>}</div>
                {entries.length ? <DayLine date={date} entries={entries} /> : <p className="lead">Nothing planned.{backlog.length > 0 && ' Pull something in from below.'}</p>}
              </section>
              {backlog.length > 0 && (
                <section className="stack">
                  <div className="row between"><h2>Waiting for a day</h2><span className="small">{backlog.length} in backlog</span></div>
                  {backlog.slice(0, 3).map((i) => <Waiting key={i.id} item={i} date={date} today={today} />)}
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function Waiting({ item, date, today }: { item: Item; date: string; today: string }) {
  const { state, act } = useStore();
  const day = relativeDay(date, today);
  return (
    <div className="waiting row">
      <span className="grow"><strong>{item.title}</strong><br /><span className="small">{[whoLabel(item, state.members), itemMeta(item, state.me)].filter(Boolean).join(', ')}</span></span>
      <button type="button" className="btn soft" onClick={() => void act(() => api('PATCH', `/items/${item.id}`, { date }), `${item.title} moved to ${day}.`)}>Add to {day}</button>
    </div>
  );
}

function DayButtons({ className, days, date, today, onPick }: { className: 'strip' | 'month'; days: string[]; date: string; today: string; onPick: (date: string) => void }) {
  const { state } = useStore();
  const strip = className === 'strip';
  return (
    <div className="stack" style={{ gap: 6 }}>
      {!strip && <div aria-hidden="true" className="small" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center' }}>{days.slice(0, 7).map((d) => <span key={d}>{dayName(d)}</span>)}</div>}
      <div className={className}>
        {days.map((d) => {
          const entries = entriesOn(state, d);
          return (
            <button type="button" key={d} aria-pressed={d === date} aria-label={`${longDay(d)}, ${entries.length} planned`} onClick={() => onPick(d)}
              className={[d === today && 'today', !strip && d.slice(0, 7) !== date.slice(0, 7) && 'outside'].filter(Boolean).join(' ')}>
              {strip ? <><span className="small" style={{ color: 'inherit' }}>{dayName(d)}</span><b>{dayOfMonth(d)}</b></> : dayOfMonth(d)}
              <span className="dots">{entries.slice(0, 3).map((e) => { const look = entryLook(e, state, '4px'); return <span key={e.key} className={`dot ${look.className}`} style={{ background: look.color ?? undefined } as CSSProperties} />; })}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Backlog({ items, today }: { items: Item[]; today: string }) {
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
              ? <button type="button" className="btn" onClick={() => void act(() => api('POST', `/items/${i.id}/answer`, { yes: true }), `${i.title} is yours.`)}>I’ll do it</button>
              : isOpen(i)
                ? <button type="button" className="btn" onClick={() => void act(() => api('PATCH', `/items/${i.id}`, { people: [state.me.id], date: today }), `${i.title} is yours, today.`)}>I’ll take it</button>
                : <button type="button" className="btn" onClick={() => void act(() => api('PATCH', `/items/${i.id}`, { date: today }), `${i.title} moved to today.`)}>Do it today</button>}
            <button type="button" className="btn soft" onClick={() => setSheet({ type: 'item', item: i, date: null })}>Plan it</button>
          </div>
        </article>
      ))}
    </>
  );
}
