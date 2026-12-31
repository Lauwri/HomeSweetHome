import { randomBytes } from 'node:crypto';
import type { DB } from './db.ts';
import { adultsOnly, fail, type MemberRow } from './http.ts';

type Row = Record<string, unknown>;
interface Offer { memberId: number; forAdults: boolean; until: number; run: () => void }

const TTL = 10 * 60_000;
const tooLate = () => fail(409, 'It is too late to undo that.');

/** Remembers for a few minutes how to take back what was just removed or paid. Only the person who did it can. */
export class Undo {
  private offers = new Map<string, Offer>();
  constructor(private db: DB) {}

  offer(me: MemberRow, run: () => void, forAdults = false): string {
    const now = Date.now();
    for (const [token, o] of this.offers) if (o.until < now) this.offers.delete(token);
    const token = randomBytes(12).toString('base64url');
    this.offers.set(token, { memberId: me.id, forAdults, until: now + TTL, run });
    return token;
  }

  use(me: MemberRow, token: string) {
    const offer = this.offers.get(token);
    if (!offer || offer.memberId !== me.id || offer.until < Date.now()) throw tooLate();
    if (offer.forAdults) adultsOnly(me);
    this.offers.delete(token);
    try {
      this.db.transaction(offer.run)();
    } catch (err) {
      // What it belonged to has gone too, such as the list a note was on.
      if (String((err as { code?: string }).code).startsWith('SQLITE_CONSTRAINT')) throw tooLate();
      throw err;
    }
  }

  /** Deletes a row, and returns how to put it back together with the rows that go with it: `[table, column that points to it]`. */
  remove(table: string, id: number, parts: [table: string, column: string][] = []): () => void {
    const row = this.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row;
    const children = parts.map(([t, column]) => ({ t, column, rows: this.db.prepare(`SELECT * FROM ${t} WHERE ${column} = ? ORDER BY rowid`).all(id) as Row[] }));
    this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    return () => {
      // SQLite may have given the number to something newer.
      const taken = this.db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id);
      const newId = this.insert(table, taken ? { ...row, id: null } : row);
      for (const { t, column, rows } of children) for (const r of rows) this.insert(t, { ...r, ...('id' in r && { id: null }), [column]: newId });
    };
  }

  private insert(table: string, row: Row) {
    const columns = Object.keys(row);
    return this.db.prepare(`INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map((c) => `@${c}`).join(', ')})`).run(row).lastInsertRowid;
  }
}
