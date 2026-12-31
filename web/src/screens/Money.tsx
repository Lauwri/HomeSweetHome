import { useEffect, useState } from 'react';
import { addMonths, monthStart } from '../../../shared/calendar.ts';
import { euros, parseEuros } from '../../../shared/money.ts';
import type { Bill, BillRepeat, Category, Expense, Money as MoneyState } from '../../../shared/types.ts';
import { api, messageOf } from '../api.ts';
import { inSentence, monthName, shortDay } from '../format.ts';
import { useNow } from '../hooks.ts';
import { go } from '../router.ts';
import { Loading } from '../Loading.tsx';
import { useStore } from '../store.tsx';
import { Chip, Chips, ConfirmButton, Foot, Form, IconButton, PageTitle, PeriodNav, Segments, Sheet } from '../ui.tsx';

type Editing = { type: 'expense'; expense: Expense | null } | { type: 'bill'; bill: Bill | null } | { type: 'budget' };

export function Money({ path }: { path: string }) {
  const { state } = useStore();
  const { today } = useNow();
  const [month, setMonth] = useState(monthStart(today));
  const [money, setMoney] = useState<MoneyState>();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const view = path === '/money/split' ? 'split' : 'budget';

  // `state` is new after every change in the household, so the figures here follow along.
  useEffect(() => {
    let current = true;
    api<MoneyState>('GET', `/money/${month.slice(0, 7)}`).then((m) => { if (current) { setMoney(m); setError(''); } }, (err) => { if (current) setError(messageOf(err)); });
    return () => { current = false; };
  }, [month, state]);

  const close = () => setEditing(null);
  return (
    <div className="stack wide">
      <PageTitle title="Money" />
      <Segments label="View" value={view} onChange={(v) => go(v === 'budget' ? '/money' : '/money/split', true)} options={[['budget', 'Shared budget'], ['split', 'Split costs']]} />
      {error && <p className="error" role="alert">{error}</p>}
      {!money && !error && <Loading />}
      {money && (view === 'budget' ? <Budget money={money} month={month} setMonth={setMonth} today={today} edit={setEditing} /> : <Split money={money} today={today} edit={setEditing} />)}
      {money && editing?.type === 'expense' && <ExpenseSheet money={money} expense={editing.expense} kind={view} today={today} close={close} />}
      {money && editing?.type === 'bill' && <BillSheet categories={money.categories} bill={editing.bill} today={today} close={close} />}
      {money && editing?.type === 'budget' && <BudgetSheet categories={money.categories} close={close} />}
    </div>
  );
}

function Bar({ part, whole, thin }: { part: number; whole: number; thin?: boolean }) {
  return <div className={`bar${thin ? ' thin' : ''}`}><div className={part > whole ? 'over' : ''} style={{ width: `${whole ? Math.min(100, (part / whole) * 100) : 0}%` }} /></div>;
}

