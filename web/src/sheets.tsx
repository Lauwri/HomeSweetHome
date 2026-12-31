import { useState } from 'react';
import { ICONS, LIST_COLORS, type Item, type Note, type NoteList } from '../../shared/types.ts';
import { api } from './api.ts';
import { longDay, REPEATS } from './format.ts';
import { useNow } from './hooks.ts';
import { asksMe, involved, whoLabel } from './model.ts';
import { go } from './router.ts';
import { AddExpense } from './screens/Money.tsx';
import { AskCard } from './screens/Rows.tsx';
import { PeopleEditor } from './screens/People.tsx';
import { useStore, type NewItem } from './store.tsx';
import { Chip, Chips, ConfirmButton, DateField, Foot, FoldChips, Form, Icon, Segments, Sheet, Submit, TimeFold } from './ui.tsx';

export function Sheets() {
  const { sheet, setSheet } = useStore();
  const close = () => setSheet(null);
  switch (sheet?.type) {
    case 'add': return <AddSheet preset={sheet.preset} close={close} />;
    case 'item': return <ItemSheet item={sheet.item} date={sheet.date} close={close} />;
    case 'note': return <NoteSheet note={sheet.note} close={close} />;
    case 'list': return <ListSheet list={sheet.list} close={close} />;
    case 'household': return <HouseholdSheet close={close} />;
    default: return null;
  }
}

type Draft = Pick<Item, 'title' | 'everyone' | 'date' | 'start' | 'end' | 'repeat' | 'adultsOnly'> & { people: number[] };

/** Who, when and how often: shared by adding and changing. */
function ItemFields({ draft, set, kind, today }: { draft: Draft; set: (change: Partial<Draft>) => void; kind: Item['kind']; today: string }) {
  const { state } = useStore();
  const adult = state.me.role === 'adult';
  const choices = adult ? [state.me, ...state.members.filter((m) => m.id !== state.me.id)] : [state.me];
  const toggle = (id: number) => set({ everyone: false, people: draft.people.includes(id) ? draft.people.filter((p) => p !== id) : [...draft.people, id] });
  const canLimit = kind === 'chore' && adult && !draft.everyone;
  const others = kind === 'chore' && draft.people.some((id) => id !== state.me.id);
  return (
    <>
      <fieldset>
        <legend>Who{adult && <span className="small"> one or more</span>}</legend>
        <div className="chips">
          <Chip on={!draft.everyone && !draft.people.length} onClick={() => set({ everyone: false, people: [] })}>{kind === 'chore' ? 'Anyone' : 'Nobody yet'}</Chip>
          {choices.map((m) => <Chip key={m.id} dot={m.color} on={draft.people.includes(m.id)} onClick={() => toggle(m.id)}>{m.id === state.me.id ? 'Me' : m.name}</Chip>)}
          {(adult || draft.everyone) && <Chip on={draft.everyone} onClick={() => { if (adult) set({ everyone: true, people: [] }); }}>Everyone</Chip>}
        </div>
        {others && <p className="small" style={{ paddingTop: 6 }}>Others are asked first, and can say no.</p>}
      </fieldset>
      <DateField legend={draft.repeat ? 'First day' : 'When'} none="Someday" value={draft.date} today={today} onChange={(date) => set(date ? { date } : { date, start: null, end: null, repeat: null })} />
      {(draft.date || canLimit) && (
        <div className="card folds">
          {draft.date && <TimeFold start={draft.start} end={draft.end} onChange={(start, end) => set({ start, end })} />}
          {draft.date && <FoldChips label="Repeats" options={REPEATS} value={draft.repeat} onChange={(repeat) => set({ repeat })} />}
          {canLimit && <FoldChips label="Who can take it" options={[[false, 'Everyone'], [true, 'Adults only']]} value={draft.adultsOnly} onChange={(adultsOnly) => set({ adultsOnly })} />}
        </div>
      )}
    </>
  );
}
const cleanTimes = <T extends { start: string | null; end: string | null }>(d: T): T => (d.start && d.end !== d.start ? d : { ...d, end: null });
const EXAMPLES = { chore: 'Water the plants', event: 'Dinner with friends', shopping: 'Milk', note: 'Ideas for the garden', expense: '' };

