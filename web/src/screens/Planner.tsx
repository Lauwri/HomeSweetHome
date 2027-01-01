import { useState, type CSSProperties } from 'react';
import { dayOfMonth, entriesOn, monthGrid, type Entry } from '../../../shared/calendar.ts';
import { dayName, longDay } from '../format.ts';
import { entryLook, involved, isOpen } from '../model.ts';
import { go } from '../router.ts';
import { useStore } from '../store.tsx';
import { Button, Chip, IconButton } from '../ui.tsx';
import { Backlog, backlogOf, DayNumber, EveryDay, isDaily, isOver, periodLabel, planPath, step, ViewSwitch, weekOf, type View } from './Plan.tsx';
import { useEntryActions } from './Rows.tsx';

/** The calendar on a wide screen. */
export function Planner({ view, date, today }: { view: View; date: string; today: string }) {
  const { state, setSheet } = useStore();
  const [person, setPerson] = useState<number | null>(null);
  const dinnerOn = (d: string) => state.meals.find((m) => m.date === d)?.title;
  const move = (to: string) => go(planPath(view, to), true);
  const shown = (d: string) => entriesOn(state, d).filter((e) => person === null || e.type === 'note' || e.item.everyone || isOpen(e.item) || involved(e.item).includes(person));
  const days = weekOf(date);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <header className="row wrap" style={{ gap: 12 }}>
        {view === 'backlog' ? <h2 className="grow">Backlog</h2> : (
          <>
            <IconButton icon="left" label={`Previous ${view}`} onClick={() => move(step(view, date, -1))} />
            <IconButton icon="right" label={`Next ${view}`} onClick={() => move(step(view, date, 1))} />
            <h2 className="grow">{periodLabel(view, date)}</h2>
            <Button kind="soft" onClick={() => move(today)}>Today</Button>
          </>
        )}
        <div style={{ width: 290 }}><ViewSwitch view={view} date={date} /></div>
      </header>
      {view === 'backlog' ? <div className="backlog"><Backlog items={backlogOf(state)} today={today} /></div> : (
        <div className="chips" role="group" aria-label="Show person">
          <Chip on={person === null} onClick={() => setPerson(null)}>Everyone</Chip>
          {state.members.map((m) => <Chip key={m.id} on={person === m.id} onClick={() => setPerson(m.id)}>{m.name}</Chip>)}
        </div>
      )}
      {view === 'week' && (
        <>
          <EveryDay days={days} entries={shown(days[6]!)} />
          <div className="days">
            {days.map((d) => {
              const entries = shown(d).filter((e) => !isDaily(e));
              return (
                <section key={d} className={`day${entries.length ? '' : ' quiet'}`} aria-label={longDay(d)}>
                  <button type="button" aria-label={`Open ${longDay(d)}`} onClick={() => setSheet({ type: 'day', date: d })}><DayNumber date={d} today={today} /></button>
                  <div className="grow row wrap" style={{ gap: 8 }}>{entries.length ? entries.map((e) => <Pill key={e.key} entry={e} over={isOver(e, today)} />) : 'Free'}</div>
                  {dinnerOn(d) && <button type="button" className="small dinner" onClick={() => go('/food')}>Dinner: {dinnerOn(d)}</button>}
                  <IconButton icon="plus" bare label={`Add something on ${longDay(d)}`} style={{ color: 'var(--dash)' }} onClick={() => setSheet({ type: 'add', preset: { date: d } })} />
                </section>
              );
            })}
          </div>
        </>
      )}
      {view === 'month' && (
        <div className="big-month">
          {monthGrid(date).slice(0, 7).map((d) => <span key={d} aria-hidden="true">{dayName(d)}</span>)}
          {monthGrid(date).map((d) => {
            // Only a few fit, so what is still to do goes first.
            const entries = shown(d).sort((a, b) => +a.done - +b.done);
            return (
              <section key={d} aria-label={longDay(d)} className={d === today ? 'today' : d.slice(0, 7) !== date.slice(0, 7) ? 'outside' : ''}>
                <button type="button" className="whole-day" aria-label={`Add something on ${longDay(d)}`} onClick={() => setSheet({ type: 'add', preset: { date: d } })} />
                <h2><button type="button" aria-label={`Open the week of ${longDay(d)}`} onClick={() => go(planPath('week', d))}>{dayOfMonth(d)}</button></h2>
                {entries.slice(0, 4).map((e) => <Pill key={e.key} entry={e} mini />)}
                {entries.length > 4 && <button type="button" className="small" onClick={() => go(planPath('week', d))}>{entries.length - 4} more</button>}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Pill({ entry, mini, over }: { entry: Entry; mini?: boolean; over?: boolean }) {
  const { state } = useStore();
  const { open } = useEntryActions();
  const look = entryLook(entry, state);
  return (
    <button type="button" className={`pill ${look.className}${mini ? ' mini ellipsis' : ''}${over ? ' over' : ''}`} title={mini ? entry.title : undefined} style={{ background: look.className || over ? undefined : look.color ?? undefined, '--list': look.color } as CSSProperties} onClick={() => open(entry)}>
      {mini ? <span className={entry.done ? 'done' : ''}>{entry.title}</span> : <><strong className={entry.done ? 'done' : ''}>{entry.title}</strong><span>{[entry.start, look.label].filter(Boolean).join(', ')}</span></>}
    </button>
  );
}
