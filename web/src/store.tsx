import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Item, Member, Note, NoteList, State } from '../../shared/types.ts';
import { api, ApiError, messageOf } from './api.ts';

export type NewItem = { kind?: 'chore' | 'event' | 'note'; date?: string | null; start?: string | null; people?: number[]; listId?: number };
export type SheetName =
  | { type: 'add'; preset: NewItem } | { type: 'item'; item: Item; date: string | null } | { type: 'note'; note: Note }
  | { type: 'list'; list: NoteList | null } | { type: 'household' };

interface Store {
  state: State;
  sheet: SheetName | null;
  setSheet: (sheet: SheetName | null) => void;
  toast: string;
  say: (text: string) => void;
  /** Runs a change, fetches the result, and shows `message` or what went wrong. Resolves to false if it failed. */
  act: (change: () => Promise<unknown>, message?: string) => Promise<boolean>;
}
const Context = createContext<Store | null>(null);

export function useStore() {
  const store = useContext(Context);
  if (!store) throw new Error('useStore is used outside of StoreProvider');
  return store;
}

export function StoreProvider({ onSignedOut, children }: { onSignedOut: () => void; children: ReactNode }) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState('');
  const [sheet, showSheet] = useState<SheetName | null>(null);
  const [toast, setToast] = useState('');
  const timer = useRef(0);
  const latest = useRef(0);

  const say = useCallback((text: string) => {
    setToast(text);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(''), 5000);
  }, []);

  const setSheet = useCallback((next: SheetName | null) => {
    if (next) setToast(''); // An older message would cover part of the form.
    showSheet(next);
  }, []);

  const refresh = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const next = await api<State>('GET', '/state');
      if (turn === latest.current) { setState(next); setError(''); }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSignedOut();
      else setError(messageOf(err));
    }
  }, [onSignedOut]);

  useEffect(() => {
    void refresh();
    const events = new EventSource('/api/events');
    let opened = false;
    events.addEventListener('change', () => void refresh());
    // After a lost connection, changes may have been missed.
    events.addEventListener('open', () => { if (opened) void refresh(); opened = true; });
    const back = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', back);
    return () => { events.close(); document.removeEventListener('visibilitychange', back); };
  }, [refresh]);

  const act = useCallback(async (change: () => Promise<unknown>, message?: string) => {
    try {
      await change();
      await refresh();
      if (message) say(message);
      return true;
    } catch (err) {
      say(messageOf(err));
      void refresh();
      return false;
    }
  }, [refresh, say]);

  const store = useMemo(() => state && { state, sheet, setSheet, toast, say, act }, [state, sheet, setSheet, toast, say, act]);
  if (!store) {
    return error
      ? <main className="welcome"><p role="alert">{error}</p><button className="btn big" onClick={() => void refresh()}>Try again</button></main>
      : <p className="sr" role="status">Loading</p>;
  }
  return <Context value={store}>{children}</Context>;
}

export const nameOf = (members: Member[], id: number | null) => members.find((m) => m.id === id)?.name ?? 'Someone';
