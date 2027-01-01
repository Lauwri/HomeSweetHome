import { createHash, randomBytes } from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { addDays, localDate } from '../shared/calendar.ts';
import { ICONS, LIST_COLORS, PERSON_COLORS, type Involved, type Item, type Me, type Member, type Note, type NoteList, type State } from '../shared/types.ts';
import type { DB } from './db.ts';
import { foodRoutes, foodState } from './food.ts';
import { adultsOnly, body, day, fail, idParam, name, title, type Env, type MemberRow, type UserRow } from './http.ts';
import type { SendMail } from './mail.ts';
import { addDefaultCategories, balancesOf, billsOf, moneyRoutes } from './money.ts';
import { Undo } from './undo.ts';

interface Options { db: DB; baseUrl: string; sendMail: SendMail; trustProxy?: boolean; /** Anyone who can open the app gets in by name. Never for real use. */ devSignIn?: boolean }
interface ItemRow {
  id: number; household_id: number; kind: 'chore' | 'event'; title: string; everyone: number; date: string | null; start: string | null; end: string | null;
  repeat: Item['repeat']; adults_only: number; created_by: number | null; done_at: number | null;
  people: Involved[];
}
interface ListRow { id: number; household_id: number; name: string; icon: string; color: string; share: 'all' | 'me' | 'member'; share_with: number | null; owner_id: number | null }
interface NoteRow { id: number; list_id: number; title: string; body: string; date: string | null; start: string | null; end: string | null; flagged: number; urgent: number; done_at: number | null }

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const LOGIN_TTL = 20 * MINUTE;
const INVITE_TTL = 7 * DAY;
const SESSION_TTL = 180 * DAY;
const COOKIE = 'household_session';

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
const secret = () => randomBytes(32).toString('base64url');

const email = z.string().trim().toLowerCase().max(200).pipe(z.email());
const date = day.nullable();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable();
const role = z.enum(['adult', 'child']);
const itemFields = z.object({
  kind: z.enum(['chore', 'event']), title, people: z.array(z.int()).max(50), everyone: z.boolean(), date, start: time, end: time,
  repeat: z.enum(['daily', 'weekly', 'biweekly', 'monthly']).nullable(), adultsOnly: z.boolean(),
}).partial();
const listFields = z.object({ name, icon: z.enum(ICONS), color: z.enum(LIST_COLORS), share: z.union([z.literal('all'), z.literal('me'), z.int()]) });
const noteFields = z.object({ listId: z.int(), title, body: z.string().max(5000), date, start: time, end: time, flagged: z.boolean(), urgent: z.boolean(), done: z.boolean() }).partial();