function AddSheet({ preset, close }: { preset: NewItem; close: () => void }) {
  const { state, act } = useStore();
  const { today } = useNow();
  const [kind, setKind] = useState<NonNullable<NewItem['kind']>>(preset.kind ?? 'chore');
  const [listId, setListId] = useState(preset.listId ?? state.lists[0]?.id ?? 0);
  const [draft, setDraft] = useState<Draft>({
    title: '', everyone: false, people: preset.people?.filter((id) => state.me.role === 'adult' || id === state.me.id) ?? [], date: preset.date === undefined ? today : preset.date,
    start: preset.start ?? null, end: null, repeat: null, adultsOnly: false,
  });
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const note = kind === 'note';

  const kinds: [typeof kind, string][] = [['chore', 'Chore'], ['event', 'Event'], ['shopping', 'Shopping'], ['note', 'Note'], ...(state.me.role === 'adult' ? [['expense', 'Expense'] as [typeof kind, string]] : [])];

  const save = async () => {
    const { title, date, start, end } = cleanTimes(draft);
    if (kind === 'shopping') {
      if (await act(() => api('POST', '/shopping', { title }), `${title.trim()} is on the shopping list.`)) close();
      return;
    }
    const where = note ? state.lists.find((l) => l.id === listId)?.name : date ? longDay(date) : 'the backlog';
    const ok = await act(() => (note ? api('POST', '/notes', { listId, title, date, start, end }) : api('POST', '/items', { ...cleanTimes(draft), kind })), `${title.trim()} is added to ${where}.`);
    if (ok) close();
  };
  return (
    <Sheet title="Add" onClose={close}>
      <Segments fit label="What to add" value={kind} options={kinds} onChange={(k) => { setKind(k); if (k === 'note' && kind !== 'note' && !preset.start) set({ date: null, start: null, end: null }); }} />
      {kind === 'expense' ? <AddExpense title={draft.title} onTitle={(title) => set({ title })} close={close} split={!!preset.split} /> : <Form onSubmit={save}>
        <input className="input headline" data-start required maxLength={200} aria-label="What is it?" placeholder={EXAMPLES[kind]} value={draft.title} onChange={(e) => set({ title: e.target.value })} />
        {note ? (
          <>
            {state.lists.length ? <Chips legend="List" options={state.lists.map((l) => [l.id, l.name])} value={listId} onChange={setListId} /> : <p>Notes live in lists. Make your first list under Notes.</p>}
            <DateField legend="Remind on" none="No day" value={draft.date} today={today} onChange={(date) => set({ date, ...(!date && { start: null, end: null }) })} />
            {draft.date && <div className="card folds"><TimeFold start={draft.start} end={draft.end} onChange={(start, end) => set({ start, end })} /></div>}
          </>
        ) : kind !== 'shopping' && <ItemFields draft={draft} set={set} kind={kind} today={today} />}
        <Foot label="Add" disabled={note && !state.lists.length} />
      </Form>}
    </Sheet>
  );
}

