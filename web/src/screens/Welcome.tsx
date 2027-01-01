import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Me, Member, Role } from '../../../shared/types.ts';
import { api, messageOf } from '../api.ts';
import { go } from '../router.ts';
import { useStore } from '../store.tsx';
import { Avatar, Button, Field, Input, ToastText } from '../ui.tsx';
import { PeopleEditor } from './People.tsx';

const House = () => (
  <svg role="img" aria-label="A house with a coloured window for each person" viewBox="0 0 350 210" width="100%">
    <rect width="350" height="210" rx="24" fill="#D5E7DF" /><path d="M78 100 175 39l97 61v110H78z" fill="#fff" />
    <path d="M55 104 175 28l120 76" fill="none" stroke="#17614C" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="100" y="104" width="40" height="40" rx="8" fill="#2C5BC7" /><rect x="155" y="104" width="40" height="40" rx="8" fill="#B0460A" /><rect x="210" y="104" width="40" height="40" rx="8" fill="#8B3A86" />
    <path d="M155 210v-42a8 8 0 0 1 8-8h24a8 8 0 0 1 8 8v42z" fill="#17614C" /><circle cx="187" cy="186" r="3" fill="#fff" />
    <g fill="none" stroke="#6E877E" strokeWidth="2.5" strokeDasharray="6 5"><rect x="101" y="160" width="38" height="38" rx="8" /><rect x="211" y="160" width="38" height="38" rx="8" /></g>
  </svg>
);

/** Runs a form's request, and keeps its error and busy state. */
function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = (work: () => Promise<void>) => async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try { await work(); } catch (err) { setError(messageOf(err)); } finally { setBusy(false); }
  };
  return { busy, error: error && <p className="error" role="alert">{error}</p>, run };
}

function EmailForm({ withName, defaultName = '', invite, button }: { withName: boolean; defaultName?: string; invite?: string; button: string }) {
  const [name, setName] = useState(defaultName);
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const { busy, error, run } = useSubmit();
  if (sentTo) {
    return (
      <section className="card pad stack" role="status">
        <h2>Check your email</h2>
        <p>We sent a sign-in link to <strong>{sentTo}</strong>. Open it on this device. It works for 20 minutes.</p>
        <Button kind="soft" onClick={() => setSentTo('')}>Use another address or send again</Button>
      </section>
    );
  }
  return (
    <form className="stack" style={{ gap: 14 }} onSubmit={run(async () => { await api('POST', '/auth/start', { email, name: withName ? name : '', invite }); setSentTo(email); })}>
      {withName && <Field label="Your name"><Input required maxLength={60} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>}
      <Field label="Email"><Input type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      {error}
      <Button type="submit" big disabled={busy}>{button}</Button>
      <p className="small" style={{ textAlign: 'center' }}>We email you a sign-in link, so there is no password.</p>
    </form>
  );
}

/** Only while developing: the built app leaves this out, and the real server does not answer it. */
export function DevAccount({ onDone }: { onDone: () => Promise<void> }) {
  const [people, setPeople] = useState<Member[]>([]);
  const [name, setName] = useState('');
  const { busy, error, run } = useSubmit();
  useEffect(() => { void run(async () => setPeople(await api<Member[]>('GET', '/dev/people')))(); }, []);
  const enter = (as: { member: number } | { name: string }) => run(async () => { await api('POST', '/dev/enter', as); await onDone(); });
  return (
    <main className="welcome">
      <House />
      <h1>Who are you?</h1>
      {people.map((p) => (
        <Button key={p.id} kind="plain" big className="row" disabled={busy} onClick={() => void enter({ member: p.id })()}><Avatar member={p} />{p.name}</Button>
      ))}
      <form className="stack" style={{ gap: 14 }} onSubmit={enter({ name })}>
        <Field label={people.length ? 'Someone new' : 'Your name'}><Input required maxLength={60} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {error}
        <Button type="submit" big disabled={busy}>Join</Button>
      </form>
      <p className="small" style={{ textAlign: 'center' }}>Sign-in is off while the app is being developed.</p>
    </main>
  );
}

export function Account() {
  const [returning, setReturning] = useState(false);
  return (
    <main className="welcome">
      <House />
      <header className="stack">
        <h1>{returning ? 'Welcome back' : 'Run your home together'}</h1>
        <p className="lead">{returning ? 'Enter the email you signed up with.' : 'Chores, calendar, meals and money in one shared place.'}</p>
      </header>
      <EmailForm key={String(returning)} withName={!returning} button={returning ? 'Email me a sign-in link' : 'Create account'} />
      <Button kind="soft" big onClick={() => setReturning(!returning)}>{returning ? 'Create a new account' : 'I already have an account'}</Button>
    </main>
  );
}

