import { addDays, endOf, entriesOn, toMinutes, type Entry } from '../../../shared/calendar.ts';
import { euros } from '../../../shared/money.ts';
import type { State } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { inSentence, longDay } from '../format.ts';
import { useNow, useWide } from '../hooks.ts';
import { asksMe, involved, isMine, isOpen } from '../model.ts';
import { go } from '../router.ts';
import { nameOf, useStore } from '../store.tsx';
import { Button, PageBar, Tick } from '../ui.tsx';
import { AskCard, EntryRows, useEntryActions } from './Rows.tsx';
import { firstHour, HourGrid, type Column } from './Timeline.tsx';

/** Chores whose day has passed without being done. Repeating ones are left alone, since the next one is on its way. */
function lateChores(state: State, today: string): Entry[] {
  return state.items
    .filter((i) => i.kind === 'chore' && !i.done && !i.repeat && i.date && i.date < today && (isMine(i, state.me) || isOpen(i)))
    .map((item) => ({ type: 'item', key: `i${item.id}`, date: item.date!, title: item.title, start: item.start, end: item.end, done: false, item }));
}

function useDay() {
  const { state } = useStore();
  const { today } = useNow();
  const entries = entriesOn(state, today);
  const mine = entries.filter((e) => (e.type === 'note' ? true : isMine(e.item, state.me)));
  return { state, today, mine, others: entries.filter((e) => !mine.includes(e)), late: lateChores(state, today), asks: state.items.filter((i) => asksMe(i, state.me) && !i.done) };
}

/** Tonight's dinner and, for adults, the next bill when it is due within a week. */
function Cards({ today }: { today: string }) {
  const { state } = useStore();
  const meal = state.meals.find((m) => m.date === today);
  const bill = state.bills.find((b) => b.due <= addDays(today, 7));
  if (!meal && !bill) return null;
  return (
    <div className="cards">
      {meal && <button type="button" className="card pad" onClick={() => go('/food')}><span className="small">Dinner</span><br /><strong>{meal.title}</strong>{meal.cookId && <><br /><span className="small">{nameOf(state.members, meal.cookId)} cooks</span></>}</button>}
      {bill && <button type="button" className="card pad" onClick={() => go('/money')}><span className="small">{bill.due < today ? 'Late bill' : `Bill due ${inSentence(bill.due, today)}`}</span><br /><strong>{bill.title}</strong><br /><span className="small">{euros(bill.cents)}</span></button>}
    </div>
  );
}

const isToDo = (e: Entry) => !e.done && !(e.type === 'item' && e.item.kind === 'event');

const anyTime = (entries: Entry[]) => entries.filter((e) => !e.start);

/** The day's timeline for the whole household: one column on a phone, and one for each person on a wide screen. */
function ByTheHour({ today }: { today: string }) {
  const { state, setSheet } = useStore();
  const wide = useWide();
  const { minutes } = useNow();
  // Something that began last evening is here until it ends.
  const running = entriesOn(state, addDays(today, -1)).filter((e) => e.start && e.end && e.end < e.start && toMinutes(e.end) > minutes).map((e): Entry => ({ ...e, key: `y${e.key}`, start: '00:00' }));
  const entries = [...running, ...entriesOn(state, today).filter((e) => e.start)];
  const notes = entries.filter((e) => e.type === 'note');
  const columns: (Column & { color?: string; people?: number[] })[] = !wide ? [{ key: 'all', name: 'Everyone', entries }] : [
    ...state.members.map((m) => ({
      key: `m${m.id}`, name: m.name, color: m.color, people: [m.id], entries: entries.filter((e) => e.type === 'item' && (e.item.everyone || involved(e.item).includes(m.id))),
    })),
    { key: 'open', name: 'Nobody yet', people: [], entries: entries.filter((e) => e.type === 'item' && isOpen(e.item)) },
    ...(notes.length ? [{ key: 'notes', name: 'Notes', entries: notes }] : []),
  ];
  return (
    <section className="stack timeline">
      <h2>By the hour</h2>
      <div className="by-hour">
        <div className="stack" style={{ minWidth: wide ? 62 + columns.length * 130 : undefined }}>
          <HourGrid columns={columns} hourHeight={wide ? 44 : 60} header={wide && (
            <div style={{ display: 'grid', gridTemplateColumns: `62px repeat(${columns.length}, minmax(0, 1fr))` }}>
              <span />{columns.map((c) => <div className="row" style={{ gap: 8, fontWeight: 650, padding: '0 4px' }} key={c.key}>{c.color ? <span className="dot" style={{ background: c.color }} /> : c.key === 'open' ? <span className="dot open" /> : null}{c.name}</div>)}
            </div>
          )} onPick={(start, column) => setSheet({ type: 'add', preset: { date: today, start, people: columns.find((c) => c.key === column.key)?.people } })} />
        </div>
      </div>
    </section>
  );
}

