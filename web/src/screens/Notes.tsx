import { useState } from 'react';
import type { Note, NoteList, State } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { relativeDay, timeRange } from '../format.ts';
import { useNow } from '../hooks.ts';
import { shareLabel } from '../model.ts';
import { go } from '../router.ts';
import { useStore } from '../store.tsx';
import { Form, Icon, IconButton, PageTitle, Submit, Tick, type IconName } from '../ui.tsx';

interface Tile { key: string; name: string; icon: IconName; color: string; notes: Note[] }

function tilesOf(state: State, today: string): Tile[] {
  const open = state.notes.filter((n) => !n.done);
  const dated = open.filter((n) => n.date).sort((a, b) => `${a.date}${a.start ?? '99'}`.localeCompare(`${b.date}${b.start ?? '99'}`));
  return [
    { key: 'today', name: 'Today', icon: 'plan', color: '#2C5BC7', notes: dated.filter((n) => n.date! <= today) },
    { key: 'scheduled', name: 'Scheduled', icon: 'clock', color: '#17614C', notes: dated },
    { key: 'all', name: 'All', icon: 'tray', color: '#16302A', notes: open },
    { key: 'flagged', name: 'Flagged', icon: 'flag', color: '#A65A00', notes: open.filter((n) => n.flagged) },
    { key: 'urgent', name: 'Urgent', icon: 'urgent', color: '#B3261E', notes: open.filter((n) => n.urgent) },
    { key: 'completed', name: 'Completed', icon: 'check', color: '#56666F', notes: state.notes.filter((n) => n.done) },
  ];
}
export const mayManage = (list: NoteList, state: State) => list.ownerId === state.me.id || (list.share === 'all' && state.me.role === 'adult');

export function Notes({ path }: { path: string }) {
  const { state, setSheet } = useStore();
  const { today } = useNow();
  const tiles = tilesOf(state, today);
  const key = path.split('/')[2];
  const tile = tiles.find((t) => t.key === key);
  const list = state.lists.find((l) => String(l.id) === key);
  if (tile) return <ListScreen title={tile.name} subtitle="From all your lists" notes={tile.notes} today={today} />;
  if (list) return <ListScreen key={list.id} title={list.name} subtitle={shareLabel(list, state)} list={list} notes={state.notes.filter((n) => n.listId === list.id)} today={today} />;
  return (
    <div className="stack wide">
      <PageTitle title="Notes" />
      <div className="tiles">
        {tiles.map((t) => (
          <button type="button" className="tile" key={t.key} style={{ background: t.color }} onClick={() => go(`/notes/${t.key}`)}><span className="row between"><Icon name={t.icon} size={24} /><b>{t.notes.length}</b></span>{t.name}</button>
        ))}
      </div>
      <section className="stack">
        <div className="row between"><h2>Lists</h2><button type="button" className="btn soft" onClick={() => setSheet({ type: 'list', list: null })}>New list</button></div>
        <div className="card" style={{ padding: '2px 14px' }}>
          {state.lists.map((l) => (
            <button type="button" className="list-row" key={l.id} onClick={() => go(`/notes/${l.id}`)}>
              <span className="badge" style={{ background: l.color }}><Icon name={l.icon} /></span>
              <span className="grow"><strong style={{ fontWeight: 550 }}>{l.name}</strong><br /><span className="small">{shareLabel(l, state)}</span></span>
              <span className="small" style={{ fontSize: 16 }}>{state.notes.filter((n) => n.listId === l.id && !n.done).length}</span><span className="small"><Icon name="right" size={18} /></span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function ListScreen({ title, subtitle, list, notes, today }: { title: string; subtitle: string; list?: NoteList; notes: Note[]; today: string }) {
  const { state, act, setSheet } = useStore();
  const [draft, setDraft] = useState('');
  const [showDone, setShowDone] = useState(false);
  const open = list ? notes.filter((n) => !n.done) : notes;
  const done = list ? notes.filter((n) => n.done) : [];
  const rows = (items: Note[]) => <ul className="card items" style={{ paddingRight: 4 }}>{items.map((n) => <NoteRow key={n.id} note={n} today={today} showList={!list} />)}</ul>;
  return (
    <div className="stack wide">
      <header className="row">
        <IconButton icon="left" label="Back to all lists" onClick={() => go('/notes')} />
        <div className="grow"><p className="small">{subtitle}</p><h1 style={{ overflowWrap: 'anywhere' }}>{title}</h1></div>
        {list && mayManage(list, state) && <IconButton icon="edit" label="Edit list" onClick={() => setSheet({ type: 'list', list })} />}
      </header>
      {list && (
        <Form className="row" onSubmit={() => act(() => api('POST', '/notes', { listId: list.id, title: draft })).then((ok) => ok && setDraft(''))}>
          <input className="input grow" aria-label="Add to this list" required maxLength={200} placeholder="Add to this list" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <Submit>Add</Submit>
        </Form>
      )}
      {open.length ? rows(open) : <p className="lead">Nothing here right now.</p>}
      {done.length > 0 && <button type="button" className="btn soft" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'} {done.length} completed</button>}
      {showDone && done.length > 0 && rows(done)}
    </div>
  );
}

function NoteRow({ note, today, showList }: { note: Note; today: string; showList: boolean }) {
  const { state, act, setSheet } = useStore();
  const meta = [showList && state.lists.find((l) => l.id === note.listId)?.name, note.date && relativeDay(note.date, today), timeRange(note.start, note.end), note.urgent && 'urgent'].filter(Boolean).join(', ');
  const patch = (body: Partial<Note>) => api('PATCH', `/notes/${note.id}`, body);
  return (
    <li className="item">
      <Tick done={note.done} label={note.title} onClick={() => void (note.done ? act(() => patch({ done: false })) : act(() => patch({ done: true }), `${note.title} is done.`, () => patch({ done: false })))} />
      <button type="button" className="text" onClick={() => setSheet({ type: 'note', note })}>
        <span className={note.done ? 'done' : ''}>{note.title}</span>
        {note.body && <span style={{ fontWeight: 400, whiteSpace: 'pre-line' }}>{note.body}</span>}
        {meta && <span className="small">{meta}</span>}
      </button>
      <button type="button" className="icon-btn bare" aria-pressed={note.flagged} aria-label={`Flag ${note.title}`} style={{ color: note.flagged ? '#A65A00' : 'var(--dash)' }} onClick={() => void act(() => patch({ flagged: !note.flagged }))}><Icon name="flag" size={20} fill={note.flagged ? 'currentColor' : 'none'} /></button>
    </li>
  );
}
