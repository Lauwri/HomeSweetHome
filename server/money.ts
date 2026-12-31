import { z } from 'zod';
import { addMonths, dayOfMonth } from '../shared/calendar.ts';
import { nextDue, splitEvenly, transfersFor } from '../shared/money.ts';
import type { Bill, BillRepeat, Category, Expense, Money, Settlement } from '../shared/types.ts';
import type { DB } from './db.ts';
import { adultsOnly, body, day, fail, idParam, name, title, type MemberRow, type Section } from './http.ts';

interface BillRow { id: number; title: string; cents: number; due: string; day: number; category_id: number | null; repeat: BillRepeat | null }
interface ExpenseRow { id: number; kind: Expense['kind']; title: string; cents: number; date: string; paid_by: number; category_id: number | null; people: string }

const cents = z.int().min(1).max(100_000_000);
const billFields = z.object({ title, cents, due: day, categoryId: z.int().nullable(), repeat: z.union([z.literal(1), z.literal(3), z.literal(12)]).nullable() });
const expenseFields = z.object({ title, cents, date: day, paidBy: z.int(), kind: z.enum(['budget', 'split']), categoryId: z.int().nullable(), people: z.array(z.int()).max(50) });
const SELECT_EXPENSES = 'SELECT e.*, (SELECT json_group_array(member_id) FROM expense_shares WHERE expense_id = e.id) AS people FROM expenses e WHERE e.household_id = ?';

export function addDefaultCategories(db: DB, householdId: number) {
  for (const category of ['Groceries', 'Home', 'Transport', 'Fun and other']) db.prepare('INSERT INTO categories (household_id, name) VALUES (?, ?)').run(householdId, category);
}

export const billsOf = (db: DB, householdId: number) =>
  (db.prepare('SELECT * FROM bills WHERE household_id = ? ORDER BY due, id').all(householdId) as BillRow[])
    .map((b): Bill => ({ id: b.id, title: b.title, cents: b.cents, due: b.due, categoryId: b.category_id, repeat: b.repeat }));

/** What each person is owed (positive) or owes (negative) for split costs. The balances always add up to zero. */
export function balancesOf(db: DB, householdId: number): Map<number, number> {
  const rows = db.prepare(`SELECT id, SUM(cents) AS cents FROM (
      SELECT paid_by AS id, cents FROM expenses WHERE household_id = @h AND kind = 'split'
      UNION ALL SELECT s.member_id, -s.cents FROM expense_shares s JOIN expenses e ON e.id = s.expense_id WHERE e.household_id = @h
      UNION ALL SELECT from_id, cents FROM settlements WHERE household_id = @h
      UNION ALL SELECT to_id, -cents FROM settlements WHERE household_id = @h
    ) GROUP BY id`).all({ h: householdId }) as { id: number; cents: number }[];
  return new Map(rows.map((r) => [r.id, r.cents]));
}

