import { useState } from 'react';
import { AISLES, type Aisle } from '../../../shared/aisles.ts';
import { addDays, dayOfMonth, weekStart } from '../../../shared/calendar.ts';
import type { Ingredient, Meal, ShoppingItem } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { dayName, longDay } from '../format.ts';
import { useNow } from '../hooks.ts';
import { go } from '../router.ts';
import { nameOf, useStore } from '../store.tsx';
import { Chip, Chips, ConfirmButton, Foot, Form, PageTitle, PeriodNav, Segments, Sheet, Submit, Tick } from '../ui.tsx';
import { periodLabel } from './Plan.tsx';

export function Food({ path }: { path: string }) {
  const { state } = useStore();
  const view = path === '/food/shopping' ? 'shopping' : 'meals';
  const left = state.shopping.filter((s) => !s.done).length;
  return (
    <div className="stack wide">
      <PageTitle title="Food" />
      <Segments label="View" value={view} onChange={(v) => go(v === 'meals' ? '/food' : '/food/shopping', true)} options={[['meals', 'Meals'], ['shopping', left ? `Shopping, ${left}` : 'Shopping']]} />
      {view === 'meals' ? <Meals /> : <Shopping />}
    </div>
  );
}

function Meals() {
  const { state, act } = useStore();
  const { today } = useNow();
  const [week, setWeek] = useState(weekStart(today));
  const [editing, setEditing] = useState<string | null>(null);
  const adult = state.me.role === 'adult';
  return (
    <>
      <PeriodNav unit="week" label={periodLabel('week', week)} onStep={(n) => setWeek(addDays(week, 7 * n))} back={week === weekStart(today) ? undefined : () => setWeek(weekStart(today))} />
      <ul className="card" style={{ padding: '4px 14px' }}>
        {Array.from({ length: 7 }, (_, i) => addDays(week, i)).map((date) => {
          const meal = state.meals.find((m) => m.date === date);
          const text = meal ? <><span style={{ fontWeight: 550 }}>{meal.title}</span>{meal.cookId && <><br /><span className="small">{nameOf(state.members, meal.cookId)} cooks</span></>}</> : <span className="muted">{adult ? 'Pick a meal' : 'Nothing picked'}</span>;
          return (
            <li key={date} className="row" style={{ minHeight: meal ? 62 : 48 }}>
              <span className="small" style={{ width: 56, fontWeight: date === today ? 800 : 600, color: date === today ? 'var(--primary)' : undefined }}>{dayName(date)} {dayOfMonth(date)}</span>
              {adult ? <button type="button" className="grow tall" aria-label={meal ? `Change ${meal.title}, ${longDay(date)}` : `Pick a meal for ${longDay(date)}`} onClick={() => setEditing(date)}>{text}</button> : <span className="grow">{text}</span>}
              {adult && meal && meal.ingredients.length > 0 && (meal.shopped ? <span className="small">On the list</span>
                : <button type="button" className="btn soft" onClick={() => void act(() => api('POST', `/meals/${date}/shop`), `What ${meal.title} needs is on the shopping list.`)}>Add to list</button>)}
            </li>
          );
        })}
      </ul>
      {editing && <MealSheet date={editing} meal={state.meals.find((m) => m.date === editing)} close={() => setEditing(null)} />}
    </>
  );
}

