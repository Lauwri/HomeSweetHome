import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.ts';
import { openDb, type DB } from '../server/db.ts';
import type { Money, State } from '../shared/types.ts';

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
  it('can end on the next day', async () => {
    await ann.ok('POST', '/api/items', { title: 'Party', kind: 'event', date: '2026-12-31', start: '22:00', end: '01:00' });
    await ann.ok('POST', '/api/items', { title: 'Call', date: '2026-12-31', start: '10:00', end: '10:00' });
    expect((await ann.state()).items).toMatchObject([{ start: '22:00', end: '01:00' }, { start: '10:00', end: null }]);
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

describe('food', () => {
  it('puts a meal’s ingredients on the list once, and adds up what is already there', async () => {
    await kid.ok('POST', '/api/shopping', { title: 'Potatoes', qty: '1 kg' });
    await ann.ok('PUT', '/api/meals/2026-12-28', { title: 'Soup', cookId: benId, ingredients: [{ title: 'potatoes', qty: '500 g' }, { title: 'Salmon fillet', qty: '' }] });
    await ann.ok('POST', '/api/meals/2026-12-28/shop');
    expect((await ann.call('POST', '/api/meals/2026-12-28/shop')).status).toBe(409);
    expect((await ann.state()).shopping.map((s) => [s.title, s.qty, s.aisle])).toEqual([['Potatoes', '1 kg + 500 g', 'Fruit and vegetables'], ['Salmon fillet', '', 'Meat and fish']]);
    // A new cook does not reopen the shopping; new ingredients do.
    await ann.ok('PUT', '/api/meals/2026-12-28', { title: 'Soup', cookId: null, ingredients: [{ title: 'potatoes', qty: '500 g' }, { title: 'Salmon fillet', qty: '' }] });
    expect((await ann.state()).meals[0]!.shopped).toBe(true);
    await ann.ok('PUT', '/api/meals/2026-12-28', { title: 'Soup', cookId: null, ingredients: [{ title: 'Dill', qty: '' }] });
    expect((await ann.state()).meals[0]!.shopped).toBe(false);
  });
  it('remembers where people find things', async () => {
    await ann.ok('POST', '/api/shopping', { title: 'Tofu' });
    const id = (await ann.state()).shopping[0]!.id;
    await kid.ok('PATCH', `/api/shopping/${id}`, { aisle: 'Dairy', done: true });
    await ann.ok('DELETE', '/api/shopping/done');
    await ann.ok('POST', '/api/shopping', { title: 'tofu' });
    expect((await ann.state()).shopping).toMatchObject([{ aisle: 'Dairy', done: false }]);
  });
  it('lets only adults plan meals, and stays in the household', async () => {
    expect((await kid.call('PUT', '/api/meals/2026-12-28', { title: 'Cake', cookId: null, ingredients: [] })).status).toBe(403);
    await ann.ok('POST', '/api/shopping', { title: 'Milk' });
    const id = (await ann.state()).shopping[0]!.id;
    const eve = await signIn('eve@example.com', 'Eve');
    await eve.ok('POST', '/api/household', { name: 'Next door', myName: 'Eve' });
    expect((await eve.call('PATCH', `/api/shopping/${id}`, { done: true })).status).toBe(404);
    await eve.ok('DELETE', `/api/shopping/${id}`);
    expect((await ann.state()).shopping).toHaveLength(1);
    expect((await eve.state()).shopping).toEqual([]);
  });
});

describe('money', () => {
  const money = (b: Browser = ann, month = '2026-12'): Promise<Money> => b.ok('GET', `/api/money/${month}`);
  const expense = (over: object) => ({ title: 'Gift', cents: 3001, date: '2026-12-20', paidBy: annId, kind: 'split', categoryId: null, people: [annId, benId], ...over });

  it('is closed to children, every part of it', async () => {
    await ann.ok('POST', '/api/money/bills', { title: 'Power', cents: 8420, due: '2026-12-30', categoryId: null, repeat: 1 });
    expect((await ann.state()).bills).toHaveLength(1);
    expect((await kid.state()).bills).toEqual([]);
    expect(JSON.stringify(await kid.state())).not.toContain('Power');
    for (const [method, path] of [['GET', '/api/money/2026-12'], ['PUT', '/api/money/categories'], ['POST', '/api/money/bills'], ['PUT', '/api/money/bills/1'], ['DELETE', '/api/money/bills/1'],
      ['POST', '/api/money/bills/1/pay'], ['POST', '/api/money/expenses'], ['PUT', '/api/money/expenses/1'], ['DELETE', '/api/money/expenses/1'], ['POST', '/api/money/settlements'], ['DELETE', '/api/money/settlements/1']] as const)
      expect((await kid.call(method, path, method === 'GET' ? undefined : {})).status, `${method} ${path}`).toBe(403);
    expect((await ann.call('POST', '/api/money/expenses', expense({ people: [annId, kidId] }))).status).toBe(400);
  });
  it('is closed to other households', async () => {
    const eve = await signIn('eve@example.com', 'Eve');
    await eve.ok('POST', '/api/household', { name: 'Next door', myName: 'Eve' });
    await ann.ok('POST', '/api/money/bills', { title: 'Power', cents: 8420, due: '2026-12-30', categoryId: null, repeat: 1 });
    await ann.ok('POST', '/api/money/expenses', expense({}));
    const category = (await money()).categories[0]!.id;
    const eveId = (await eve.state()).me.id;
    const seen = await money(eve);
    expect([seen.splits, seen.balances, Object.values(seen.names)]).toEqual([[], [], ['Eve']]);
    const mine = expense({ paidBy: eveId, kind: 'budget', people: [] });
    for (const [method, path, data] of [
      ['PUT', '/api/money/expenses/1', mine], ['DELETE', '/api/money/expenses/1'], ['DELETE', '/api/money/bills/1'], ['POST', '/api/money/bills/1/pay', { due: '2026-12-30', date: '2026-12-30' }],
      ['POST', '/api/money/expenses', { ...mine, categoryId: category }], ['POST', '/api/money/expenses', { ...mine, paidBy: annId }], ['PUT', '/api/money/categories', [{ id: category, name: 'x', cents: 1 }]],
    ] as const) expect((await eve.call(method, path, data)).status, `${method} ${path}`).toBe(404);
  });
  it('splits to the cent and settles once', async () => {
    await ann.ok('POST', '/api/money/expenses', expense({}));
    await ben.ok('POST', '/api/money/expenses', expense({ title: 'Takeaway', cents: 2000, paidBy: benId }));
    const m = await money();
    expect(m.balances.reduce((n, b) => n + b.cents, 0)).toBe(0);
    expect(m.transfers).toEqual([{ from: benId, to: annId, cents: 500 }]);
    const settle = { ...m.transfers[0], date: '2026-12-28' };
    await ben.ok('POST', '/api/money/settlements', settle);
    expect((await ben.call('POST', '/api/money/settlements', settle)).status).toBe(409);
    expect((await money()).transfers).toEqual([]);
    expect((await money()).expenses).toEqual([]);
  });
  it('keeps a person until they are settled, and their past expenses after that', async () => {
    await ben.ok('POST', '/api/money/expenses', expense({ paidBy: benId }));
    expect((await ann.call('DELETE', `/api/members/${benId}`)).status).toBe(409);
    expect((await ann.call('PATCH', `/api/members/${benId}`, { role: 'child' })).status).toBe(409);
    await ann.ok('POST', '/api/money/settlements', { ...(await money()).transfers[0], date: '2026-12-28' });
    await ann.ok('DELETE', `/api/members/${benId}`);
    const m = await money();
    expect([m.splits.length, m.names[benId], m.transfers]).toEqual([1, 'Ben', []]);
    expect((await ann.state()).members.map((p) => p.name)).toEqual(['Ann', 'Kim']);
    // The email is free to start or join another household.
    await signIn('ben@example.com', 'Ben').then((b) => b.ok('POST', '/api/household', { name: 'New', myName: 'Ben' }));
  });
  it('books a paid bill once and moves it on', async () => {
    const category = (await money()).categories[1]!.id;
    await ann.ok('POST', '/api/money/bills', { title: 'Rent', cents: 90000, due: '2027-01-31', categoryId: category, repeat: 1 });
    const { id } = (await ann.state()).bills[0]!;
    await ann.ok('POST', `/api/money/bills/${id}/pay`, { due: '2027-01-31', date: '2027-01-30' });
    expect((await ben.call('POST', `/api/money/bills/${id}/pay`, { due: '2027-01-31', date: '2027-01-30' })).status).toBe(409);
    expect((await ann.state()).bills[0]!.due).toBe('2027-02-28');
    await ann.ok('POST', `/api/money/bills/${id}/pay`, { due: '2027-02-28', date: '2027-02-28' });
    expect((await ann.state()).bills[0]!.due).toBe('2027-03-31');
    expect((await money(ann, '2027-01')).expenses).toMatchObject([{ title: 'Rent', cents: 90000, categoryId: category, paidBy: annId }]);
    await ann.ok('POST', '/api/money/bills', { title: 'Fine', cents: 100, due: '2027-01-05', categoryId: null, repeat: null });
    const once = (await ann.state()).bills.find((b) => b.title === 'Fine')!.id;
    await ann.ok('POST', `/api/money/bills/${once}/pay`, { due: '2027-01-05', date: '2027-01-05' });
    expect((await ann.state()).bills).toHaveLength(1);
  });
  it('brings back a deleted split cost', async () => {
    await ann.ok('POST', '/api/money/expenses', expense({}));
    const before = (await money()).balances;
    const { undo } = await ann.ok('DELETE', `/api/money/expenses/${(await money()).splits[0]!.id}`);
    expect((await money()).balances).not.toEqual(before);
    await ann.ok('POST', `/api/undo/${undo}`);
    expect((await money()).balances).toEqual(before);
  });
  it('keeps expenses when their category goes', async () => {
    const [first, ...rest] = (await money()).categories;
    await ann.ok('POST', '/api/money/expenses', expense({ kind: 'budget', categoryId: first!.id }));
    await ann.ok('PUT', '/api/money/categories', [...rest, { id: null, name: 'Pets', cents: 5000 }]);
    const m = await money();
    expect(m.categories.at(-1)).toMatchObject({ name: 'Pets', cents: 5000 });
    expect(m.expenses).toMatchObject([{ categoryId: null, cents: 3001 }]);
  });
});

describe('undo', () => {
  it('brings back a chore with its people and ticks, once, and only for the person who deleted it', async () => {
    const { id } = await ann.ok('POST', '/api/items', { title: 'Dishes', date: '2026-12-28', repeat: 'daily', people: [annId, benId] });
    await ann.ok('PUT', `/api/items/${id}/done`, { done: true, date: '2026-12-29' });
    const before = await ann.state();
    const { undo } = await ann.ok('DELETE', `/api/items/${id}`);
    expect((await ann.state()).items).toEqual([]);
    expect((await ben.call('POST', `/api/undo/${undo}`)).status).toBe(409);
    await ann.ok('POST', `/api/undo/${undo}`);
    expect(await ann.state()).toEqual(before);
    expect((await ann.call('POST', `/api/undo/${undo}`)).status).toBe(409);
  });
  it('does not overwrite something newer that got the same number', async () => {
    const list = (await ann.state()).lists[0]!.id;
    const { id } = await ann.ok('POST', '/api/notes', { listId: list, title: 'Old' });
    const { undo } = await ann.ok('DELETE', `/api/notes/${id}`);
    expect((await ben.ok('POST', '/api/notes', { listId: list, title: 'New' })).id).toBe(id);
    await ann.ok('POST', `/api/undo/${undo}`);
    expect((await ann.state()).notes.map((n) => n.title).sort()).toEqual(['New', 'Old']);
  });
  it('brings back a list with its notes, and refuses a note whose list is gone', async () => {
    const { id } = await ann.ok('POST', '/api/lists', { name: 'Cottage', icon: 'tent', color: '#2C5BC7', share: 'me' });
    await ann.ok('POST', '/api/notes', { listId: id, title: 'Firewood' });
    const note = await ann.ok('POST', '/api/notes', { listId: id, title: 'Matches' });
    const one = await ann.ok('DELETE', `/api/notes/${note.id}`);
    const all = await ann.ok('DELETE', `/api/lists/${id}`);
    expect((await ann.call('POST', `/api/undo/${one.undo}`)).status).toBe(409);
    await ann.ok('POST', `/api/undo/${all.undo}`);
    const s = await ann.state();
    expect(s.lists.at(-1)).toMatchObject({ name: 'Cottage', share: 'me' });
    expect(s.notes).toMatchObject([{ title: 'Firewood', listId: s.lists.at(-1)!.id }]);
  });
  it('puts back everything that was cleared from the shopping list', async () => {
    for (const title of ['Milk', 'Bread', 'Rice']) await ann.ok('POST', '/api/shopping', { title });
    const [milk, bread] = (await ann.state()).shopping;
    for (const s of [milk, bread]) await ann.ok('PATCH', `/api/shopping/${s!.id}`, { done: true });
    const { undo } = await ann.ok('DELETE', '/api/shopping/done');
    expect((await ann.state()).shopping).toHaveLength(1);
    await ann.ok('POST', `/api/undo/${undo}`);
    expect((await ann.state()).shopping.map((s) => [s.title, s.done])).toEqual([['Milk', true], ['Bread', true], ['Rice', false]]);
  });
});

describe('entering by name while developing', () => {
  const open = (devSignIn: boolean, store = db) => createApp({ db: store, baseUrl: 'http://localhost:5173', sendMail: async () => {}, devSignIn });
  const HOST = '192.168.1.5:5173';
  const post = (to: ReturnType<typeof createApp>, body: unknown, host = HOST, origin = `http://${host}`) =>
    to.request('/api/dev/enter', { method: 'POST', headers: { host, origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const me = async (to: ReturnType<typeof createApp>, res: Response) =>
    (await to.request('/api/me', { headers: { host: HOST, cookie: res.headers.get('set-cookie')!.split(';')[0]! } })).json() as Promise<any>;

  it('is not there unless asked for', async () => {
    const real = open(false);
    expect((await post(real, { member: annId }, 'localhost:5173')).ok).toBe(false);
    expect((await real.request('/api/dev/people')).ok).toBe(false);
  });
  it('lets someone back in as themselves, and someone new into the household', async () => {
    const dev = open(true);
    expect((await me(dev, await post(dev, { member: annId }))).user.email).toBe('ann@example.com');
    expect((await me(dev, await post(dev, { name: 'Sam' }))).member).toMatchObject({ name: 'Sam', role: 'adult' });
    expect((await ann.state()).members.map((m) => m.name)).toEqual(['Ann', 'Ben', 'Kim', 'Sam']);
    expect((await post(dev, { name: ' ' })).status).toBe(400);
    expect((await post(dev, { member: 999 })).status).toBe(404);
  });
  it('lets the first person in to start a household', async () => {
    const dev = open(true, openDb(':memory:'));
    expect(await me(dev, await post(dev, { name: 'Sam' }))).toEqual({ user: { email: null, name: 'Sam' }, member: null });
  });
  it('refuses other websites, also ones that point their name at this computer', async () => {
    const dev = open(true);
    expect((await post(dev, { member: annId }, HOST, 'http://evil.test')).status).toBe(403);
    expect((await post(dev, { member: annId }, 'evil.test:5173')).status).toBe(403);
    expect((await dev.request('/api/dev/people', { headers: { host: 'evil.test:5173' } })).status).toBe(403);
  });
});