export function createApp({ db, baseUrl, sendMail, trustProxy = false, devSignIn = false }: Options) {
  const app = new Hono<Env>();
  // While developing, phones open the app by the computer's network address, so the address is whichever one was used.
  const addressOf = (c: Context) => (devSignIn ? `http://${c.req.header('host')}` : baseUrl);
  const secure = baseUrl.startsWith('https:');

  // --- helpers -------------------------------------------------------------

  const attempts = new Map<string, { count: number; resetAt: number }>();
  function limit(key: string, max: number, windowMs: number) {
    const now = Date.now();
    if (attempts.size > 10_000) for (const [k, v] of attempts) if (v.resetAt < now) attempts.delete(k);
    const entry = attempts.get(key);
    if (!entry || entry.resetAt < now) attempts.set(key, { count: 1, resetAt: now + windowMs });
    else if (++entry.count > max) throw fail(429, 'Too many tries. Please wait a while and try again.');
  }
  function clientIp(c: Context): string {
    // The nearest proxy appends the address it saw, so only the last one can be trusted.
    if (trustProxy) return c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() ?? 'unknown';
    try { return getConnInfo(c).remote.address ?? 'unknown'; } catch { return 'unknown'; }
  }

  function signIn(c: Context, userId: number) {
    const token = secret();
    db.prepare('INSERT INTO sessions (hash, user_id, expires_at) VALUES (?, ?, ?)').run(hash(token), userId, Date.now() + SESSION_TTL);
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', secure, path: '/', maxAge: SESSION_TTL / 1000 });
  }
  function currentUser(c: Context): UserRow | undefined {
    const token = getCookie(c, COOKIE);
    if (!token) return undefined;
    return db.prepare('SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires_at > ?')
      .get(hash(token), Date.now()) as UserRow | undefined;
  }
  const memberOf = (userId: number) => db.prepare('SELECT * FROM members WHERE user_id = ?').get(userId) as MemberRow | undefined;
  const toMember = (m: MemberRow): Member => ({ id: m.id, name: m.name, role: m.role, color: m.color, joined: m.user_id !== null });

  function addMember(householdId: number, called: string, as: Member['role']) {
    const used = (db.prepare('SELECT color FROM members WHERE household_id = ? AND removed_at IS NULL').all(householdId) as { color: string }[]).map((m) => m.color);
    const color = PERSON_COLORS.find((p) => !used.includes(p)) ?? PERSON_COLORS[used.length % PERSON_COLORS.length]!;
    return db.prepare('INSERT INTO members (household_id, name, role, color) VALUES (?, ?, ?, ?) RETURNING *').get(householdId, called, as, color) as MemberRow;
  }

  // Tells every open screen of a household to fetch again.
  const listeners = new Map<number, Set<() => void>>();
  const changed = (householdId: number) => listeners.get(householdId)?.forEach((notify) => notify());

  // --- middleware ----------------------------------------------------------

  app.use(secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"] },
    referrerPolicy: 'no-referrer',
    strictTransportSecurity: secure ? 'max-age=31536000' : false,
  }));
  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: 'Something went wrong. Please try again.' }, 500);
  });
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    // Without sign-in, a website could point its own name at this computer and read everything. It cannot do that with a plain address.
    if (devSignIn && !/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?$/.test(c.req.header('host') ?? '')) throw fail(403, 'Open the app by its network address.');
    // Browsers always send Origin on these, so another site cannot act with a signed-in person's cookie.
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('origin') !== new URL(addressOf(c)).origin) throw fail(403, 'This request came from another site.');
    await next();
  });

  // --- signing in ----------------------------------------------------------

  app.post('/api/auth/start', async (c) => {
    const input = await body(c, z.object({ email, name: z.string().trim().max(60).default(''), invite: z.string().max(100).optional() }));
    limit(`ip:${clientIp(c)}`, 30, 60 * MINUTE);
    limit(`mail:${input.email}`, 5, 60 * MINUTE);
    const token = secret();
    db.prepare('DELETE FROM login_tokens WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO login_tokens (hash, email, name, invite, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(hash(token), input.email, input.name, input.invite ?? null, Date.now() + LOGIN_TTL);
    await sendMail(input.email, 'Your sign-in link', `Open this link to sign in to HomeSweetHome:\n\n${addressOf(c)}/signin#${token}\n\nIt works once, for 20 minutes. If you did not ask for it, you can ignore this email.`);
    return c.json({ ok: true });
  });

  app.post('/api/auth/verify', async (c) => {
    const { token } = await body(c, z.object({ token: z.string().max(200) }));
    limit(`ip:${clientIp(c)}`, 30, 60 * MINUTE);
    const row = db.prepare('DELETE FROM login_tokens WHERE hash = ? RETURNING *').get(hash(token)) as { email: string; name: string; invite: string | null; expires_at: number } | undefined;
    if (!row || row.expires_at < Date.now()) throw fail(400, 'This link has already been used or is too old. Ask for a new one.');
    let user = db.prepare('SELECT id, email, name FROM users WHERE email = ?').get(row.email) as UserRow | undefined;
    if (!user) {
      user = db.prepare('INSERT INTO users (email, name, created_at) VALUES (?, ?, ?) RETURNING id, email, name').get(row.email, row.name, Date.now()) as UserRow;
    }
    let notice: string | undefined;
    if (row.invite) {
      try { acceptInvite(row.invite, user); } catch (err) {
        if (!(err instanceof HTTPException)) throw err;
        notice = err.message; // Still sign them in; the app shows why joining did not work.
      }
    }
    signIn(c, user.id);
    return c.json({ ok: true, notice });
  });

  if (devSignIn) {
    app.get('/api/dev/people', (c) => c.json((db.prepare('SELECT * FROM members WHERE removed_at IS NULL ORDER BY id').all() as MemberRow[]).map(toMember)));

    /** Enters as someone already here, or as a new adult in the oldest household. */
    app.post('/api/dev/enter', async (c) => {
      const input = await body(c, z.union([z.object({ member: z.int() }), z.object({ name })]));
      const newUser = (called: string) => (db.prepare('INSERT INTO users (name, created_at) VALUES (?, ?) RETURNING id').get(called, Date.now()) as { id: number }).id;
      const userId = db.transaction(() => {
        let member: MemberRow | undefined;
        if ('member' in input) {
          member = db.prepare('SELECT * FROM members WHERE id = ? AND removed_at IS NULL').get(input.member) as MemberRow | undefined;
          if (!member) throw fail(404, 'That person is no longer here.');
        } else {
          const home = db.prepare('SELECT id FROM households ORDER BY id LIMIT 1').get() as { id: number } | undefined;
          if (!home) return newUser(input.name); // The app then asks them to start the first household.
          member = addMember(home.id, input.name, 'adult');
        }
        if (member.user_id !== null) return member.user_id;
        const id = newUser(member.name);
        db.prepare('UPDATE members SET user_id = ? WHERE id = ?').run(id, member.id);
        db.prepare('DELETE FROM invites WHERE member_id = ?').run(member.id);
        changed(member.household_id);
        return id;
      })();
      signIn(c, userId);
      return c.json({ ok: true });
    });
  }

  app.post('/api/auth/signout', (c) => {
    const token = getCookie(c, COOKIE);
    if (token) db.prepare('DELETE FROM sessions WHERE hash = ?').run(hash(token));
    deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.get('/api/me', (c) => {
    const user = currentUser(c);
    if (!user) return c.json(null);
    const member = memberOf(user.id);
    return c.json({ user: { email: user.email, name: user.name }, member: member ? toMember(member) : null } satisfies Me);
  });

  // --- invites -------------------------------------------------------------

  function findInvite(code: string) {
    const row = db.prepare(`SELECT m.*, h.name AS household FROM invites i JOIN members m ON m.id = i.member_id JOIN households h ON h.id = m.household_id
      WHERE i.hash = ? AND i.expires_at > ?`).get(hash(code), Date.now()) as (MemberRow & { household: string }) | undefined;
    if (!row) throw fail(404, 'This invite has already been used or is too old. Ask for a new one.');
    return row;
  }
  function acceptInvite(code: string, user: UserRow) {
    const invite = findInvite(code);
    if (memberOf(user.id)) throw fail(409, 'You already belong to a household.');
    if (invite.user_id !== null) throw fail(409, 'Someone has already joined with this name.');
    db.transaction(() => {
      db.prepare('UPDATE members SET user_id = ? WHERE id = ?').run(user.id, invite.id);
      db.prepare('DELETE FROM invites WHERE member_id = ?').run(invite.id);
    })();
    changed(invite.household_id);
  }

  app.get('/api/invites/:code', (c) => {
    limit(`ip:${clientIp(c)}`, 30, 60 * MINUTE);
    const invite = findInvite(c.req.param('code'));
    return c.json({ household: invite.household, name: invite.name, role: invite.role });
  });

  app.post('/api/invites/:code/accept', (c) => {
    limit(`ip:${clientIp(c)}`, 30, 60 * MINUTE);
    const code = c.req.param('code');
    const invite = findInvite(code);
    const user = currentUser(c);
    if (invite.role === 'child') {
      // Children need no email: the link itself signs them in, also on a second device.
      if (user && memberOf(user.id)) throw fail(409, 'Someone is already signed in here. Sign out first, or open the link on the child’s own device.');
      const userId = invite.user_id
        ?? (db.prepare('INSERT INTO users (name, created_at) VALUES (?, ?) RETURNING id').get(invite.name, Date.now()) as { id: number }).id;
      db.transaction(() => {
        db.prepare('UPDATE members SET user_id = ? WHERE id = ?').run(userId, invite.id);
        db.prepare('DELETE FROM invites WHERE member_id = ?').run(invite.id);
      })();
      changed(invite.household_id);
      signIn(c, userId);
    } else {
      if (!user) throw fail(401, 'Sign in with your email to join.');
      acceptInvite(code, user);
    }
    return c.json({ ok: true });
  });

  // --- starting a household ------------------------------------------------

  app.post('/api/household', async (c) => {
    const user = currentUser(c);
    if (!user) throw fail(401, 'Please sign in.');
    if (memberOf(user.id)) throw fail(409, 'You already belong to a household.');
    const input = await body(c, z.object({ name, myName: name }));
    db.transaction(() => {
      const { id } = db.prepare('INSERT INTO households (name, created_at) VALUES (?, ?) RETURNING id').get(input.name, Date.now()) as { id: number };
      db.prepare("INSERT INTO members (household_id, user_id, name, role, color) VALUES (?, ?, ?, 'adult', ?)").run(id, user.id, input.myName, PERSON_COLORS[0]);
      db.prepare("INSERT INTO lists (household_id, name, icon, color, share) VALUES (?, 'House notes', 'home', ?, 'all')").run(id, LIST_COLORS[0]);
      addDefaultCategories(db, id);
    })();
    return c.json({ ok: true });
  });

  // --- everything below needs a household ----------------------------------

  const api = new Hono<Env>();
  const undo = new Undo(db);
  api.use(async (c, next) => {
    const user = currentUser(c);
    const member = user && memberOf(user.id);
    if (!user || !member) throw fail(401, 'Please sign in.');
    c.set('user', user);
    c.set('member', member);
    await next();
    if (!['GET', 'HEAD'].includes(c.req.method) && c.res.ok) changed(member.household_id);
  });

  api.get('/events', (c) => {
    const { household_id } = c.get('member');
    c.header('X-Accel-Buffering', 'no');
    return streamSSE(c, async (stream) => {
      const set = listeners.get(household_id) ?? new Set();
      listeners.set(household_id, set);
      const notify = () => { void stream.writeSSE({ event: 'change', data: '' }); };
      set.add(notify);
      let open = true;
      stream.onAbort(() => { open = false; set.delete(notify); if (!set.size) listeners.delete(household_id); });
      while (open) {
        await stream.writeSSE({ event: 'ping', data: '' });
        await stream.sleep(25_000);
      }
    });
  });

  // Who may see what is decided here, on the server, not in the screens.
  /** Everyone who does it or has been asked to, without those who said no. */
  const involved = (i: ItemRow) => i.people.filter((p) => p.status !== 'no').map((p) => p.id);
  const canSeeItem = (me: MemberRow, i: ItemRow) => me.role === 'adult' || !i.adults_only || involved(i).includes(me.id);
  const canSeeList = (me: MemberRow, l: ListRow) => l.share === 'all' || l.owner_id === me.id || (l.share === 'member' && l.share_with === me.id);

  const toItem = (i: ItemRow): Item => ({
    id: i.id, kind: i.kind, title: i.title, people: i.people, everyone: !!i.everyone,
    date: i.date, start: i.start, end: i.end, repeat: i.repeat, adultsOnly: !!i.adults_only, createdBy: i.created_by, done: i.done_at !== null,
  });
  const toList = (l: ListRow): NoteList => ({ id: l.id, name: l.name, icon: l.icon, color: l.color, ownerId: l.owner_id, share: l.share === 'member' ? l.share_with ?? 'me' : l.share });
  const toNote = (n: NoteRow): Note => ({
    id: n.id, listId: n.list_id, title: n.title, body: n.body, date: n.date, start: n.start, end: n.end, flagged: !!n.flagged, urgent: !!n.urgent, done: n.done_at !== null,
  });

  function withPeople(rows: Omit<ItemRow, 'people'>[]): ItemRow[] {
    const all = db.prepare('SELECT item_id, member_id, status, asked_by FROM item_people WHERE item_id IN (SELECT value FROM json_each(?)) ORDER BY rowid')
      .all(JSON.stringify(rows.map((r) => r.id))) as { item_id: number; member_id: number; status: Involved['status']; asked_by: number | null }[];
    const byItem = Map.groupBy(all, (p) => p.item_id);
    return rows.map((r) => ({ ...r, people: (byItem.get(r.id) ?? []).map((p) => ({ id: p.member_id, status: p.status, askedBy: p.asked_by })) }));
  }

  api.get('/state', (c) => {
    const me = c.get('member');
    const hid = me.household_id;
    const since = addDays(localDate(), -400);
    const items = withPeople(db.prepare(`SELECT * FROM items WHERE household_id = ? AND (repeat IS NOT NULL OR date >= ? OR done_at IS NULL OR (date IS NULL AND done_at > ?)) ORDER BY id`)
      .all(hid, since, Date.now() - 30 * DAY) as Omit<ItemRow, 'people'>[]).filter((i) => canSeeItem(me, i));
    const visible = new Set(items.map((i) => i.id));
    const ticks = db.prepare('SELECT t.item_id, t.date FROM ticks t JOIN items i ON i.id = t.item_id WHERE i.household_id = ? AND t.date >= ?').all(hid, since) as { item_id: number; date: string }[];
    const lists = (db.prepare('SELECT * FROM lists WHERE household_id = ? ORDER BY id').all(hid) as ListRow[]).filter((l) => canSeeList(me, l));
    const listIds = new Set(lists.map((l) => l.id));
    const notes = (db.prepare('SELECT n.* FROM notes n JOIN lists l ON l.id = n.list_id WHERE l.household_id = ? ORDER BY n.id').all(hid) as NoteRow[]).filter((n) => listIds.has(n.list_id));
    return c.json({
      me: toMember(me),
      household: db.prepare('SELECT id, name FROM households WHERE id = ?').get(hid) as State['household'],
      members: (db.prepare('SELECT * FROM members WHERE household_id = ? AND removed_at IS NULL ORDER BY id').all(hid) as MemberRow[]).map(toMember),
      items: items.map(toItem),
      ticks: ticks.filter((t) => visible.has(t.item_id)).map((t) => `${t.item_id}:${t.date}`),
      lists: lists.map(toList),
      notes: notes.map(toNote),
      ...foodState(db, hid),
      bills: me.role === 'adult' ? billsOf(db, hid) : [],
    } satisfies State);
  });

  // --- people --------------------------------------------------------------

  api.patch('/household', async (c) => {
    const me = c.get('member');
    adultsOnly(me);
    const input = await body(c, z.object({ name }));
    db.prepare('UPDATE households SET name = ? WHERE id = ?').run(input.name, me.household_id);
    return c.json({ ok: true });
  });

  function findMember(me: MemberRow, id: number) {
    const row = db.prepare('SELECT * FROM members WHERE id = ? AND household_id = ? AND removed_at IS NULL').get(id, me.household_id) as MemberRow | undefined;
    if (!row) throw fail(404, 'That person is not in this household.');
    return row;
  }

  api.post('/members', async (c) => {
    const me = c.get('member');
    adultsOnly(me);
    const input = await body(c, z.object({ name, role }));
    return c.json(toMember(addMember(me.household_id, input.name, input.role)));
  });

  api.patch('/members/:id', async (c) => {
    const me = c.get('member');
    const target = findMember(me, idParam(c));
    if (target.id !== me.id) adultsOnly(me);
    const input = await body(c, z.object({ name, role }).partial());
    if (input.role && input.role !== target.role) {
      adultsOnly(me);
      if (target.id === me.id) throw fail(409, 'Another adult has to change this for you.');
      if (input.role === 'child' && balancesOf(db, me.household_id).get(target.id)) throw fail(409, `Settle up with ${target.name} under Money first.`);
      // An invite sent to a child signs in without email, so it must not survive the change.
      db.prepare('DELETE FROM invites WHERE member_id = ?').run(target.id);
    }
    db.prepare('UPDATE members SET name = ?, role = ? WHERE id = ?').run(input.name ?? target.name, input.role ?? target.role, target.id);
    return c.json({ ok: true });
  });

  api.delete('/members/:id', (c) => {
    const me = c.get('member');
    adultsOnly(me);
    const target = findMember(me, idParam(c));
    if (target.id === me.id) throw fail(409, 'You cannot remove yourself.');
    if (balancesOf(db, me.household_id).get(target.id)) throw fail(409, `Settle up with ${target.name} under Money first.`);
    db.transaction(() => {
      db.prepare("DELETE FROM lists WHERE owner_id = ? AND share = 'me'").run(target.id);
      // A list the two of them shared stays with whoever is left.
      db.prepare("UPDATE lists SET share = 'me', owner_id = share_with, share_with = NULL WHERE owner_id = ? AND share = 'member'").run(target.id);
      db.prepare("UPDATE lists SET share = 'me', share_with = NULL WHERE share_with = ?").run(target.id);
      db.prepare('UPDATE lists SET owner_id = NULL WHERE owner_id = ?').run(target.id);
      db.prepare('UPDATE meals SET cook_id = NULL WHERE cook_id = ?').run(target.id);
      db.prepare('DELETE FROM item_people WHERE member_id = ?').run(target.id);
      db.prepare('DELETE FROM invites WHERE member_id = ?').run(target.id);
      // The row stays because past expenses refer to it.
      db.prepare('UPDATE members SET user_id = NULL, removed_at = ? WHERE id = ?').run(Date.now(), target.id);
      if (target.user_id !== null) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.user_id);
        db.prepare('DELETE FROM users WHERE id = ? AND email IS NULL').run(target.user_id);
      }
    })();
    return c.json({ ok: true });
  });

  api.post('/members/:id/invite', (c) => {
    const me = c.get('member');
    adultsOnly(me);
    const target = findMember(me, idParam(c));
    if (target.role === 'adult' && target.user_id !== null) throw fail(409, `${target.name} has already joined and can sign in with email.`);
    const code = randomBytes(12).toString('base64url');
    db.transaction(() => {
      db.prepare('DELETE FROM invites WHERE member_id = ? OR expires_at < ?').run(target.id, Date.now());
      db.prepare('INSERT INTO invites (hash, member_id, expires_at) VALUES (?, ?, ?)').run(hash(code), target.id, Date.now() + INVITE_TTL);
    })();
    return c.json({ url: `${addressOf(c)}/join#${code}` });
  });

  // --- chores and events ---------------------------------------------------

  function findItem(me: MemberRow, id: number) {
    const row = db.prepare('SELECT * FROM items WHERE id = ? AND household_id = ?').get(id, me.household_id) as Omit<ItemRow, 'people'> | undefined;
    const item = row && withPeople([row])[0];
    if (!item || !canSeeItem(me, item)) throw fail(404, 'That is no longer here. Someone may have deleted it.');
    return item;
  }

  /** Works out who is on an item after a change. Anyone new is asked first, unless they add themselves or it is an event. */
  function nextPeople(me: MemberRow, before: ItemRow | null, wanted: number[] | undefined, kind: Item['kind'], everyone: boolean): Involved[] {
    const old = before?.people ?? [];
    if (everyone) return [];
    const kept = wanted === undefined ? old : [...new Set(wanted)].map((id): Involved => {
      findMember(me, id);
      const known = old.find((p) => p.id === id && p.status !== 'no');
      if (known) return known;
      return id === me.id || kind === 'event' ? { id, status: 'yes', askedBy: null } : { id, status: 'asked', askedBy: me.id };
    });
    return kind === 'event' ? kept.filter((p) => p.status !== 'no').map((p) => ({ ...p, status: 'yes' })) : kept;
  }

  function saveItem(me: MemberRow, before: ItemRow | null, input: z.infer<typeof itemFields>): number {
    const old = before ? toItem(before)
      : { kind: 'chore' as const, title: '', everyone: false, date: null, start: null, end: null, repeat: null, adultsOnly: false };
    const { people: wanted, ...fields } = input;
    const next = { ...old, ...fields };
    if (!next.title) throw fail(400, 'Give it a name first.');
    if (wanted?.length) next.everyone = false;
    if (!next.date) { next.start = null; next.repeat = null; }
    // An end before the start is on the next day.
    if (!next.start || next.end === next.start) next.end = null;

    const people = nextPeople(me, before, wanted, next.kind, next.everyone);
    const now = people.filter((p) => p.status !== 'no').map((p) => p.id);
    if (me.role === 'child') {
      const was = before ? involved(before) : [];
      const touched = [...now.filter((id) => !was.includes(id)), ...was.filter((id) => !now.includes(id))];
      if (touched.some((id) => id !== me.id) || next.everyone !== old.everyone) throw fail(403, 'Only adults can choose who else does it.');
      if (next.adultsOnly !== old.adultsOnly) throw fail(403, 'Only adults can change that.');
    }
    // A child who has been given a job must be able to see it.
    if (next.everyone || now.some((id) => findMember(me, id).role === 'child')) next.adultsOnly = false;

    const values = {
      id: before?.id ?? null, household_id: me.household_id, kind: next.kind, title: next.title, everyone: +next.everyone, date: next.date, start: next.start,
      end: next.end, repeat: next.repeat, adults_only: +next.adultsOnly, created_by: me.id, created_at: Date.now(),
    };
    return db.transaction(() => {
      let id = before?.id;
      if (id !== undefined) {
        db.prepare(`UPDATE items SET kind = @kind, title = @title, everyone = @everyone, date = @date, start = @start, "end" = @end,
          repeat = @repeat, adults_only = @adults_only WHERE id = @id`).run(values);
        db.prepare('DELETE FROM item_people WHERE item_id = ?').run(id);
      } else {
        ({ id } = db.prepare(`INSERT INTO items (household_id, kind, title, everyone, date, start, "end", repeat, adults_only, created_by, created_at)
          VALUES (@household_id, @kind, @title, @everyone, @date, @start, @end, @repeat, @adults_only, @created_by, @created_at) RETURNING id`).get(values) as { id: number });
      }
      for (const p of people) db.prepare('INSERT INTO item_people (item_id, member_id, status, asked_by) VALUES (?, ?, ?, ?)').run(id, p.id, p.status, p.askedBy);
      return id;
    })();
  }
  /** Children may change what is theirs, what they added, and chores nobody has taken. */
  const mayEdit = (me: MemberRow, i: ItemRow) =>
    me.role === 'adult' || i.created_by === me.id || involved(i).includes(me.id) || (i.kind === 'chore' && !i.everyone && !involved(i).length);

  api.post('/items', async (c) => c.json({ id: saveItem(c.get('member'), null, await body(c, itemFields)) }));

  api.patch('/items/:id', async (c) => {
    const me = c.get('member');
    const input = await body(c, itemFields);
    const item = findItem(me, idParam(c));
    if (!mayEdit(me, item)) throw fail(403, 'Ask an adult to change this one.');
    saveItem(me, item, input);
    return c.json({ ok: true });
  });

  api.delete('/items/:id', (c) => {
    const me = c.get('member');
    const item = findItem(me, idParam(c));
    if (me.role !== 'adult' && item.created_by !== me.id) throw fail(403, 'Ask an adult to delete this one.');
    return c.json({ undo: undo.offer(me, undo.remove('items', item.id, [['item_people', 'item_id'], ['ticks', 'item_id']])) });
  });

  api.put('/items/:id/done', async (c) => {
    const me = c.get('member');
    const input = await body(c, z.object({ done: z.boolean(), date }));
    const item = findItem(me, idParam(c));
    if (!mayEdit(me, item) && !item.everyone) throw fail(403, 'This one belongs to someone else.');
    if (item.repeat) {
      if (!input.date) throw fail(400, 'Which day was it done?');
      if (input.done) db.prepare('INSERT OR IGNORE INTO ticks (item_id, date, done_by) VALUES (?, ?, ?)').run(item.id, input.date, me.id);
      else db.prepare('DELETE FROM ticks WHERE item_id = ? AND date = ?').run(item.id, input.date);
    } else {
      db.prepare('UPDATE items SET done_at = ? WHERE id = ?').run(input.done ? Date.now() : null, item.id);
    }
    return c.json({ ok: true });
  });

  api.post('/items/:id/answer', async (c) => {
    const me = c.get('member');
    const { yes } = await body(c, z.object({ yes: z.boolean() }));
    const item = findItem(me, idParam(c));
    if (!item.people.some((p) => p.id === me.id && p.status === 'asked')) throw fail(409, 'This is no longer waiting for your answer.');
    db.prepare('UPDATE item_people SET status = ? WHERE item_id = ? AND member_id = ?').run(yes ? 'yes' : 'no', item.id, me.id);
    return c.json({ ok: true });
  });

  // --- notes ---------------------------------------------------------------

  function findList(me: MemberRow, id: number) {
    const row = db.prepare('SELECT * FROM lists WHERE id = ? AND household_id = ?').get(id, me.household_id) as ListRow | undefined;
    if (!row || !canSeeList(me, row)) throw fail(404, 'That list is no longer here.');
    return row;
  }
  function shareColumns(me: MemberRow, share: NoteList['share']) {
    if (typeof share === 'string') return { share, share_with: null };
    const other = findMember(me, share);
    return other.id === me.id ? { share: 'me', share_with: null } : { share: 'member', share_with: other.id };
  }
  /** The person who made a list looks after it. Shared lists without one, such as the first list, belong to the adults. */
  const mayManageList = (me: MemberRow, l: ListRow) => l.owner_id === me.id || (me.role === 'adult' && l.share === 'all');

  api.post('/lists', async (c) => {
    const me = c.get('member');
    const input = await body(c, listFields);
    const values = { ...input, ...shareColumns(me, input.share), household_id: me.household_id, owner_id: me.id };
    return c.json(db.prepare('INSERT INTO lists (household_id, name, icon, color, share, share_with, owner_id) VALUES (@household_id, @name, @icon, @color, @share, @share_with, @owner_id) RETURNING id').get(values));
  });

  api.patch('/lists/:id', async (c) => {
    const me = c.get('member');
    const input = await body(c, listFields.partial());
    const list = findList(me, idParam(c));
    if (!mayManageList(me, list)) throw fail(403, 'Only the person who made this list can change it.');
    const share = input.share === undefined ? { share: list.share, share_with: list.share_with } : shareColumns(me, input.share);
    // Making a list private keeps it with the person who does so, so it cannot vanish for everyone.
    const owner_id = share.share === 'all' ? list.owner_id : list.owner_id ?? me.id;
    if (share.share !== 'all' && owner_id !== me.id) throw fail(403, 'Only the person who made this list can make it private.');
    db.prepare('UPDATE lists SET name = @name, icon = @icon, color = @color, share = @share, share_with = @share_with, owner_id = @owner_id WHERE id = @id')
      .run({ name: input.name ?? list.name, icon: input.icon ?? list.icon, color: input.color ?? list.color, ...share, owner_id, id: list.id });
    return c.json({ ok: true });
  });

  api.delete('/lists/:id', (c) => {
    const me = c.get('member');
    const list = findList(me, idParam(c));
    if (!mayManageList(me, list)) throw fail(403, 'Only the person who made this list can delete it.');
    return c.json({ undo: undo.offer(me, undo.remove('lists', list.id, [['notes', 'list_id']])) });
  });

  function saveNote(me: MemberRow, before: NoteRow | null, input: z.infer<typeof noteFields>) {
    const listId = input.listId ?? before?.list_id;
    if (listId === undefined) throw fail(400, 'Choose a list first.');
    findList(me, listId);
    const old = before ? toNote(before) : { title: '', body: '', date: null, start: null, end: null, flagged: false, urgent: false, done: false };
    const n = { ...old, ...input };
    if (!n.title) throw fail(400, 'Write something first.');
    if (!n.date) n.start = null;
    if (!n.start || n.end === n.start) n.end = null;
    const values = {
      id: before?.id ?? null, list_id: listId, title: n.title, body: n.body, date: n.date, start: n.start, end: n.end,
      flagged: +n.flagged, urgent: +n.urgent, done_at: n.done ? before?.done_at ?? Date.now() : null, created_at: Date.now(),
    };
    if (before) {
      db.prepare('UPDATE notes SET list_id = @list_id, title = @title, body = @body, date = @date, start = @start, "end" = @end, flagged = @flagged, urgent = @urgent, done_at = @done_at WHERE id = @id').run(values);
      return before.id;
    }
    return (db.prepare('INSERT INTO notes (list_id, title, body, date, start, "end", flagged, urgent, done_at, created_at) VALUES (@list_id, @title, @body, @date, @start, @end, @flagged, @urgent, @done_at, @created_at) RETURNING id').get(values) as { id: number }).id;
  }
  function findNote(me: MemberRow, id: number) {
    const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as NoteRow | undefined;
    if (!row) throw fail(404, 'That note is no longer here.');
    findList(me, row.list_id);
    return row;
  }

  api.post('/notes', async (c) => c.json({ id: saveNote(c.get('member'), null, await body(c, noteFields)) }));
  api.patch('/notes/:id', async (c) => {
    const me = c.get('member');
    const input = await body(c, noteFields);
    saveNote(me, findNote(me, idParam(c)), input);
    return c.json({ ok: true });
  });
  api.delete('/notes/:id', (c) => {
    const me = c.get('member');
    return c.json({ undo: undo.offer(me, undo.remove('notes', findNote(me, idParam(c)).id)) });
  });

  foodRoutes({ api, db, undo, findMember });
  moneyRoutes({ api, db, undo, findMember });

  api.post('/undo/:token', (c) => {
    undo.use(c.get('member'), c.req.param('token'));
    return c.json({ ok: true });
  });

  app.route('/api', api);
  app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404));
  return app;
}