function MealSheet({ date, meal, close }: { date: string; meal?: Meal; close: () => void }) {
  const { state, act } = useStore();
  const [title, setTitle] = useState(meal?.title ?? '');
  const [cookId, setCookId] = useState<number | null>(meal?.cookId ?? null);
  const [rows, setRows] = useState<Ingredient[]>([...(meal?.ingredients ?? []), { title: '', qty: '' }]);
  // The latest version of each earlier meal, to pick again with its ingredients.
  const before = [...new Map(state.meals.filter((m) => m.date !== date).map((m) => [m.title.toLowerCase(), m])).values()].slice(-8).reverse();
  const change = (i: number, c: Partial<Ingredient>) => setRows((old) => {
    const next = old.map((r, j) => (j === i ? { ...r, ...c } : r));
    return next.at(-1)!.title ? [...next, { title: '', qty: '' }] : next;
  });
  const save = () => act(() => api('PUT', `/meals/${date}`, { title, cookId, ingredients: rows.filter((r) => r.title.trim()) }), `${title.trim()} is planned for ${longDay(date)}.`).then((ok) => ok && close());
  return (
    <Sheet title={longDay(date)} onClose={close}>
      <Form onSubmit={save}>
        <input className="input headline" required maxLength={200} aria-label="Meal" placeholder="What is for dinner?" data-start={!meal || undefined} value={title} onChange={(e) => setTitle(e.target.value)} />
        {!meal && before.length > 0 && (
          <fieldset><legend>Had before</legend><div className="chips">{before.map((m) => <Chip key={m.id} on={title === m.title} onClick={() => { setTitle(m.title); setRows([...m.ingredients, { title: '', qty: '' }]); }}>{m.title}</Chip>)}</div></fieldset>
        )}
        <Chips legend="Who cooks" options={[[null, 'Not decided'], ...state.members.map((m): [number, string] => [m.id, m.name])]} value={cookId} onChange={setCookId} />
        <fieldset>
          <legend>What it needs</legend>
          <div className="stack" style={{ gap: 8 }}>
            {rows.map((r, i) => (
              <div className="row" style={{ gap: 8 }} key={i}>
                <input className="input grow" maxLength={200} aria-label={`Ingredient ${i + 1}`} placeholder="Ingredient" value={r.title} onChange={(e) => change(i, { title: e.target.value })} />
                <input className="input" style={{ width: 100 }} maxLength={60} aria-label={`Amount ${i + 1}`} placeholder="Amount" value={r.qty} onChange={(e) => change(i, { qty: e.target.value })} />
              </div>
            ))}
          </div>
        </fieldset>
        <Foot label="Save" aside={meal && <ConfirmButton label="Remove this meal" confirm="Really remove?" onConfirm={() => void act(() => api('DELETE', `/meals/${date}`), `${meal.title} is removed.`).then((ok) => ok && close())} />} />
      </Form>
    </Sheet>
  );
}

function Shopping() {
  const { state, act } = useStore();
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<ShoppingItem | null>(null);
  const done = state.shopping.filter((s) => s.done);
  const row = (s: ShoppingItem) => {
    const set = (to: boolean) => api('PATCH', `/shopping/${s.id}`, { done: to });
    return (
      <li className="item" key={s.id}>
        <Tick done={s.done} label={s.title} onClick={() => void (s.done ? act(() => set(false)) : act(() => set(true), `${s.title} is ticked.`, () => set(false)))} />
        <button type="button" className="text" onClick={() => setEditing(s)}><span className={s.done ? 'done' : ''}>{s.title}</span></button>
        <span className="small">{s.qty}</span>
      </li>
    );
  };
  return (
    <>
      <Form className="row" onSubmit={() => act(() => api('POST', '/shopping', { title: draft })).then((ok) => ok && setDraft(''))}>
        <input className="input grow" required maxLength={200} aria-label="Add an item" placeholder="Add an item" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <Submit>Add</Submit>
      </Form>
      {!state.shopping.length && <p className="lead">The list is empty. Add things here, or from a planned meal.</p>}
      {state.shopping.length > done.length && (
        <div className="card shopping">
          {AISLES.map((aisle) => {
            const items = state.shopping.filter((s) => s.aisle === aisle && !s.done);
            return items.length > 0 && <section key={aisle}><h2>{aisle}</h2><ul>{items.map(row)}</ul></section>;
          })}
        </div>
      )}
      {done.length > 0 && (
        <section className="stack">
          <div className="row between"><h2>In the basket</h2><button type="button" className="btn soft" onClick={() => void act(() => api('DELETE', '/shopping/done'), 'The list is tidied up.')}>Clear {done.length} ticked</button></div>
          <ul className="card shopping">{done.map(row)}</ul>
        </section>
      )}
      {editing && <ShoppingSheet item={editing} close={() => setEditing(null)} />}
    </>
  );
}

function ShoppingSheet({ item, close }: { item: ShoppingItem; close: () => void }) {
  const { act } = useStore();
  const [title, setTitle] = useState(item.title);
  const [qty, setQty] = useState(item.qty);
  const [aisle, setAisle] = useState<Aisle>(item.aisle);
  return (
    <Sheet title="Shopping" onClose={close}>
      <Form onSubmit={() => act(() => api('PATCH', `/shopping/${item.id}`, { title, qty, ...(aisle !== item.aisle && { aisle }) }), 'Saved.').then((ok) => ok && close())}>
        <label className="field">Item<input className="input" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="field">Amount<input className="input" maxLength={60} placeholder="2, 500 g, 1 pack" value={qty} onChange={(e) => setQty(e.target.value)} /></label>
        <Chips legend="Where it is in the shop" options={AISLES.map((a) => [a, a])} value={aisle} onChange={setAisle} />
        <Foot label="Save" aside={<button type="button" className="btn danger" onClick={() => void act(() => api('DELETE', `/shopping/${item.id}`), `${item.title} is off the list.`).then((ok) => ok && close())}>Take off the list</button>} />
      </Form>
    </Sheet>
  );
}