export function Today() {
  const { state, today, mine, others, late, asks } = useDay();
  const { minutes } = useNow();
  const left = mine.filter(isToDo).length + late.length;
  // The timeline starts around now, so what is still to do from before that is listed instead.
  const missed = mine.filter((e) => isToDo(e) && e.start && endOf(e) <= firstHour(minutes) * 60);
  return (
    <div className="stack wide today-page">
      <PageBar><h2>{longDay(today)}</h2><p className="small">{left ? `${left} ${left === 1 ? 'thing' : 'things'} to do` : `All clear, ${state.me.name}`}</p></PageBar>
      {asks.map((i) => <AskCard key={i.id} item={i} today={today} />)}
      <Cards today={today} />
      <div className="lists">
      {late.length > 0 && <section className="stack"><h2>Left from before</h2><EntryRows entries={late} late /></section>}
      {missed.length > 0 && <section className="stack"><h2>From earlier today</h2><EntryRows entries={missed} /></section>}
      {anyTime(mine).length > 0 && <section className="stack"><h2>Yours, any time</h2><EntryRows entries={anyTime(mine)} /></section>}
      {anyTime(others).length > 0 && <section className="stack"><h2>Everyone else, any time</h2><EntryRows entries={anyTime(others)} /></section>}
      </div>
      {!mine.length && !others.length && !late.length && <p className="lead">Nothing is planned for today. Tap + to add something, or tap an hour below.</p>}
      <ByTheHour today={today} />
    </div>
  );
}

export function ChildToday() {
  const { state, today, mine, late, asks } = useDay();
  const { act } = useStore();
  const { toggle, open } = useEntryActions();
  const jobs = [...late.filter((e) => e.type === 'item' && !isOpen(e.item)), ...mine.filter((e) => e.type === 'item')];
  const notes = mine.filter((e) => e.type === 'note');
  const left = jobs.filter(isToDo).length;
  const tomorrow = entriesOn(state, addDays(today, 1)).filter((e) => e.type === 'item' && isMine(e.item, state.me));
  const help = state.items.filter((i) => i.kind === 'chore' && isOpen(i) && !i.done && !i.repeat && (!i.date || i.date <= addDays(today, 6)) && !i.people.some((p) => p.id === state.me.id)).slice(0, 4);
  return (
    <div className="stack wide">
      <PageBar><h2>{longDay(today)}</h2><p className="small">{left ? `Hi ${state.me.name}, ${left} to do` : `All done, ${state.me.name}!`}</p></PageBar>
      {asks.map((i) => <AskCard key={i.id} item={i} today={today} />)}
      {jobs.length > 0 && (
        <section className="stack"><h2>Today</h2>
          {jobs.map((e) => (
            <article className="card row" style={{ padding: '10px 16px 10px 8px', minHeight: 80 }} key={e.key}>
              {e.type === 'item' && e.item.kind === 'event' ? <time style={{ width: 60, textAlign: 'center', fontWeight: 600 }}>{e.start ?? 'Today'}</time> : <Tick large done={e.done} label={e.title} onClick={() => toggle(e)} />}
              <button type="button" className="grow" onClick={() => open(e)}><span className={e.done ? 'done' : ''} style={{ fontSize: 20, fontWeight: 600 }}>{e.title}</span>{e.start && !(e.type === 'item' && e.item.kind === 'event') && <><br />{e.start}</>}</button>
            </article>
          ))}
        </section>
      )}
      {notes.length > 0 && <section className="stack"><h2>Notes for today</h2><EntryRows entries={notes} /></section>}
      {tomorrow.length > 0 && <section className="stack"><h2>Tomorrow</h2><ul className="card" style={{ padding: '6px 16px' }}>{tomorrow.map((e) => <li key={e.key} className="row" style={{ minHeight: 48 }}><time style={{ width: 52 }}>{e.start}</time><strong>{e.title}</strong></li>)}</ul></section>}
      {help.length > 0 && <section className="stack"><h2>Want to help?</h2>{help.map((i) => (
        <div className="waiting row" key={i.id}><span className="grow" style={{ fontSize: 17, fontWeight: 550 }}>{i.title}</span>
          <Button onClick={() => void act(() => api('PATCH', `/items/${i.id}`, { people: [state.me.id], date: i.date && i.date >= today ? i.date : today }), `${i.title} is yours. Thank you!`)}>I’ll take it</Button></div>
      ))}</section>}
      <Cards today={today} />
    </div>
  );
}
