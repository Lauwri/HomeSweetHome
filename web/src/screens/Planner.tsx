import { useRef, useState, type CSSProperties } from 'react';
import { addDays, dayOfMonth, entriesOn, monthGrid, weekStart, type Entry } from '../../../shared/calendar.ts';
import { api } from '../api.ts';
import { dayAndMonth, dayName, longDay } from '../format.ts';
import { entryLook, involved, isOpen, itemMeta, whoLabel } from '../model.ts';
import { go } from '../router.ts';
import { useStore } from '../store.tsx';
import { Chip, IconButton, Segments } from '../ui.tsx';
import { backlogOf, periodLabel, planPath, step, type View } from './Plan.tsx';
import { useEntryActions } from './Rows.tsx';

/** The calendar on a wide screen: pick something from the backlog, then choose where it goes. */
export function Planner({ view, date, today }: { view: Exclude<View, 'backlog'>; date: string; today: string }) {
  const { state, act, setSheet } = useStore();
  const [pickedId, setPicked] = useState<number | null>(null);
  const [person, setPerson] = useState<number | null>(null);
  const calendar = useRef<HTMLDivElement>(null);
  const backlog = backlogOf(state);
  const picked = backlog.find((i) => i.id === pickedId);
  const dinnerOn = (d: string) => state.meals.find((m) => m.date === d)?.title;
  const move = (to: string) => go(planPath(view, to), true);

  const shown = (d: string) => entriesOn(state, d).filter((e) => person === null || e.type === 'note' || e.item.everyone || isOpen(e.item) || involved(e.item).includes(person));
  const place = (d: string) => {
    if (!picked) return;
    void act(() => api('PATCH', `/items/${picked.id}`, { date: d }), `${picked.title} is planned for ${dayAndMonth(d)}.`).then((ok) => ok && setPicked(null));
  };

  return (
    <div className="stack wide planner-page" ref={calendar}>
      <header className="row wrap" style={{ gap: 12 }}>
        <IconButton icon="left" label={`Previous ${view}`} onClick={() => move(step(view, date, -1))} />
        <IconButton icon="right" label={`Next ${view}`} onClick={() => move(step(view, date, 1))} />
        <h1 className="grow" style={{ minWidth: 260 }}>{periodLabel(view, date)}</h1>
        <button type="button" className="btn soft" onClick={() => move(today)}>Today</button>
        <div style={{ width: 190 }}><Segments label="View" value={view} onChange={(v) => go(planPath(v, date), true)} options={[['week', 'Week'], ['month', 'Month']]} /></div>
      </header>
      <div className="chips" role="group" aria-label="Show person">
        <Chip on={person === null} onClick={() => setPerson(null)}>Everyone</Chip>
        {state.members.map((m) => <Chip key={m.id} on={person === m.id} onClick={() => setPerson(m.id)}>{m.name}</Chip>)}
        <p className="lead" role="status">{picked ? `“${picked.title}” is picked up. Choose a day for it.` : ''}</p>
      </div>
      <div className="planner">
        <div className="scroll">
          {view === 'week' && (
            <div className="week">
              {Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i)).map((d) => (
                <section key={d} className={d === today ? 'today' : ''} aria-label={longDay(d)}>
                  <h2>{dayName(d)} <span>{dayOfMonth(d)}</span></h2>
                  {shown(d).map((e) => <Pill key={e.key} entry={e} />)}
                  {picked ? <button type="button" className="drop" style={{ minHeight: 48 }} onClick={() => place(d)}>Put it here</button>
                    : <button type="button" className="icon-btn bare" aria-label={`Add something on ${longDay(d)}`} onClick={() => setSheet({ type: 'add', preset: { date: d } })}><span aria-hidden="true" style={{ fontSize: 22, color: 'var(--dash)' }}>+</span></button>}
                  {dinnerOn(d) && <button type="button" className="dinner" onClick={() => go('/food')}><span className="small">Dinner</span><br /><strong>{dinnerOn(d)}</strong></button>}
                </section>
              ))}
            </div>
          )}
          {view === 'month' && (
            <div className="big-month">
              {monthGrid(date).slice(0, 7).map((d) => <span key={d} aria-hidden="true">{dayName(d)}</span>)}
              {monthGrid(date).map((d) => {
                // Only a few fit, so what is still to do goes first.
                const entries = shown(d).sort((a, b) => +a.done - +b.done);
                return (
                  <section key={d} aria-label={longDay(d)} className={d === today ? 'today' : d.slice(0, 7) !== date.slice(0, 7) ? 'outside' : ''}>
                    <button type="button" className="whole-day" aria-label={picked ? `Put it on ${longDay(d)}` : `Add something on ${longDay(d)}`} onClick={() => (picked ? place(d) : setSheet({ type: 'add', preset: { date: d } }))} />
                    <h2><button type="button" aria-label={`Open the week of ${longDay(d)}`} onClick={() => go(planPath('week', d))}>{dayOfMonth(d)}</button></h2>
                    {entries.slice(0, 4).map((e) => <Pill key={e.key} entry={e} mini />)}
                    {entries.length > 4 && <button type="button" className="small" onClick={() => go(planPath('week', d))}>{entries.length - 4} more</button>}
                    {picked && <span className="drop" aria-hidden="true">Put it here</span>}
                  </section>
                );
              })}
            </div>
          )}
        </div>
        <aside className="stack backlog" aria-label="Backlog">
          <div className="row between"><h2>Backlog</h2><span className="small">{backlog.length} waiting</span></div>
          {!backlog.length && <p className="small">Anything you add without a day waits here.</p>}
          {backlog.map((i) => (
            <div key={i.id} className="stack" style={{ gap: 4 }}>
              <button type="button" className="card" aria-pressed={pickedId === i.id} onClick={() => {
                setPicked(pickedId === i.id ? null : i.id);
                // On a smaller screen the days are above the backlog.
                if (pickedId !== i.id) calendar.current?.scrollIntoView({ block: 'nearest' });
              }}>
                <strong>{i.title}</strong><span className="small">{[whoLabel(i, state.members), itemMeta(i, state.me)].filter(Boolean).join(', ')}</span>
              </button>
              {pickedId === i.id && <button type="button" className="btn soft" onClick={() => setSheet({ type: 'item', item: i, date: null })}>Open</button>}
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}

function Pill({ entry, mini }: { entry: Entry; mini?: boolean }) {
  const { state } = useStore();
  const { open } = useEntryActions();
  const look = entryLook(entry, state);
  return (
    <button type="button" className={`pill ${look.className}${mini ? ' mini ellipsis' : ''}`} title={mini ? entry.title : undefined} style={{ background: look.className ? undefined : look.color ?? undefined, '--list': look.color } as CSSProperties} onClick={() => open(entry)}>
      {mini ? <span className={entry.done ? 'done' : ''}>{entry.title}</span> : <><strong className={entry.done ? 'done' : ''}>{entry.title}</strong><span>{[entry.start, look.label].filter(Boolean).join(', ')}</span></>}
    </button>
  );
}