function Budget({ money, month, setMonth, today, edit }: { money: MoneyState; month: string; setMonth: (m: string) => void; today: string; edit: (e: Editing) => void }) {
  const { state, act } = useStore();
  const spentIn = (id: number | null) => money.expenses.filter((e) => e.categoryId === id).reduce((n, e) => n + e.cents, 0);
  const total = money.categories.reduce((n, c) => n + c.cents, 0);
  const spent = money.expenses.reduce((n, e) => n + e.cents, 0);
  const rows = [...money.categories, ...(spentIn(null) ? [{ id: null, name: 'No category', cents: 0 }] : [])];
  return (
    <>
      <PeriodNav unit="month" label={monthName(month)} onStep={(n) => setMonth(addMonths(month, n))} back={month === monthStart(today) ? undefined : () => setMonth(monthStart(today))} />
      <section className="stack">
        <p className="figure">{total ? `${euros(total - spent)} ${spent > total ? 'over' : 'left'}` : `${euros(spent)} spent`}</p>
        {total > 0 && <><Bar part={spent} whole={total} /><p className="small">{euros(spent)} spent of {euros(total)}</p></>}
      </section>
      <button type="button" className="btn big" onClick={() => edit({ type: 'expense', expense: null })}>Add an expense</button>
      <section className="stack">
        <div className="row between"><h2>To pay</h2><button type="button" className="btn soft" onClick={() => edit({ type: 'bill', bill: null })}>Add a bill</button></div>
        {state.bills.length ? (
          <ul className="card" style={{ padding: '4px 14px' }}>
            {state.bills.map((b) => (
              <li className="row" style={{ minHeight: 60, padding: '8px 0' }} key={b.id}>
                <button type="button" className="grow" onClick={() => edit({ type: 'bill', bill: b })}><strong style={{ fontWeight: 550 }}>{b.title}</strong><br /><span className="amount">{euros(b.cents)}</span><br /><span className={b.due < today ? 'small error' : 'small'}>{b.due < today ? `Late, ${shortDay(b.due)}` : `Due ${inSentence(b.due, today)}`}{b.repeat && `, ${REPEATS.find(([r]) => r === b.repeat)![1].toLowerCase()}`}</span></button>
                <button type="button" className="btn soft" aria-label={`Mark ${b.title} paid`} onClick={() => void act(() => api('POST', `/money/bills/${b.id}/pay`, { due: b.due, date: today }), `${b.title} is paid and in the budget.`)}>Mark paid</button>
              </li>
            ))}
          </ul>
        ) : <p className="lead">No bills are waiting.</p>}
      </section>
      <section className="stack">
        <div className="row between"><h2>Where it went</h2><button type="button" className="btn soft" onClick={() => edit({ type: 'budget' })}>{total ? 'Edit budget' : 'Set a budget'}</button></div>
        <div className="card pad stack" style={{ gap: 14 }}>
          {rows.map((c) => (
            <div className="stack" style={{ gap: 6 }} key={c.id}>
              <div className="row between"><span>{c.name}</span><span className="amount" style={{ fontWeight: 500 }}>{euros(spentIn(c.id))}{c.cents > 0 && <span className="small"> of {euros(c.cents)}</span>}</span></div>
              {c.cents > 0 && <Bar thin part={spentIn(c.id)} whole={c.cents} />}
              {c.cents > 0 && spentIn(c.id) > c.cents && <span className="small error">{euros(spentIn(c.id) - c.cents)} over</span>}
            </div>
          ))}
        </div>
      </section>
      {money.expenses.length > 0 && (
        <section className="stack"><h2>Expenses</h2>
          <ul className="card" style={{ padding: '4px 14px' }}>{money.expenses.map((e) => (
            <li key={e.id}><button type="button" className="list-row" onClick={() => edit({ type: 'expense', expense: e })}><span className="grow"><strong style={{ fontWeight: 550 }}>{e.title}</strong><br /><span className="small">{[shortDay(e.date), money.categories.find((c) => c.id === e.categoryId)?.name].filter(Boolean).join(', ')}</span></span><span className="amount">{euros(e.cents)}</span></button></li>
          ))}</ul>
        </section>
      )}
    </>
  );
}

