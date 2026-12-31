import type { Entry } from '../../../shared/calendar.ts';
import type { Item } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { relativeDay, shortDay } from '../format.ts';
import { itemMeta, whoLabel } from '../model.ts';
import { nameOf, useStore } from '../store.tsx';
import { Avatars, Icon, Tick } from '../ui.tsx';

export function useEntryActions() {
  const { act, setSheet } = useStore();
  return {
    toggle: (e: Entry) => {
      const set = (done: boolean) => (e.type === 'item' ? api('PUT', `/items/${e.item.id}/done`, { done, date: e.date || null }) : api('PATCH', `/notes/${e.note.id}`, { done }));
      void (e.done ? act(() => set(false)) : act(() => set(true), `${e.title} is done.`, () => set(false)));
    },
    open: (e: Entry) => setSheet(e.type === 'item' ? { type: 'item', item: e.item, date: e.date || null } : { type: 'note', note: e.note }),
  };
}

/** A white card of chores, events and notes. */
export function EntryRows({ entries, late }: { entries: Entry[]; late?: boolean }) {
  const { state } = useStore();
  const { toggle, open } = useEntryActions();
  return (
    <ul className="card items">
      {entries.map((e) => {
        const meta = e.type === 'item'
          ? [late && `from ${shortDay(e.date)}`, itemMeta(e.item, state.me), e.item.people.some((p) => p.status !== 'yes') && whoLabel(e.item, state.members)].filter(Boolean).join(', ')
          : [late && `from ${shortDay(e.date)}`, e.start, state.lists.find((l) => l.id === e.note.listId)?.name].filter(Boolean).join(', ');
        return (
          <li className="item" key={e.key + e.date}>
            {e.type === 'item' && e.item.kind === 'event' ? <span className="kind"><Icon name="plan" /></span> : <Tick done={e.done} label={e.title} onClick={() => toggle(e)} />}
            <button type="button" className="text" onClick={() => open(e)}><span className={e.done ? 'done' : ''}>{e.title}</span>{meta && <span className="small">{meta}</span>}</button>
            {e.type === 'item' ? <><span className="sr">{whoLabel(e.item, state.members)}</span><Avatars item={e.item} members={state.members} /></> : <span className="small"><Icon name="notes" /></span>}
          </li>
        );
      })}
    </ul>
  );
}

export function AskCard({ item, today, onAnswered }: { item: Item; today: string; onAnswered?: () => void }) {
  const { state, act } = useStore();
  const asker = item.people.find((p) => p.id === state.me.id)?.askedBy ?? null;
  const answer = (yes: boolean) => void act(() => api('POST', `/items/${item.id}/answer`, { yes }), yes ? 'It is yours.' : `${nameOf(state.members, asker)} will see that you can’t.`).then((ok) => { if (ok) onAnswered?.(); });
  const when = [item.date ? relativeDay(item.date, today) : 'any day', itemMeta(item, state.me)].filter(Boolean).join(', ');
  return (
    <section className="ask stack">
      <p><strong>{nameOf(state.members, asker)} asks you:</strong> {item.title}<br /><span className="small">{when[0]!.toUpperCase() + when.slice(1)}</span></p>
      <div className="two">
        <button type="button" className="btn" onClick={() => answer(true)}>I’ll do it</button>
        <button type="button" className="btn plain" onClick={() => answer(false)}>Can’t this time</button>
      </div>
    </section>
  );
}
