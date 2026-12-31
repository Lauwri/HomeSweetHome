import type { Aisle } from './aisles.ts';
import type { Transfer } from './money.ts';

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
  /** An end before the start is on the next day. */
  end: string | null;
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

export interface Ingredient { title: string; qty: string }

export interface Meal {
  id: number;
  date: string;
  title: string;
  cookId: number | null;
  ingredients: Ingredient[];
  /** True once the ingredients are on the shopping list. */
  shopped: boolean;
}

export interface ShoppingItem {
  id: number;
  title: string;
  qty: string;
  aisle: Aisle;
  done: boolean;
}

export type BillRepeat = 1 | 3 | 12;

export interface Bill {
  id: number;
  title: string;
  cents: number;
  due: string;
  categoryId: number | null;
  /** Months between bills; null for one that comes once. */
  repeat: BillRepeat | null;
}

export interface Category { id: number; name: string; /** Monthly budget in cents. */ cents: number }

export interface Expense {
  id: number;
  title: string;
  cents: number;
  date: string;
  paidBy: number;
  /** Paid from the shared budget, or split between `people`. */
  kind: 'budget' | 'split';
  categoryId: number | null;
  people: number[];
}

export interface Settlement { id: number; from: number; to: number; cents: number; date: string }

/** Only ever sent to adults. */
export interface Money {
  month: string;
  categories: Category[];
  /** Budget expenses of `month`. */
  expenses: Expense[];
  /** The latest split costs and settlements, newest first. */
  splits: Expense[];
  settlements: Settlement[];
  /** What each adult is owed (positive) or owes (negative), over all time. */
  balances: { id: number; cents: number }[];
  transfers: Transfer[];
  /** Names of everyone the figures mention, also those who have left. */
  names: Record<number, string>;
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
  meals: Meal[];
  shopping: ShoppingItem[];
  /** Always empty for children. */
  bills: Bill[];
}

export interface Me {
  user: { email: string | null; name: string };
  member: Member | null;
}

export const ICONS = ['list', 'star', 'bag', 'bulb', 'home', 'heart', 'tent'] as const;
export const LIST_COLORS = ['#17614C', '#2C5BC7', '#B3261E', '#7A4FC0', '#A65A00', '#0E6E78'] as const;
export const PERSON_COLORS = ['#2C5BC7', '#B0460A', '#8B3A86', '#0E6E78', '#6B5B00', '#5A4FCF', '#A3305A', '#3F6212'] as const;