function Split({ money, today, edit }: { money: MoneyState; today: string; edit: (e: Editing) => void }) {
  const { state, act, setSheet } = useStore();
  const name = (id: number) => money.names[id] ?? 'Someone';
  const who = (id: number) => (id === state.me.id ? 'you' : name(id));
  const mine = money.balances.find((b) => b.id === state.me.id)?.cents ?? 0;
  const history = [
    ...money.splits.map((e) => ({ key: `e${e.id}`, date: e.date, e, s: undefined })),
    ...money.settlements.map((s) => ({ key: `s${s.id}`, date: s.date, s, e: undefined })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const alone = state.members.filter((m) => m.role === 'adult').length < 2;
  if (alone && !history.length) return <div className="stack" style={{ alignItems: 'flex-start' }}><p className="lead">Splitting costs needs another adult in the household.</p><button type="button" className="btn" onClick={() => setSheet({ type: 'household' })}>Add a person</button></div>;
  return (
    <>
      <p className="figure">{mine === 0 ? 'You are even' : mine > 0 ? `You are owed ${euros(mine)}` : `You owe ${euros(mine)}`}</p>
      {money.transfers.length > 0 && (
        <section className="stack"><h2>To settle up</h2>
          <ul className="card" style={{ padding: '4px 14px' }}>{money.transfers.map((t) => (
            <li className="row" style={{ minHeight: 60 }} key={`${t.from}-${t.to}`}>
              <span className="grow">{t.from === state.me.id ? 'You pay' : `${name(t.from)} pays`} {who(t.to)}</span><span className="amount">{euros(t.cents)}</span>
              <button type="button" className="btn soft" aria-label={`${name(t.from)} has paid ${name(t.to)}`} onClick={() => void act(() => api('POST', '/money/settlements', { ...t, date: today }), 'Settled.')}>Mark paid</button>
            </li>
          ))}</ul>
        </section>
      )}
      <button type="button" className="btn big" onClick={() => edit({ type: 'expense', expense: null })}>Add a split cost</button>
      {history.length > 0 && (
        <section className="stack"><h2>History</h2>
          <ul className="card" style={{ padding: '4px 14px' }}>{history.map(({ key, e, s }) => (e ? (
            <li key={key}><button type="button" className="list-row" onClick={() => edit({ type: 'expense', expense: e })}><span className="grow"><strong style={{ fontWeight: 550 }}>{e.title}</strong><br /><span className="small">{shortDay(e.date)}, {who(e.paidBy)} paid, split between {e.people.map(who).join(', ')}</span></span><span className="amount">{euros(e.cents)}</span></button></li>
          ) : s && (
            <li key={key} className="row" style={{ minHeight: 60 }}><span className="grow">{name(s.from)} paid {name(s.to)}<br /><span className="small">{shortDay(s.date)}, settled up</span></span><span className="amount">{euros(s.cents)}</span>
              <ConfirmButton label="Undo" confirm="Really?" onConfirm={() => void act(() => api('DELETE', `/money/settlements/${s.id}`), 'It is open again.')} /></li>
          )))}</ul>
        </section>
      )}
    </>
  );
}

const asText = (cents?: number) => (cents ? (cents / 100).toFixed(2) : '');
const BAD_AMOUNT = 'Write the amount as 12.50 or 12,50.';

function AmountField({ value, onChange, wrong, start }: { value: string; onChange: (v: string) => void; wrong: boolean; /** Start typing here. */ start: boolean }) {
  return <label className="field">Amount in euros<input className="input" data-start={start || undefined} required inputMode="decimal" placeholder="0.00" value={value} aria-invalid={wrong} onChange={(e) => onChange(e.target.value)} />{wrong && <span className="error small" role="alert">{BAD_AMOUNT}</span>}</label>;
}
const DayInput = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) =>
  <label className="field">{label}<input className="input" type="date" required value={value} onChange={(e) => onChange(e.target.value)} /></label>;
const categoryOptions = (categories: Category[]): [number | null, string][] => [...categories.map((c): [number, string] => [c.id, c.name]), [null, 'No category']];

function ExpenseSheet({ money, expense, kind, today, close }: { money: MoneyState; expense: Expense | null; kind: Expense['kind']; today: string; close: () => void }) {
  return <Sheet title={kind === 'budget' ? 'Shared expense' : 'Split cost'} onClose={close}><ExpenseForm money={money} expense={expense} kind={kind} today={today} close={close} /></Sheet>;
}

/** An expense in the sheet that adds anything. It is given what is already typed. */
export function AddExpense({ title, onTitle, close, split }: { title: string; onTitle: (title: string) => void; close: () => void; split: boolean }) {
  const { state } = useStore();
  const { today } = useNow();
  const [kind, setKind] = useState<Expense['kind']>(split ? 'split' : 'budget');
  const [money, setMoney] = useState<MoneyState>();
  const [error, setError] = useState('');
  useEffect(() => { api<MoneyState>('GET', `/money/${today.slice(0, 7)}`).then(setMoney, (err) => setError(messageOf(err))); }, [today]);
  if (!money) return error ? <p className="error" role="alert">{error}</p> : <Loading />;
  return (
    <>
      {state.members.filter((m) => m.role === 'adult').length > 1 && <Chips legend="Paid from" options={[['budget', 'Shared budget'], ['split', 'Split between us']]} value={kind} onChange={setKind} />}
      <ExpenseForm money={money} expense={null} kind={kind} today={today} title={title} onTitle={onTitle} close={close} />
    </>
  );
}

function ExpenseForm({ money, expense, kind, today, title: given = '', onTitle, close }: { money: MoneyState; expense: Expense | null; kind: Expense['kind']; today: string; title?: string; onTitle?: (title: string) => void; close: () => void }) {
  const { state, act } = useStore();
  const adults = state.members.filter((m) => m.role === 'adult');
  const [title, setTitle] = useState(expense?.title ?? given);
  const [amount, setAmount] = useState(asText(expense?.cents));
  const [date, setDate] = useState(expense?.date ?? today);
  const [categoryId, setCategoryId] = useState(expense ? expense.categoryId : money.categories[0]?.id ?? null);
  const [paidBy, setPaidBy] = useState(expense?.paidBy ?? state.me.id);
  const [people, setPeople] = useState(expense?.people ?? adults.map((m) => m.id));
  const [wrong, setWrong] = useState(false);
  // Someone who has left stays selectable on the expenses they were part of.
  const choices = [...new Set([...adults.map((m) => m.id), ...(expense ? [expense.paidBy, ...expense.people] : [])])].map((id): [number, string] => [id, id === state.me.id ? 'Me' : money.names[id] ?? 'Someone']);
  const cents = parseEuros(amount);
  const shared = people.some((p) => p !== paidBy);
  const save = () => {
    if (!cents) return setWrong(true);
    const body = { title, cents, date, paidBy, kind, categoryId: kind === 'budget' ? categoryId : null, people: kind === 'split' ? people : [] };
    return act(() => (expense ? api('PUT', `/money/expenses/${expense.id}`, body) : api('POST', '/money/expenses', body)), 'Saved.').then((ok) => ok && close());
  };
  return (
    <Form onSubmit={save}>
      <AmountField value={amount} onChange={(v) => { setAmount(v); setWrong(false); }} wrong={wrong} start={!expense} />
      <label className="field">What was it?<input className="input" required maxLength={200} placeholder={kind === 'budget' ? 'Groceries' : 'Birthday gift'} value={title} onChange={(e) => { setTitle(e.target.value); onTitle?.(e.target.value); }} /></label>
      {kind === 'budget' ? <Chips legend="Category" options={categoryOptions(money.categories)} value={categoryId} onChange={setCategoryId} /> : (
        <>
          <Chips legend="Who paid" options={choices} value={paidBy} onChange={setPaidBy} />
          <fieldset><legend>Split evenly between</legend><div className="chips">{choices.map(([id, label]) => <Chip key={id} on={people.includes(id)} onClick={() => setPeople(people.includes(id) ? people.filter((p) => p !== id) : [...people, id])}>{label}</Chip>)}</div>
            <p className="small" style={{ paddingTop: 6 }}>{!shared ? 'Choose who else shares this.' : cents ? `About ${euros(Math.round(cents / people.length))} each` : ''}</p></fieldset>
        </>
      )}
      <DayInput label="Day" value={date} onChange={setDate} />
      <Foot label={expense ? 'Save' : 'Add'} disabled={kind === 'split' && !shared} aside={expense && <ConfirmButton label="Delete" confirm="Really delete?" onConfirm={() => void act(() => api('DELETE', `/money/expenses/${expense.id}`), `${expense.title} is deleted.`).then((ok) => ok && close())} />} />
    </Form>
  );
}

const REPEATS: [BillRepeat | null, string][] = [[null, 'Once'], [1, 'Every month'], [3, 'Every 3 months'], [12, 'Every year']];

function BillSheet({ categories, bill, today, close }: { categories: Category[]; bill: Bill | null; today: string; close: () => void }) {
  const { act } = useStore();
  const [title, setTitle] = useState(bill?.title ?? '');
  const [amount, setAmount] = useState(asText(bill?.cents));
  const [due, setDue] = useState(bill?.due ?? today);
  const [repeat, setRepeat] = useState<BillRepeat | null>(bill?.repeat ?? null);
  const [categoryId, setCategoryId] = useState(bill ? bill.categoryId : categories.find((c) => c.name === 'Home')?.id ?? null);
  const [wrong, setWrong] = useState(false);
  const save = () => {
    const cents = parseEuros(amount);
    if (!cents) return setWrong(true);
    const body = { title, cents, due, repeat, categoryId };
    return act(() => (bill ? api('PUT', `/money/bills/${bill.id}`, body) : api('POST', '/money/bills', body)), 'Saved.').then((ok) => ok && close());
  };
  return (
    <Sheet title="Bill" onClose={close}>
      <Form onSubmit={save}>
        <AmountField value={amount} onChange={(v) => { setAmount(v); setWrong(false); }} wrong={wrong} start={!bill} />
        <label className="field">What is it for?<input className="input" required maxLength={200} placeholder="Electricity" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <DayInput label="Due" value={due} onChange={setDue} />
        <Chips legend="Comes" options={REPEATS} value={repeat} onChange={setRepeat} />
        <Chips legend="Category" options={categoryOptions(categories)} value={categoryId} onChange={setCategoryId} />
        <Foot label={bill ? 'Save' : 'Add'} aside={bill && <ConfirmButton label="Delete" confirm="Really delete?" onConfirm={() => void act(() => api('DELETE', `/money/bills/${bill.id}`), `${bill.title} is deleted.`).then((ok) => ok && close())} />} />
      </Form>
    </Sheet>
  );
}

function BudgetSheet({ categories, close }: { categories: Category[]; close: () => void }) {
  const { act } = useStore();
  const [rows, setRows] = useState(categories.map((c) => ({ id: c.id as number | null, name: c.name, amount: asText(c.cents) })));
  const [wrong, setWrong] = useState(false);
  const change = (i: number, c: Partial<(typeof rows)[number]>) => { setWrong(false); setRows(rows.map((r, j) => (j === i ? { ...r, ...c } : r))); };
  const save = () => {
    const zero = (t: string) => /^[0.,\s]*$/.test(t);
    if (rows.some((r) => !zero(r.amount) && parseEuros(r.amount) === null)) return setWrong(true);
    return act(() => api('PUT', '/money/categories', rows.map((r) => ({ id: r.id, name: r.name, cents: zero(r.amount) ? 0 : parseEuros(r.amount) }))), 'The budget is saved.').then((ok) => ok && close());
  };
  return (
    <Sheet title="Monthly budget" onClose={close}>
      <Form onSubmit={save}>
        <div className="stack" style={{ gap: 8 }}>
          {rows.map((r, i) => (
            <div className="row" style={{ gap: 8 }} key={r.id ?? `new${i}`}>
              <input className="input grow" required maxLength={60} aria-label={`Category ${i + 1}`} placeholder="Category" value={r.name} onChange={(e) => change(i, { name: e.target.value })} />
              <input className="input" style={{ width: 110 }} inputMode="decimal" aria-label={`Euros a month for ${r.name || `category ${i + 1}`}`} placeholder="€ a month" value={r.amount} onChange={(e) => change(i, { amount: e.target.value })} />
              <IconButton icon="close" bare label={`Remove ${r.name || 'category'}`} onClick={() => setRows(rows.filter((_, j) => j !== i))} />
            </div>
          ))}
        </div>
        {wrong && <p className="error" role="alert">{BAD_AMOUNT}</p>}
        <button type="button" className="btn soft" onClick={() => setRows([...rows, { id: null, name: '', amount: '' }])}>Add a category</button>
        <p className="small">Expenses stay when their category is removed.</p>
        <Foot label="Save" />
      </Form>
    </Sheet>
  );
}