// The secret comes after the #, which browsers never send to a server, so it stays out of logs.
const secretInLink = () => location.hash.slice(1);

export function SignInLink({ onDone }: { onDone: (to?: string) => Promise<void> }) {
  const [token] = useState(secretInLink);
  const [notice, setNotice] = useState('');
  const { busy, error, run } = useSubmit();
  if (notice) return <Message title="You are signed in"><p>{notice}</p><Button big onClick={() => void onDone()}>Continue</Button></Message>;
  // A tap is needed because mail scanners open links, which would use this one up.
  return (
    <Message title="Welcome">
      {!error && <p className="lead">One tap and you are in.</p>}
      {error}
      {error ? <Button big onClick={() => go('/', true)}>Get a new link</Button>
        : <Button big disabled={busy} onClick={() => void run(async () => {
          const result = await api<{ notice?: string }>('POST', '/auth/verify', { token });
          if (result.notice) setNotice(result.notice); else await onDone();
        })()}>Sign in</Button>}
    </Message>
  );
}

const Message = ({ title, children }: { title: string; children: ReactNode }) => <main className="welcome"><House /><h1>{title}</h1>{children}</main>;

export function Join({ me, onDone }: { me: Me | null; onDone: () => Promise<void> }) {
  const [code] = useState(secretInLink);
  const [invite, setInvite] = useState<{ household: string; name: string; role: Role }>();
  const [failed, setFailed] = useState('');
  const { busy, error, run } = useSubmit();
  useEffect(() => { api<typeof invite>('GET', `/invites/${encodeURIComponent(code)}`).then(setInvite, (err) => setFailed(messageOf(err))); }, [code]);

  if (failed) return <Message title="This invite does not work"><p>{failed}</p><Button big onClick={() => go('/', true)}>Go to the start</Button></Message>;
  if (!invite) return null;
  if (me?.member) return <Message title={`${me.member.name} is signed in here`}><p>To join {invite.household} as {invite.name}, open this link on another device, or sign out here first.</p><Button big onClick={() => go('/', true)}>Open the app</Button></Message>;
  return (
    <Message title={`Hi ${invite.name}!`}>
      <p className="lead">You are invited to <strong>{invite.household}</strong>.</p>
      {invite.role === 'child' || me
        ? <>{error}<Button big disabled={busy} onClick={() => void run(async () => { await api('POST', `/invites/${encodeURIComponent(code)}/accept`); await onDone(); })()}>Join</Button></>
        : <EmailForm withName={false} invite={code} button="Join with email" />}
    </Message>
  );
}

export function Setup({ name, onDone, onSignedOut }: { name: string; onDone: (to?: string) => Promise<void>; onSignedOut: () => void }) {
  const [home, setHome] = useState('');
  const [myName, setMyName] = useState(name);
  const [invite, setInvite] = useState('');
  const start = useSubmit();
  const join = useSubmit();
  return (
    <main className="welcome">
      <h1>Your household</h1>
      <form className="card pad stack" style={{ gap: 14 }} onSubmit={start.run(async () => { await api('POST', '/household', { name: home, myName }); await onDone('/people'); })}>
        <h2>Start a new one</h2>
        <Field label="Household name"><Input required maxLength={60} placeholder="Our home" value={home} onChange={(e) => setHome(e.target.value)} /></Field>
        <Field label="Your name"><Input required maxLength={60} value={myName} onChange={(e) => setMyName(e.target.value)} /></Field>
        {start.error}
        <Button type="submit" big disabled={start.busy}>Start household</Button>
      </form>
      <form className="card pad stack" style={{ gap: 14 }} onSubmit={join.run(async () => { await api('POST', `/invites/${encodeURIComponent(invite.trim().split('#').at(-1)!)}/accept`); await onDone(); })}>
        <h2>Join one</h2>
        <Field label="Invite link"><Input required placeholder="From a family member" value={invite} onChange={(e) => setInvite(e.target.value)} /></Field>
        {join.error}
        <Button type="submit" kind="soft" big disabled={join.busy}>Join household</Button>
      </form>
      <Button kind="danger" onClick={() => { void api('POST', '/auth/signout').then(onSignedOut); }}>Sign out</Button>
    </main>
  );
}

export function PeopleStep() {
  const { state } = useStore();
  return (
    <main className="welcome">
      <header><p className="small">{state.household.name}</p><h1>Who lives here?</h1></header>
      <PeopleEditor />
      <Button big style={{ marginTop: 'auto' }} onClick={() => go('/', true)}>Open the app</Button>
      <ToastText />
    </main>
  );
}