function ItemSheet({ item: opened, date, close }: { item: Item; date: string | null; close: () => void }) {
  const { state, act } = useStore();
  const { today } = useNow();
  const item = state.items.find((i) => i.id === opened.id) ?? opened;
  const original: Draft = {
    title: item.title, everyone: item.everyone, people: involved(item), date: item.date, start: item.start, end: item.end,
    repeat: item.repeat, adultsOnly: item.adultsOnly,
  };
  const [changes, setChanges] = useState<Partial<Draft>>({});
  const draft = { ...original, ...changes };
  const me = state.me;
  const adult = me.role === 'adult';
  const canEdit = adult || item.createdBy === me.id || involved(item).includes(me.id) || (item.kind === 'chore' && !item.everyone && !involved(item).length);
  const done = item.repeat ? !!date && state.ticks.includes(`${item.id}:${date}`) : item.done;
  const run = async (change: () => Promise<unknown>, message?: string, undo?: () => Promise<unknown>) => { if (await act(change, message, undo)) close(); };
  const setDone = (to: boolean) => api('PUT', `/items/${item.id}/done`, { done: to, date });

  const save = () => {
    if (!Object.keys(changes).length) return close();
    // Only what was changed is sent, so that two people editing at once do not undo each other.
    const timed = 'start' in changes || 'end' in changes ? { start: draft.start, end: cleanTimes(draft).end } : {};
    return run(() => api('PATCH', `/items/${item.id}`, { ...changes, ...timed }), 'Saved.');
  };
  return (
    <Sheet title={item.kind === 'chore' ? 'Chore' : 'Event'} onClose={close} dirty={Object.keys(changes).length > 0}>
      {asksMe(item, me) && <AskCard item={item} today={today} onAnswered={close} />}
      {item.kind === 'chore' && (canEdit || item.everyone) && (
        <button type="button" className={`btn big${done ? ' soft' : ''}`} onClick={() => void (done ? run(() => setDone(false)) : run(() => setDone(true), `${item.title} is done.`, () => setDone(false)))}>
          {done ? 'Not done after all' : item.repeat && date && date !== today ? `Mark done for ${longDay(date)}` : 'Mark done'}
        </button>
      )}
      {canEdit ? (
        <Form onSubmit={save}>
          <input className="input headline" required maxLength={200} aria-label="Name" value={draft.title} onChange={(e) => setChanges({ ...changes, title: e.target.value })} />
          <p className="small" style={{ marginTop: -10 }}>{whoLabel(item, state.members)}</p>
          <ItemFields draft={draft} set={(c) => setChanges((old) => ({ ...old, ...c }))} kind={item.kind} today={today} />
          <Foot label="Save" aside={(adult || item.createdBy === me.id) && <ConfirmButton label="Delete" confirm={item.repeat ? 'Delete it on every day?' : 'Really delete?'} onConfirm={() => void run(() => api('DELETE', `/items/${item.id}`), `${item.title} is deleted.`)} />} />
        </Form>
      ) : <div><p style={{ fontSize: 20, fontWeight: 600 }}>{item.title}</p><p className="lead">{[whoLabel(item, state.members), date && longDay(date), item.start].filter(Boolean).join(', ')}</p></div>}
    </Sheet>
  );
}

function NoteSheet({ note, close }: { note: Note; close: () => void }) {
  const { state, act } = useStore();
  const { today } = useNow();
  const [changes, setChanges] = useState<Partial<Note>>({});
  const draft = { ...note, ...changes };
  const set = (c: Partial<Note>) => setChanges((old) => ({ ...old, ...c }));
  const run = async (change: () => Promise<unknown>, message: string) => { if (await act(change, message)) close(); };
  return (
    <Sheet title="Note" onClose={close} dirty={Object.keys(changes).length > 0}>
      <Form onSubmit={() => {
        if (!Object.keys(changes).length) return close();
        const timed = 'start' in changes || 'end' in changes ? { start: draft.start, end: cleanTimes(draft).end } : {};
        return run(() => api('PATCH', `/notes/${note.id}`, { ...changes, ...timed }), 'Saved.');
      }}>
        <input className="input headline" required maxLength={200} aria-label="Title" value={draft.title} onChange={(e) => set({ title: e.target.value })} />
        <label className="field">More<textarea className="input" maxLength={5000} placeholder="Details, if you need them" value={draft.body} onChange={(e) => set({ body: e.target.value })} /></label>
        <DateField legend="Remind on" none="No day" value={draft.date} today={today} onChange={(date) => set({ date, ...(!date && { start: null, end: null }) })} />
        {draft.date && <div className="card folds"><TimeFold start={draft.start} end={draft.end} onChange={(start, end) => set({ start, end })} /></div>}
        <fieldset><legend>Mark as</legend><div className="chips">
          <Chip on={draft.flagged} onClick={() => set({ flagged: !draft.flagged })}>Flagged</Chip><Chip on={draft.urgent} onClick={() => set({ urgent: !draft.urgent })}>Urgent</Chip><Chip on={draft.done} onClick={() => set({ done: !draft.done })}>Completed</Chip>
        </div></fieldset>
        <Chips legend="List" options={state.lists.map((l) => [l.id, l.name])} value={draft.listId} onChange={(listId) => set({ listId })} />
        <Foot label="Save" aside={<ConfirmButton label="Delete" confirm="Really delete?" onConfirm={() => void run(() => api('DELETE', `/notes/${note.id}`), `${note.title} is deleted.`)} />} />
      </Form>
    </Sheet>
  );
}