export function moneyRoutes({ api, db, undo, findMember }: Section) {
  // Children never get further than this, whatever the screens show.
  api.use('/money/*', async (c, next) => { adultsOnly(c.get('member')); await next(); });

  const findAdult = (me: MemberRow, id: number) => {
    const member = findMember(me, id);
    if (member.role !== 'adult') throw fail(400, 'Only adults can take part in costs.');
    return member;
  };
  const checkCategory = (me: MemberRow, id: number | null) => {
    if (id !== null && !db.prepare('SELECT 1 FROM categories WHERE id = ? AND household_id = ?').get(id, me.household_id)) throw fail(404, 'That category is no longer here.');
  };
  const toExpense = (e: ExpenseRow): Expense => ({ id: e.id, title: e.title, cents: e.cents, date: e.date, paidBy: e.paid_by, kind: e.kind, categoryId: e.category_id, people: JSON.parse(e.people) });

  api.get('/money/:month', (c) => {
    const { household_id: hid } = c.get('member');
    const parsed = day.safeParse(`${c.req.param('month')}-01`);
    if (!parsed.success) throw fail(404, 'Not found.');
    const month = parsed.data;
    const balances = balancesOf(db, hid);
    return c.json({
      month: month.slice(0, 7),
      categories: db.prepare('SELECT id, name, cents FROM categories WHERE household_id = ? ORDER BY id').all(hid) as Category[],
      expenses: (db.prepare(`${SELECT_EXPENSES} AND kind = 'budget' AND date >= ? AND date < ? ORDER BY date DESC, id DESC`).all(hid, month, addMonths(month, 1)) as ExpenseRow[]).map(toExpense),
      splits: (db.prepare(`${SELECT_EXPENSES} AND kind = 'split' ORDER BY date DESC, id DESC LIMIT 100`).all(hid) as ExpenseRow[]).map(toExpense),
      settlements: db.prepare('SELECT id, from_id AS "from", to_id AS "to", cents, date FROM settlements WHERE household_id = ? ORDER BY date DESC, id DESC LIMIT 50').all(hid) as Settlement[],
      balances: [...balances].map(([id, amount]) => ({ id, cents: amount })),
      transfers: transfersFor(balances),
      names: Object.fromEntries((db.prepare('SELECT id, name FROM members WHERE household_id = ?').all(hid) as { id: number; name: string }[]).map((m) => [m.id, m.name])),
    } satisfies Money);
  });

  // --- budget --------------------------------------------------------------

  api.put('/money/categories', async (c) => {
    const me = c.get('member');
    const input = await body(c, z.array(z.object({ id: z.int().nullable(), name, cents: z.int().min(0).max(100_000_000) })).max(30));
    db.transaction(() => {
      const kept = input.flatMap((i) => (i.id === null ? [] : [i.id]));
      kept.forEach((id) => checkCategory(me, id));
      db.prepare('DELETE FROM categories WHERE household_id = ? AND id NOT IN (SELECT value FROM json_each(?))').run(me.household_id, JSON.stringify(kept));
      for (const i of input) {
        if (i.id === null) db.prepare('INSERT INTO categories (household_id, name, cents) VALUES (?, ?, ?)').run(me.household_id, i.name, i.cents);
        else db.prepare('UPDATE categories SET name = ?, cents = ? WHERE id = ?').run(i.name, i.cents, i.id);
      }
    })();
    return c.json({ ok: true });
  });

  // --- bills ---------------------------------------------------------------

  const findBill = (me: MemberRow, id: number) => {
    const bill = db.prepare('SELECT * FROM bills WHERE id = ? AND household_id = ?').get(id, me.household_id) as BillRow | undefined;
    if (!bill) throw fail(404, 'That bill is no longer here.');
    return bill;
  };
  api.post('/money/bills', async (c) => {
    const me = c.get('member');
    const b = await body(c, billFields);
    checkCategory(me, b.categoryId);
    db.prepare('INSERT INTO bills (household_id, title, cents, due, day, category_id, repeat) VALUES (?, ?, ?, ?, ?, ?, ?)').run(me.household_id, b.title, b.cents, b.due, dayOfMonth(b.due), b.categoryId, b.repeat);
    return c.json({ ok: true });
  });
  api.put('/money/bills/:id', async (c) => {
    const me = c.get('member');
    const b = await body(c, billFields);
    const old = findBill(me, idParam(c));
    checkCategory(me, b.categoryId);
    db.prepare('UPDATE bills SET title = ?, cents = ?, due = ?, day = ?, category_id = ?, repeat = ? WHERE id = ?')
      .run(b.title, b.cents, b.due, b.due === old.due ? old.day : dayOfMonth(b.due), b.categoryId, b.repeat, old.id);
    return c.json({ ok: true });
  });
  api.delete('/money/bills/:id', (c) => {
    const me = c.get('member');
    return c.json({ undo: undo.offer(me, undo.remove('bills', findBill(me, idParam(c)).id), true) });
  });
  /** Books the bill as an expense from the shared budget, and moves a repeating one to its next date. */
  api.post('/money/bills/:id/pay', async (c) => {
    const me = c.get('member');
    const input = await body(c, z.object({ due: day, date: day }));
    const bill = findBill(me, idParam(c));
    // A second tap, or a second person, must not pay the following one too.
    if (bill.due !== input.due) throw fail(409, 'Someone has already paid this one.');
    const back = db.transaction(() => {
      const expense = db.prepare("INSERT INTO expenses (household_id, kind, title, cents, date, paid_by, category_id) VALUES (?, 'budget', ?, ?, ?, ?, ?)").run(me.household_id, bill.title, bill.cents, input.date, me.id, bill.category_id).lastInsertRowid;
      let unpay = () => {};
      if (bill.repeat) {
        const next = nextDue(bill.due, bill.day, bill.repeat);
        db.prepare('UPDATE bills SET due = ? WHERE id = ?').run(next, bill.id);
        // Once it has moved on again, or is gone, going back would lose track of a payment.
        unpay = () => { if (!db.prepare('UPDATE bills SET due = ?, day = ? WHERE id = ? AND due = ?').run(bill.due, bill.day, bill.id, next).changes) throw fail(409, 'The bill has changed since, so this can’t be undone.'); };
      } else unpay = undo.remove('bills', bill.id);
      return () => { unpay(); db.prepare('DELETE FROM expenses WHERE id = ?').run(expense); };
    })();
    return c.json({ undo: undo.offer(me, back, true) });
  });

  // --- expenses ------------------------------------------------------------

  const findExpense = (me: MemberRow, id: number) => {
    const row = db.prepare(`${SELECT_EXPENSES} AND e.id = ?`).get(me.household_id, id) as ExpenseRow | undefined;
    if (!row) throw fail(404, 'That expense is no longer here.');
    return row;
  };
  function saveExpense(me: MemberRow, old: ExpenseRow | null, e: z.infer<typeof expenseFields>) {
    checkCategory(me, e.categoryId);
    // People who have left can stay on an old expense, but not be added to one.
    const before = old ? [old.paid_by, ...(JSON.parse(old.people) as number[])] : [];
    const people = e.kind === 'split' ? [...new Set(e.people)] : [];
    for (const id of [e.paidBy, ...people]) if (!before.includes(id)) findAdult(me, id);
    if (e.kind === 'split' && !people.some((id) => id !== e.paidBy)) throw fail(400, 'Choose who else shares this.');
    db.transaction(() => {
      const values = [e.kind, e.title, e.cents, e.date, e.paidBy, e.kind === 'budget' ? e.categoryId : null] as const;
      let id = old?.id;
      if (id !== undefined) {
        db.prepare('UPDATE expenses SET kind = ?, title = ?, cents = ?, date = ?, paid_by = ?, category_id = ? WHERE id = ?').run(...values, id);
        db.prepare('DELETE FROM expense_shares WHERE expense_id = ?').run(id);
      } else {
        ({ id } = db.prepare('INSERT INTO expenses (kind, title, cents, date, paid_by, category_id, household_id) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id').get(...values, me.household_id) as { id: number });
      }
      const shares = splitEvenly(e.cents, people.length);
      people.forEach((person, i) => db.prepare('INSERT INTO expense_shares (expense_id, member_id, cents) VALUES (?, ?, ?)').run(id, person, shares[i]));
    })();
  }
  api.post('/money/expenses', async (c) => {
    saveExpense(c.get('member'), null, await body(c, expenseFields));
    return c.json({ ok: true });
  });
  api.put('/money/expenses/:id', async (c) => {
    const me = c.get('member');
    const input = await body(c, expenseFields);
    saveExpense(me, findExpense(me, idParam(c)), input);
    return c.json({ ok: true });
  });
  api.delete('/money/expenses/:id', (c) => {
    const me = c.get('member');
    return c.json({ undo: undo.offer(me, undo.remove('expenses', findExpense(me, idParam(c)).id, [['expense_shares', 'expense_id']]), true) });
  });

  // --- settling up ---------------------------------------------------------

  api.post('/money/settlements', async (c) => {
    const me = c.get('member');
    const input = await body(c, z.object({ from: z.int(), to: z.int(), cents, date: day }));
    // Only what is owed right now can be settled, so that a second tap does not turn the debt around.
    const owed = transfersFor(balancesOf(db, me.household_id)).some((t) => t.from === input.from && t.to === input.to && t.cents === input.cents);
    if (!owed) throw fail(409, 'The amounts have changed. Have another look.');
    const { lastInsertRowid: id } = db.prepare('INSERT INTO settlements (household_id, from_id, to_id, cents, date) VALUES (?, ?, ?, ?, ?)').run(me.household_id, input.from, input.to, input.cents, input.date);
    return c.json({ undo: undo.offer(me, () => { db.prepare('DELETE FROM settlements WHERE id = ?').run(id); }, true) });
  });
  api.delete('/money/settlements/:id', (c) => {
    db.prepare('DELETE FROM settlements WHERE id = ? AND household_id = ?').run(idParam(c), c.get('member').household_id);
    return c.json({ ok: true });
  });
}
