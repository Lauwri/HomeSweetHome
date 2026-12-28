import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.ts';
import { openDb, type DB } from '../server/db.ts';
import type { State } from '../shared/types.ts';

const BASE = 'http://home.test';
let db: DB;
let app: ReturnType<typeof createApp>;
let mails: { to: string; text: string }[];

class Browser {
  cookie = '';
  async call(method: string, path: string, body?: unknown, origin = BASE) {
    const res = await app.request(path, {
      method, headers: { origin, cookie: this.cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    return { status: res.status, body: (await res.json()) as any };
  }
  async ok(method: string, path: string, body?: unknown) {
    const res = await this.call(method, path, body);
    expect(res, `${method} ${path}`).toMatchObject({ status: 200 });
    return res.body;
  }
  state = async (): Promise<State> => this.ok('GET', '/api/state');
}

const linkToken = () => mails.at(-1)!.text.match(/signin#(\S+)/)![1]!;
async function signIn(email: string, name: string, invite?: string) {
  const b = new Browser();
  await b.ok('POST', '/api/auth/start', { email, name, invite });
  return Object.assign(b, { verified: await b.ok('POST', '/api/auth/verify', { token: linkToken() }) });
}
const codeOf = (url: string) => url.split('#')[1]!;

let ann: Browser, ben: Browser, kid: Browser;
let annId: number, benId: number, kidId: number;

beforeEach(async () => {
  db = openDb(':memory:');
  mails = [];
  app = createApp({ db, baseUrl: BASE, sendMail: async (to, _subject, text) => { mails.push({ to, text }); } });
  ann = await signIn('ann@example.com', 'Ann');
  await ann.ok('POST', '/api/household', { name: 'Our home', myName: 'Ann' });
  annId = (await ann.state()).me.id;
  benId = (await ann.ok('POST', '/api/members', { name: 'Ben', role: 'adult' })).id;
  kidId = (await ann.ok('POST', '/api/members', { name: 'Kim', role: 'child' })).id;
  ben = await signIn('ben@example.com', 'Ben', codeOf((await ann.ok('POST', `/api/members/${benId}/invite`)).url));
  kid = new Browser();
  await kid.ok('POST', `/api/invites/${codeOf((await ann.ok('POST', `/api/members/${kidId}/invite`)).url)}/accept`);
});

describe('signing in', () => {
  it('uses a link once', async () => {
    const b = new Browser();
    await b.ok('POST', '/api/auth/start', { email: 'Ann@Example.com ' });
    const token = linkToken();
    await b.ok('POST', '/api/auth/verify', { token });
    expect((await b.state()).me.name).toBe('Ann');
    expect((await new Browser().call('POST', '/api/auth/verify', { token })).status).toBe(400);
  });
  it('refuses an old link', async () => {
    const b = new Browser();
    await b.ok('POST', '/api/auth/start', { email: 'ann@example.com' });
    vi.useFakeTimers({ now: Date.now() + 21 * 60_000, toFake: ['Date'] });
    expect((await b.call('POST', '/api/auth/verify', { token: linkToken() })).status).toBe(400);
    vi.useRealTimers();
  });
  it('ends the session on sign-out, on the server too', async () => {
    const old = new Browser();
    old.cookie = ben.cookie;
    await ben.ok('POST', '/api/auth/signout');
    expect((await old.call('GET', '/api/state')).status).toBe(401);
  });
  it('limits how many links one address can be sent', async () => {
    const b = new Browser();
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await b.call('POST', '/api/auth/start', { email: 'x@example.com' })).status);
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
  });
  it('refuses changes sent from another site', async () => {
    expect((await ann.call('POST', '/api/items', { title: 'x' }, 'http://evil.test')).status).toBe(403);
  });
});

describe('invites', () => {
  it('joins people to the household they were invited to', async () => {
    const s = await ben.state();
    expect(s.me).toMatchObject({ id: benId, role: 'adult' });
    expect(s.members.map((m) => [m.name, m.joined])).toEqual([['Ann', true], ['Ben', true], ['Kim', true]]);
  });
  it('works once', async () => {
    const id = (await ann.ok('POST', '/api/members', { name: 'Granny', role: 'adult' })).id;
    const code = codeOf((await ann.ok('POST', `/api/members/${id}/invite`)).url);
    await signIn('g@example.com', 'Granny', code);
    const late = await signIn('other@example.com', 'Other', code);
    expect(late.verified.notice).toMatch(/already been used/);
    expect((await late.call('GET', '/api/state')).status).toBe(401);
  });
  it('makes adults sign in with email', async () => {
    const id = (await ann.ok('POST', '/api/members', { name: 'Granny', role: 'adult' })).id;
    const code = codeOf((await ann.ok('POST', `/api/members/${id}/invite`)).url);
    expect((await new Browser().call('POST', `/api/invites/${code}/accept`)).status).toBe(401);
  });
  it('cancels a child’s link when the person becomes an adult', async () => {
    const id = (await ann.ok('POST', '/api/members', { name: 'Teen', role: 'child' })).id;
    const code = codeOf((await ann.ok('POST', `/api/members/${id}/invite`)).url);
    await ann.ok('PATCH', `/api/members/${id}`, { role: 'adult' });
    expect((await new Browser().call('POST', `/api/invites/${code}/accept`)).status).toBe(404);
  });
  it('shuts out someone who is removed, and frees their jobs', async () => {
    const { id } = await ann.ok('POST', '/api/items', { title: 'Oven', people: [benId] });
    await ann.ok('DELETE', `/api/members/${benId}`);
    expect((await ben.call('GET', '/api/state')).status).toBe(401);
    expect((await ann.state()).items.find((i) => i.id === id)!.people).toEqual([]);
  });
});

describe('households', () => {
  it('are closed to each other', async () => {
    const eve = await signIn('eve@example.com', 'Eve');
    await eve.ok('POST', '/api/household', { name: 'Next door', myName: 'Eve' });
    const { id } = await ann.ok('POST', '/api/items', { title: 'Secret' });
    const list = (await ann.state()).lists[0]!;
    const note = await ann.ok('POST', '/api/notes', { listId: list.id, title: 'Alarm' });
    expect((await eve.state()).items).toEqual([]);
    for (const [method, path, body] of [
      ['PATCH', `/api/items/${id}`, { title: 'x' }], ['DELETE', `/api/items/${id}`], ['PUT', `/api/items/${id}/done`, { done: true, date: null }],
      ['PATCH', `/api/notes/${note.id}`, { title: 'x' }], ['DELETE', `/api/notes/${note.id}`], ['DELETE', `/api/lists/${list.id}`], ['POST', '/api/notes', { listId: list.id, title: 'x' }],
      ['PATCH', `/api/members/${annId}`, { name: 'x' }], ['DELETE', `/api/members/${benId}`], ['POST', `/api/members/${kidId}/invite`],
      ['POST', '/api/items', { title: 'x', people: [annId] }],
    ] as const) expect((await eve.call(method, path, body)).status, `${method} ${path}`).toBe(404);
  });
});

describe('chores', () => {
  const people = async (id: number) => (await ann.state()).items.find((i) => i.id === id)!.people.map((p) => [p.id, p.status]);

  it('can be shared by several people, each asked in turn', async () => {
    const { id } = await ann.ok('POST', '/api/items', { title: 'Paint', people: [annId, benId, kidId] });
    expect(await people(id)).toEqual([[annId, 'yes'], [benId, 'asked'], [kidId, 'asked']]);
    await ben.ok('POST', `/api/items/${id}/answer`, { yes: true });
    await kid.ok('POST', `/api/items/${id}/answer`, { yes: false });
    expect(await people(id)).toEqual([[annId, 'yes'], [benId, 'yes'], [kidId, 'no']]);
    expect((await kid.call('POST', `/api/items/${id}/answer`, { yes: true })).status).toBe(409);
    await ann.ok('PATCH', `/api/items/${id}`, { title: 'Paint the hall' });
    expect(await people(id)).toEqual([[annId, 'yes'], [benId, 'yes'], [kidId, 'no']]);
  });
  it('do not ask for events', async () => {
    const { id } = await ann.ok('POST', '/api/items', { kind: 'event', title: 'Dentist', people: [benId] });
    expect(await people(id)).toEqual([[benId, 'yes']]);
  });
  it('are ticked per day when they repeat', async () => {
    const { id } = await ann.ok('POST', '/api/items', { title: 'Cat', date: '2026-12-28', repeat: 'daily', everyone: true });
    await kid.ok('PUT', `/api/items/${id}/done`, { done: true, date: '2026-12-29' });
    const s = await ann.state();
    expect(s.ticks).toEqual([`${id}:2026-12-29`]);
    expect(s.items[0]!.done).toBe(false);
  });
  it('lose time and repeat when they go back to the backlog', async () => {
    const { id } = await ann.ok('POST', '/api/items', { title: 'Lamp', date: '2026-12-28', start: '10:00', end: '11:00', repeat: 'weekly' });
    await ann.ok('PATCH', `/api/items/${id}`, { date: null });
    expect((await ann.state()).items[0]).toMatchObject({ date: null, start: null, end: null, repeat: null });
  });
  it('refuse dates and times that do not exist', async () => {
    for (const bad of [{ date: '2026-02-30' }, { date: '2026-12-28', start: '25:00' }, { title: ' ' }])
      expect((await ann.call('POST', '/api/items', { title: 'x', ...bad })).status).toBe(400);
  });
});

describe('children', () => {
  it('do not see jobs for adults only, until given one', async () => {
    const { id } = await ann.ok('POST', '/api/items', { title: 'Oven', adultsOnly: true });
    expect((await kid.state()).items).toEqual([]);
    expect((await kid.call('PATCH', `/api/items/${id}`, { title: 'x' })).status).toBe(404);
    await ann.ok('PATCH', `/api/items/${id}`, { people: [kidId] });
    expect((await kid.state()).items).toHaveLength(1);
  });
  it('can take a free job but not hand jobs to others or touch theirs', async () => {
    const free = (await ann.ok('POST', '/api/items', { title: 'Games' })).id;
    const bens = (await ann.ok('POST', '/api/items', { title: 'Bins', people: [benId] })).id;
    await kid.ok('PATCH', `/api/items/${free}`, { people: [kidId], date: '2026-12-28' });
    for (const body of [{ people: [benId] }, { people: [kidId, benId] }, { everyone: true }, { adultsOnly: true }])
      expect((await kid.call('PATCH', `/api/items/${free}`, body)).status).toBe(403);
    expect((await kid.call('PATCH', `/api/items/${bens}`, { title: 'x' })).status).toBe(403);
    expect((await kid.call('PUT', `/api/items/${bens}/done`, { done: true, date: null })).status).toBe(403);
    expect((await kid.call('DELETE', `/api/items/${free}`)).status).toBe(403);
  });
  it('cannot manage people', async () => {
    for (const [method, path, body] of [
      ['POST', '/api/members', { name: 'x', role: 'adult' }], ['PATCH', `/api/members/${kidId}`, { role: 'adult' }], ['PATCH', `/api/members/${annId}`, { name: 'x' }],
      ['DELETE', `/api/members/${benId}`], ['POST', `/api/members/${kidId}/invite`], ['PATCH', '/api/household', { name: 'x' }],
    ] as const) expect((await kid.call(method, path, body)).status, `${method} ${path}`).toBe(403);
  });
});

describe('notes', () => {
  const makeList = async (share: unknown) => (await ann.ok('POST', '/api/lists', { name: 'Gifts', icon: 'heart', color: '#B3261E', share })).id as number;
  const sees = async (b: Browser, id: number) => { const s = await b.state(); return [s.lists.some((l) => l.id === id), s.notes.some((n) => n.listId === id)]; };

  it('stay with those the list is shared with', async () => {
    const mine = await makeList('me');
    const bens = await makeList(benId);
    const note = (await ann.ok('POST', '/api/notes', { listId: mine, title: 'Socks', date: '2026-12-28' })).id;
    await ann.ok('POST', '/api/notes', { listId: bens, title: 'Shelf' });
    expect(await sees(ann, mine)).toEqual([true, true]);
    expect(await sees(ben, mine)).toEqual([false, false]);
    expect(await sees(ben, bens)).toEqual([true, true]);
    expect(await sees(kid, bens)).toEqual([false, false]);
    expect((await ben.call('PATCH', `/api/notes/${note}`, { title: 'x' })).status).toBe(404);
    expect((await ben.call('DELETE', `/api/lists/${bens}`)).status).toBe(403);
  });
  it('cannot be moved into a list the person cannot see', async () => {
    const mine = await makeList('me');
    const shared = (await ben.state()).lists[0]!.id;
    const note = (await ben.ok('POST', '/api/notes', { listId: shared, title: 'x' })).id;
    expect((await ben.call('PATCH', `/api/notes/${note}`, { listId: mine })).status).toBe(404);
  });
  it('cannot be taken from everyone by someone else', async () => {
    const all = await makeList('all');
    expect((await ben.call('PATCH', `/api/lists/${all}`, { share: 'me' })).status).toBe(403);
    expect((await kid.call('DELETE', `/api/lists/${all}`)).status).toBe(403);
    await ben.ok('PATCH', `/api/lists/${all}`, { name: 'Presents' });
  });
  it('leave a shared list with the one who stays', async () => {
    const id = (await ben.ok('POST', '/api/lists', { name: 'Trip', icon: 'tent', color: '#0E6E78', share: annId })).id;
    await ann.ok('DELETE', `/api/members/${benId}`);
    expect((await ann.state()).lists.find((l) => l.id === id)).toMatchObject({ share: 'me', ownerId: annId });
  });
});