const COLOR_NAMES = ['Green', 'Blue', 'Red', 'Purple', 'Amber', 'Teal'];

function ListSheet({ list, close }: { list: NoteList | null; close: () => void }) {
  const { state, act } = useStore();
  const [name, setName] = useState(list?.name ?? '');
  const [icon, setIcon] = useState<string>(list?.icon ?? 'list');
  const [color, setColor] = useState<string>(list?.color ?? LIST_COLORS[1]);
  const [share, setShare] = useState<NoteList['share']>(list?.share ?? 'all');
  const mine = !list || list.ownerId === state.me.id || (list.ownerId === null && list.share === 'all');
  const shares: [NoteList['share'], string][] = [['all', 'Everyone'], ['me', 'Only me'], ...state.members.filter((m) => m.id !== state.me.id).map((m): [number, string] => [m.id, `Me and ${m.name}`])];
  const save = async () => {
    const body = { name, icon, color, ...(mine && { share }) };
    if (await act(() => (list ? api('PATCH', `/lists/${list.id}`, body) : api<{ id: number }>('POST', '/lists', body).then(({ id }) => go(`/notes/${id}`))), list ? 'Saved.' : `${name.trim()} is ready.`)) close();
  };
  return (
    <Sheet title={list ? 'Edit list' : 'New list'} onClose={close}>
      <Form onSubmit={save}>
        <label className="field">Name<input className="input" required maxLength={60} data-start={!list || undefined} placeholder="Summer cottage" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <fieldset><legend>Icon</legend><div className="chips">{ICONS.map((i) => <button type="button" key={i} className="swatch" aria-label={i} aria-pressed={icon === i} style={icon === i ? { background: color, color: '#fff' } : undefined} onClick={() => setIcon(i)}><Icon name={i} /></button>)}</div></fieldset>
        <fieldset><legend>Colour</legend><div className="chips">{LIST_COLORS.map((c, i) => <button type="button" key={c} className="swatch" aria-label={COLOR_NAMES[i]} aria-pressed={color === c} style={{ background: c, color: '#fff' }} onClick={() => setColor(c)}>{color === c && <Icon name="check" weight={3} />}</button>)}</div></fieldset>
        {mine && <Chips legend="Who sees it" options={shares} value={share} onChange={setShare} />}
        <Foot label={list ? 'Save' : 'Create list'} aside={list && <ConfirmButton label="Delete list" confirm="Delete it and its notes?" onConfirm={() => void act(() => api('DELETE', `/lists/${list.id}`), `${list.name} is deleted.`).then((ok) => { if (ok) { close(); go('/notes', true); } })} />} />
      </Form>
    </Sheet>
  );
}

function HouseholdSheet({ close }: { close: () => void }) {
  const { state, act } = useStore();
  const [home, setHome] = useState(state.household.name);
  const [name, setName] = useState(state.me.name);
  const adult = state.me.role === 'adult';
  const changed = name !== state.me.name || home !== state.household.name;
  const save = () => act(async () => {
    if (adult && home !== state.household.name) await api('PATCH', '/household', { name: home });
    if (name !== state.me.name) await api('PATCH', `/members/${state.me.id}`, { name });
  }, 'Saved.');
  return (
    <Sheet title={state.household.name} onClose={close} dirty={changed}>
      <PeopleEditor />
      <Form className="stack" onSubmit={save}>
        {adult && <label className="field">Household name<input className="input" required maxLength={60} value={home} onChange={(e) => setHome(e.target.value)} /></label>}
        <label className="field">Your name<input className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></label>
        {changed && <Submit>Save</Submit>}
      </Form>
      <ConfirmButton label="Sign out" confirm={adult ? 'Sign out here?' : 'You need a new link to get back. Sign out?'} onConfirm={() => void api('POST', '/auth/signout').finally(() => location.assign('/'))} />
    </Sheet>
  );
}
