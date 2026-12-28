import type { Entry } from '../../shared/calendar.ts';
import type { Item, Member, NoteList, State } from '../../shared/types.ts';
import { duration, repeatLabel, timeRange } from './format.ts';
import { nameOf } from './store.tsx';

export const EVERYONE = '#16302A';

export const withStatus = (item: Item, status: 'yes' | 'asked' | 'no') => item.people.filter((p) => p.status === status).map((p) => p.id);
export const involved = (item: Item) => item.people.filter((p) => p.status !== 'no').map((p) => p.id);
export const isOpen = (item: Item) => !item.everyone && involved(item).length === 0;
export const isMine = (item: Item, me: Member) => item.everyone || withStatus(item, 'yes').includes(me.id);
export const asksMe = (item: Item, me: Member) => withStatus(item, 'asked').includes(me.id);

/** The first person's colour with a stripe for each other one who has said yes; null when nobody has. */
export function itemColor(item: Item, members: Member[], stripe = '9px'): string | null {
  if (item.everyone) return EVERYONE;
  const colors = withStatus(item, 'yes').map((id) => members.find((m) => m.id === id)?.color ?? EVERYONE);
  if (colors.length < 2) return colors[0] ?? null;
  const [first, ...rest] = colors;
  return `linear-gradient(270deg, ${rest.map((c, i) => `${c} calc(${stripe} * ${i}) calc(${stripe} * ${i + 1})`).join(', ')}, ${first} 0)`;
}

const join = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export function whoLabel(item: Item, members: Member[]) {
  if (item.everyone) return 'Everyone';
  const names = (status: 'yes' | 'asked' | 'no') => join(withStatus(item, status).map((id) => nameOf(members, id)));
  const parts = [names('yes'), names('asked') && `waiting for ${names('asked')}`, names('no') && `${names('no')} can’t`].filter(Boolean);
  if (!names('yes') && !names('asked')) parts.unshift('nobody yet');
  const text = parts.join(', ');
  return text[0]!.toUpperCase() + text.slice(1);
}

export function itemMeta(item: Item, me: Member) {
  return [timeRange(item.start, item.end), item.minutes && duration(item.minutes), repeatLabel(item.repeat), item.adultsOnly && me.role === 'adult' && 'adults only'].filter(Boolean).join(', ');
}

/** How an entry looks on the calendar: class name, colour and who or where. */
export function entryLook(entry: Entry, state: State, stripe?: string) {
  if (entry.type === 'note') {
    const list = state.lists.find((l) => l.id === entry.note.listId);
    return { className: 'note', color: list?.color ?? EVERYONE, label: list?.name ?? 'Note' };
  }
  const color = itemColor(entry.item, state.members, stripe);
  return { className: color ? '' : 'open', color, label: whoLabel(entry.item, state.members) };
}

export function shareLabel(list: NoteList, state: State) {
  if (list.share === 'all') return 'Shared with everyone';
  if (list.share === 'me') return 'Only you';
  return `Shared with ${nameOf(state.members, list.ownerId === state.me.id ? list.share : list.ownerId)}`;
}
