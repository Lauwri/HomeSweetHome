import type { Context, Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { DB } from './db.ts';
import type { Undo } from './undo.ts';

export interface MemberRow { id: number; household_id: number; user_id: number | null; name: string; role: 'adult' | 'child'; color: string }
export interface UserRow { id: number; email: string | null; name: string }
export type Env = { Variables: { user: UserRow; member: MemberRow } };
export interface Section { api: Hono<Env>; db: DB; undo: Undo; findMember: (me: MemberRow, id: number) => MemberRow }

export const fail = (status: 400 | 401 | 403 | 404 | 409 | 429, message: string) => new HTTPException(status, { message });

export async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) throw fail(400, 'Something in that form is missing or not valid.');
  return parsed.data;
}
export function idParam(c: Context) {
  const id = Number(c.req.param('id'));
  if (!Number.isSafeInteger(id)) throw fail(404, 'Not found.');
  return id;
}
export const adultsOnly = (me: MemberRow) => { if (me.role !== 'adult') throw fail(403, 'Only adults can do that.'); };

export const name = z.string().trim().min(1).max(60);
export const title = z.string().trim().min(1).max(200);
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => {
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(d);
}, 'Not a real date');
