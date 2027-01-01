import { useCallback, useEffect, useState } from 'react';
import type { Me } from '../../shared/types.ts';
import { api, messageOf } from './api.ts';
import { go, usePath } from './router.ts';
import { Food } from './screens/Food.tsx';
import { Money } from './screens/Money.tsx';
import { Notes } from './screens/Notes.tsx';
import { Plan, planDate } from './screens/Plan.tsx';
import { ChildToday, Today } from './screens/Today.tsx';
import { Account, DevAccount, Join, PeopleStep, Setup, SignInLink } from './screens/Welcome.tsx';
import { localDate } from '../../shared/calendar.ts';
import { useWide } from './hooks.ts';
import { Loading } from './Loading.tsx';
import { Sheets } from './sheets.tsx';
import { StoreProvider, useStore, type NewItem } from './store.tsx';
import { Button, Icon, type IconName, ToastText } from './ui.tsx';

export function App() {
  const path = usePath();
  const [me, setMe] = useState<Me | null>();
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setMe(await api<Me | null>('GET', '/me')); setError(''); } catch (err) { setError(messageOf(err)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const enter = useCallback(async (to = '/') => { await load(); go(to, true); }, [load]);
  const signedOut = useCallback(() => { setMe(null); go('/', true); }, []);

  if (me === undefined) return error ? <main className="welcome"><p role="alert">{error}</p><Button big onClick={() => void load()}>Try again</Button></main> : <Loading />;
  if (path === '/signin') return <SignInLink onDone={enter} />;
  if (path === '/join') return <Join me={me} onDone={enter} />;
  if (!me) return import.meta.env.DEV ? <DevAccount onDone={enter} /> : <Account />;
  if (!me.member) return <Setup name={me.user.name} onDone={enter} onSignedOut={signedOut} />;
  return (
    <StoreProvider onSignedOut={signedOut}>
      {path === '/people' ? <PeopleStep /> : <Shell path={path} />}
    </StoreProvider>
  );
}

const TABS: [string, IconName, string][] = [['/', 'today', 'Today'], ['/plan', 'plan', 'Plan'], ['/food', 'food', 'Food'], ['/money', 'money', 'Money'], ['/notes', 'notes', 'Notes']];

function Shell({ path }: { path: string }) {
  const { state, setSheet } = useStore();
  const wide = useWide();
  const child = state.me.role === 'child';
  const tabs = TABS.filter(([to]) => !(child && to === '/money'));
  const tab = tabs.find(([to]) => to !== '/' && path.startsWith(to))?.[0] ?? '/';
  const listId = Number(path.match(/^\/notes\/(\d+)$/)?.[1]) || undefined;
  // What is being looked at is the best guess for what gets added.
  const preset = (): NewItem => {
    switch (tab) {
      case '/plan': return { date: path.startsWith('/plan/backlog') ? null : planDate(path) ?? localDate() };
      case '/food': return { date: null, kind: 'shopping' };
      case '/money': return { date: null, kind: 'expense', split: path === '/money/split' };
      case '/notes': return { date: null, kind: 'note', listId };
      default: return {};
    }
  };
  return (
    <div className="shell">
      <main className={`main${tab === '/plan' || (tab === '/' && !child) ? ' full' : ''}`} key={tab}>
        <h1 className="sr">{tabs.find(([to]) => to === tab)![2]}</h1>
        {tab === '/plan' ? <Plan path={path} /> : tab === '/food' ? <Food path={path} /> : tab === '/money' ? <Money path={path} /> : tab === '/notes' ? <Notes path={path} /> : child ? <ChildToday /> : <Today />}
      </main>
      <div className="dock">
        <button type="button" className="add" aria-label="Add anything" onClick={() => setSheet({ type: 'add', preset: preset() })}><Icon name="plus" size={26} weight={2.5} /></button>
        <nav className="nav" aria-label="Main">
          {tabs.map(([to, icon, label]) => (
            <button key={to} type="button" aria-current={tab === to ? 'page' : undefined} onClick={() => go(to)}><Icon name={icon} size={24} />{label}</button>
          ))}
          {wide && <button type="button" onClick={() => setSheet({ type: 'household' })}><Icon name="people" size={24} />Household</button>}
        </nav>
      </div>
      <ToastText />
      <Sheets />
    </div>
  );
}
