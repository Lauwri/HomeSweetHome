export type Role = 'adult' | 'child';
export type Repeat = 'daily' | 'weekly' | 'biweekly' | 'monthly';

export interface Member {
  id: number;
  name: string;
  role: Role;
  color: string;
  /** False until the person has signed in for the first time. */
  joined: boolean;
}

export interface Involved {
  id: number;
  /** `asked` is waiting for an answer; `no` has said they cannot do it, and is kept so that others can see it. */
  status: 'yes' | 'asked' | 'no';
  askedBy: number | null;
}

export interface Item {
  id: number;
  kind: 'chore' | 'event';
  title: string;
  /** Who does it or takes part. Without anyone here it is free to take, unless `everyone` is set. */
  people: Involved[];
  everyone: boolean;
  /** YYYY-MM-DD; null puts the item in the backlog. For repeats, the first day. */
  date: string | null;
  start: string | null;
  end: string | null;
  minutes: number | null;
  repeat: Repeat | null;
  adultsOnly: boolean;
  createdBy: number | null;
  /** For items that do not repeat. Repeats are ticked per day, in State.ticks. */
  done: boolean;
}

export interface NoteList {
  id: number;
  name: string;
  icon: string;
  color: string;
  /** 'all', 'me' (the owner only), or the id of the one member it is shared with. */
  share: 'all' | 'me' | number;
  ownerId: number | null;
}

export interface Note {
  id: number;
  listId: number;
  title: string;
  body: string;
  date: string | null;
  start: string | null;
  end: string | null;
  flagged: boolean;
  urgent: boolean;
  done: boolean;
}

export interface State {
  me: Member;
  household: { id: number; name: string };
  members: Member[];
  items: Item[];
  /** Days on which a repeating item was done, as `${itemId}:${date}`. */
  ticks: string[];
  lists: NoteList[];
  notes: Note[];
}

export interface Me {
  user: { email: string | null; name: string };
  member: Member | null;
}

export const ICONS = ['list', 'star', 'bag', 'bulb', 'home', 'heart', 'tent'] as const;
export const LIST_COLORS = ['#17614C', '#2C5BC7', '#B3261E', '#7A4FC0', '#A65A00', '#0E6E78'] as const;
export const PERSON_COLORS = ['#2C5BC7', '#B0460A', '#8B3A86', '#0E6E78', '#6B5B00', '#5A4FCF', '#A3305A', '#3F6212'] as const;
