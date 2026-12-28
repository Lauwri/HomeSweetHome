import { useState, type CSSProperties } from 'react';
import { addDays, dayOfMonth, entriesOn, monthGrid, weekStart, type Entry } from '../../../shared/calendar.ts';
import { api } from '../api.ts';
import { dayAndMonth, dayName, longDay } from '../format.ts';
import { entryLook, involved, isOpen, itemMeta, whoLabel } from '../model.ts';
import { go } from '../router.ts';
import { useStore } from '../store.tsx';
import { Chip, IconButton, Segments } from '../ui.tsx';
import { backlogOf, periodLabel, planPath, step, type View } from './Plan.tsx';
import { useEntryActions } from './Rows.tsx';
import { HourGrid, type Column } from './Timeline.tsx';

/** The calendar on a wide screen: pick something from the backlog, then choose where it goes. */
export function Planner({ view, date, today }: { view: Exclude<View, 'backlog'>; date: string; today: string }) {
  const { state, act, setSheet } = useStore();
  const [pickedId, setPicked] = useState<number | null>(null);
  const [person, setPerson] = useState<number | null>(null);
  const backlog = backlogOf(state);
  const picked = backlog.find((i) => i.id === pickedId);
  const dinnerOn = (d: string) => state.meals.find((m) => m.date === d)?.title;
  const move = (to: string) => go(planPath(view, to), true);

  const shown = (d: string) => entriesOn(state, d).filter((e) => person === null || e.type === 'note' || e.item.everyone || isOpen(e.item) || involved(e.item).includes(person));
  const place = (d: string, start: string | null = null, people?: number[]) => {
    if (!picked) return;
    void act(() => api('PATCH', `/items/${picked.id}`, { date: d, start, ...(people && { people }) }), `${picked.title} is planned for ${dayAndMonth(d)}${start ? ` at ${start}` : ''}.`).then((ok) => ok && setPicked(null));
  };

  return (
    <div className="stack wide">
      <header className="row wrap" style={{ gap: 12 }}>
        <IconButton icon="left" label={`Previous ${view}`} onClick={() => move(step(view, date, -1))} />
        <IconButton icon="right" label={`Next ${view}`} onClick={() => move(step(view, date, 1))} />
        <h1 className="grow" style={{ minWidth: 260 }}>{periodLabel(view, date)}</h1>
        <button type="button" className="btn soft" onClick={() => move(today)}>Today</button>
        <div style={{ width: 270 }}><Segments label="View" value={view} onChange={(v) => go(planPath(v, date), true)} options={[['day', 'Day'], ['week', 'Week'], ['month', 'Month']]} /></div>
      </header>
      <div className="chips" role="group" aria-label="Show person">
        <Chip on={person === null} onClick={() => setPerson(null)}>Everyone</Chip>
        {state.members.map((m) => <Chip key={m.id} on={person === m.id} onClick={() => setPerson(m.id)}>{m.name}</Chip>)}
        <p className="lead" role="status">{picked ? `“${picked.title}” is picked up. Choose ${view === 'day' ? 'a time and a person' : 'a day'} for it.` : ''}</p>
      </div>
      <div className="planner">
        <div className="scroll">
          {view === 'day' && dinnerOn(date) && <p className="small" style={{ paddingBottom: 10 }}>Dinner: {dinnerOn(date)}</p>}
          {view === 'day' && <Day key={date} date={date} entries={shown(date)} person={person} placing={!!picked} onPlace={place} onAdd={(start, people) => setSheet({ type: 'add', preset: { date, start, people } })} />}
          {view === 'week' && (
            <div className="week">
              {Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i)).map((d) => (
                <section key={d} className={d === today ? 'today' : ''} aria-label={longDay(d)}>
                  <h2><button type="button" onClick={() => go(planPath('day', d))}>{dayName(d)} <span>{dayOfMonth(d)}</span></button></h2>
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
                const entries = shown(d);
                return (
                  <section key={d} aria-label={longDay(d)} className={d === today ? 'today' : d.slice(0, 7) !== date.slice(0, 7) ? 'outside' : ''}>
                    <h3><button type="button" aria-label={`Open ${longDay(d)}`} onClick={() => go(planPath('day', d))}>{dayOfMonth(d)}</button></h3>
                    {entries.slice(0, 4).map((e) => <Pill key={e.key} entry={e} mini />)}
                    {entries.length > 4 && <button type="button" className="small" onClick={() => go(planPath('day', d))}>{entries.length - 4} more</button>}
                    {picked && <button type="button" className="drop" aria-label={`Put it on ${longDay(d)}`} onClick={() => place(d)}>Put it here</button>}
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
              <button type="button" className="card" aria-pressed={pickedId === i.id} onClick={() => setPicked(pickedId === i.id ? null : i.id)}>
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

interface DayProps { date: string; entries: Entry[]; person: number | null; placing: boolean; onPlace: (date: string, start: string | null, people?: number[]) => void; onAdd: (start: string, people?: number[]) => void }

/** A column for each person. Something several people share is in each of their columns. */
function Day({ date, entries, person, placing, onPlace, onAdd }: DayProps) {
  const { state } = useStore();
  const notes = entries.filter((e) => e.type === 'note');
  const columns: (Column & { color?: string; people?: number[] })[] = [
    ...state.members.filter((m) => person === null || m.id === person).map((m) => ({
      key: `m${m.id}`, name: m.name, color: m.color, people: [m.id], entries: entries.filter((e) => e.type === 'item' && (e.item.everyone || involved(e.item).includes(m.id))),
    })),
    { key: 'open', name: 'Nobody yet', people: [], entries: entries.filter((e) => e.type === 'item' && isOpen(e.item)) },
    ...(notes.length ? [{ key: 'notes', name: 'Notes', entries: notes }] : []),
  ];
  const template = { display: 'grid', gridTemplateColumns: `72px repeat(${columns.length}, minmax(0, 1fr))` };
  return (
    <div className="stack" style={{ minWidth: 72 + columns.length * 120 }}>
      <div style={template}><span />{columns.map((c) => <div className="row" style={{ gap: 8, fontWeight: 650, padding: '0 4px' }} key={c.key}>{c.color ? <span className="dot" style={{ background: c.color }} /> : c.key === 'open' ? <span className="dot open" /> : null}{c.name}</div>)}</div>
      {entries.some((e) => !e.start) && (
        <div style={template}><span className="small">Any time</span>{columns.map((c) => <div className="stack" style={{ gap: 4, padding: '0 4px' }} key={c.key}>{c.entries.filter((e) => !e.start).map((e) => <Pill key={e.key} entry={e} />)}</div>)}</div>
      )}
      <HourGrid date={date} columns={columns} hourHeight={44} placing={placing} onPick={(start, c) => { const { people } = c as (typeof columns)[number]; if (placing) onPlace(date, start, people); else onAdd(start, people); }} />
    </div>
  );
}
