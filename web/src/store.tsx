import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Item, Member, Note, NoteList, State } from '../../shared/types.ts';
import { api, ApiError, messageOf } from './api.ts';
import { Loading } from './Loading.tsx';

export type NewItem = { kind?: 'chore' | 'event' | 'shopping' | 'note' | 'expense'; split?: boolean; date?: string | null; start?: string | null; people?: number[]; listId?: number };
export type SheetName =
  | { type: 'add'; preset: NewItem } | { type: 'item'; item: Item; date: string | null } | { type: 'note'; note: Note }
  | { type: 'list'; list: NoteList | null } | { type: 'household' };

export interface Toast { text: string; undo?: () => void }

interface Store {
  state: State;
  sheet: SheetName | null;
  setSheet: (sheet: SheetName | null) => void;
  toast: Toast | null;
  say: (text: string) => void;
  /**
   * Runs a change, fetches the result, and shows `message` or what went wrong. Resolves to false if it failed.
   * The message offers Undo when `undo` is given, or when the server says how to take the change back.
   */
  act: (change: () => Promise<unknown>, message?: string, undo?: () => Promise<unknown>) => Promise<boolean>;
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
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef(0);
  const latest = useRef(0);

  const show = useCallback((next: Toast | null) => {
    setToast(next);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), next?.undo ? 8000 : 5000);
  }, []);
  const say = useCallback((text: string) => show(text ? { text } : null), [show]);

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

  const act: Store['act'] = useCallback(async (change: () => Promise<unknown>, message?: string, undo?: () => Promise<unknown>) => {
    try {
      const token = (await change() as { undo?: string } | undefined)?.undo;
      await refresh();
      const back = undo ?? (token ? () => api('POST', `/undo/${token}`) : undefined);
      if (message) show({ text: message, undo: back && (() => void act(back, 'Undone.')) });
      return true;
    } catch (err) {
      say(messageOf(err));
      void refresh();
      return false;
    }
  }, [refresh, say, show]);

  const store = useMemo(() => state && { state, sheet, setSheet, toast, say, act }, [state, sheet, toast, say, act]);
  if (!store) {
    return error
      ? <main className="welcome"><p role="alert">{error}</p><button className="btn big" onClick={() => void refresh()}>Try again</button></main>
      : <Loading />;
  }
  return <Context value={store}>{children}</Context>;
}

export const nameOf = (members: Member[], id: number | null) => members.find((m) => m.id === id)?.name ?? 'Someone';
