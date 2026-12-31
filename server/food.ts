import { z } from 'zod';
import { AISLES, guessAisle, type Aisle } from '../shared/aisles.ts';
import { addDays, localDate } from '../shared/calendar.ts';
import type { Meal, ShoppingItem, State } from '../shared/types.ts';
import type { DB } from './db.ts';
import { adultsOnly, body, day, fail, idParam, title, type Section } from './http.ts';

interface MealRow { id: number; household_id: number; date: string; title: string; cook_id: number | null; ingredients: string; shopped: number }
interface ShoppingRow { id: number; title: string; qty: string; aisle: Aisle; done_at: number | null }

const qty = z.string().trim().max(60);
const ingredient = z.object({ title, qty });

export function foodState(db: DB, householdId: number): Pick<State, 'meals' | 'shopping'> {
  const meals = db.prepare('SELECT * FROM meals WHERE household_id = ? AND date >= ? ORDER BY date').all(householdId, addDays(localDate(), -120)) as MealRow[];
  const shopping = db.prepare('SELECT * FROM shopping WHERE household_id = ? ORDER BY id').all(householdId) as ShoppingRow[];
  return {
    meals: meals.map((m): Meal => ({ id: m.id, date: m.date, title: m.title, cookId: m.cook_id, ingredients: JSON.parse(m.ingredients), shopped: !!m.shopped })),
    shopping: shopping.map((s): ShoppingItem => ({ id: s.id, title: s.title, qty: s.qty, aisle: s.aisle, done: s.done_at !== null })),
  };
}

export function foodRoutes({ api, db, undo, findMember }: Section) {
  /** Puts something on the list. If it is already there, only the amount grows. */
  function addToList(householdId: number, item: z.infer<typeof ingredient>) {
    const key = item.title.toLowerCase();
    // SQLite's lower() only knows English letters, so names are compared here.
    const same = (db.prepare('SELECT * FROM shopping WHERE household_id = ? AND done_at IS NULL').all(householdId) as ShoppingRow[]).find((s) => s.title.toLowerCase() === key);
    if (same) {
      db.prepare('UPDATE shopping SET qty = ? WHERE id = ?').run([same.qty, item.qty].filter(Boolean).join(' + '), same.id);
      return;
    }
    const known = db.prepare('SELECT aisle FROM aisle_memory WHERE household_id = ? AND title = ?').get(householdId, key) as { aisle: Aisle } | undefined;
    db.prepare('INSERT INTO shopping (household_id, title, qty, aisle) VALUES (?, ?, ?, ?)').run(householdId, item.title, item.qty, known?.aisle ?? guessAisle(item.title));
  }

  api.put('/meals/:date', async (c) => {
    const me = c.get('member');
    adultsOnly(me);
    const date = day.safeParse(c.req.param('date'));
    if (!date.success) throw fail(404, 'Not found.');
    const input = await body(c, z.object({ title, cookId: z.int().nullable(), ingredients: z.array(ingredient).max(100) }));
    if (input.cookId !== null) findMember(me, input.cookId);
    const ingredients = JSON.stringify(input.ingredients);
    // After a change to the ingredients they can be added to the shopping list again.
    db.prepare(`INSERT INTO meals (household_id, date, title, cook_id, ingredients) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (household_id, date) DO UPDATE SET title = excluded.title, cook_id = excluded.cook_id,
        shopped = shopped AND ingredients = excluded.ingredients, ingredients = excluded.ingredients`).run(me.household_id, date.data, input.title, input.cookId, ingredients);
    return c.json({ ok: true });
  });

  api.delete('/meals/:date', (c) => {
    const me = c.get('member');
    adultsOnly(me);
    const meal = db.prepare('SELECT id FROM meals WHERE household_id = ? AND date = ?').get(me.household_id, c.req.param('date')) as { id: number } | undefined;
    if (!meal) return c.json({ ok: true });
    return c.json({ undo: undo.offer(me, undo.remove('meals', meal.id)) });
  });

  api.post('/meals/:date/shop', (c) => {
    const me = c.get('member');
    adultsOnly(me);
    db.transaction(() => {
      const meal = db.prepare('UPDATE meals SET shopped = 1 WHERE household_id = ? AND date = ? AND shopped = 0 RETURNING *').get(me.household_id, c.req.param('date')) as MealRow | undefined;
      if (!meal) throw fail(409, 'These are already on the shopping list.');
      for (const item of JSON.parse(meal.ingredients)) addToList(me.household_id, item);
    })();
    return c.json({ ok: true });
  });

  api.post('/shopping', async (c) => {
    addToList(c.get('member').household_id, await body(c, z.object({ title, qty: qty.default('') })));
    return c.json({ ok: true });
  });

  api.patch('/shopping/:id', async (c) => {
    const { household_id } = c.get('member');
    const input = await body(c, z.object({ title, qty, aisle: z.enum(AISLES), done: z.boolean() }).partial());
    const row = db.prepare('SELECT * FROM shopping WHERE id = ? AND household_id = ?').get(idParam(c), household_id) as ShoppingRow | undefined;
    if (!row) throw fail(404, 'That is no longer on the list.');
    const next = { ...row, ...input };
    db.prepare('UPDATE shopping SET title = ?, qty = ?, aisle = ?, done_at = ? WHERE id = ?')
      .run(next.title, next.qty, next.aisle, input.done === undefined ? row.done_at : input.done ? Date.now() : null, row.id);
    if (input.aisle) db.prepare('INSERT INTO aisle_memory (household_id, title, aisle) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET aisle = excluded.aisle').run(household_id, next.title.toLowerCase(), input.aisle);
    return c.json({ ok: true });
  });

  api.delete('/shopping/done', (c) => {
    const me = c.get('member');
    const back = db.transaction(() => (db.prepare('SELECT id FROM shopping WHERE household_id = ? AND done_at IS NOT NULL').all(me.household_id) as { id: number }[]).map(({ id }) => undo.remove('shopping', id)))();
    return c.json({ undo: undo.offer(me, () => back.forEach((put) => put())) });
  });
  api.delete('/shopping/:id', (c) => {
    const me = c.get('member');
    const row = db.prepare('SELECT id FROM shopping WHERE id = ? AND household_id = ?').get(idParam(c), me.household_id) as { id: number } | undefined;
    if (!row) return c.json({ ok: true });
    return c.json({ undo: undo.offer(me, undo.remove('shopping', row.id)) });
  });
}
