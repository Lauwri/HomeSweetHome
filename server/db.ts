import Database from 'better-sqlite3';

export type DB = Database.Database;

/** Each entry runs once, in order. Never edit one that has shipped: add another. */
const MIGRATIONS = [`
  CREATE TABLE users (
    id INTEGER PRIMARY KEY, email TEXT UNIQUE, name TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
  );
  CREATE TABLE login_tokens (
    hash TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, invite TEXT, expires_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
  );
  CREATE TABLE households (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE members (
    id INTEGER PRIMARY KEY, household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('adult', 'child')), color TEXT NOT NULL
  );
  CREATE TABLE invites (
    hash TEXT PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
  );
  CREATE TABLE items (
    id INTEGER PRIMARY KEY, household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('chore', 'event')), title TEXT NOT NULL,
    everyone INTEGER NOT NULL DEFAULT 0,
    date TEXT, start TEXT, "end" TEXT, minutes INTEGER, repeat TEXT, adults_only INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES members(id) ON DELETE SET NULL, created_at INTEGER NOT NULL, done_at INTEGER
  );
  CREATE INDEX items_household ON items(household_id, date);
  CREATE TABLE item_people (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('yes', 'asked', 'no')),
    asked_by INTEGER REFERENCES members(id) ON DELETE SET NULL, PRIMARY KEY (item_id, member_id)
  );
  CREATE TABLE ticks (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, date TEXT NOT NULL,
    done_by INTEGER REFERENCES members(id) ON DELETE SET NULL, PRIMARY KEY (item_id, date)
  );
  CREATE TABLE lists (
    id INTEGER PRIMARY KEY, household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    name TEXT NOT NULL, icon TEXT NOT NULL, color TEXT NOT NULL,
    share TEXT NOT NULL CHECK (share IN ('all', 'me', 'member')),
    share_with INTEGER REFERENCES members(id) ON DELETE SET NULL,
    owner_id INTEGER REFERENCES members(id) ON DELETE SET NULL
  );
  CREATE TABLE notes (
    id INTEGER PRIMARY KEY, list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', date TEXT, start TEXT, "end" TEXT,
    flagged INTEGER NOT NULL DEFAULT 0, urgent INTEGER NOT NULL DEFAULT 0, done_at INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX notes_list ON notes(list_id);
`, `
  ALTER TABLE members ADD COLUMN removed_at INTEGER;
  CREATE TABLE meals (
    id INTEGER PRIMARY KEY, household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    date TEXT NOT NULL, title TEXT NOT NULL, cook_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
    ingredients TEXT NOT NULL DEFAULT '[]', shopped INTEGER NOT NULL DEFAULT 0, UNIQUE (household_id, date)
  );
  CREATE TABLE shopping (
    id INTEGER PRIMARY KEY, household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    title TEXT NOT NULL, qty TEXT NOT NULL DEFAULT '', aisle TEXT NOT NULL, done_at INTEGER
  );
  CREATE INDEX shopping_household ON shopping(household_id);
  CREATE TABLE aisle_memory (
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE, title TEXT NOT NULL, aisle TEXT NOT NULL,
    PRIMARY KEY (household_id, title)
  );
  CREATE TABLE categories (
    id INTEGER PRIMARY KEY, household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    name TEXT NOT NULL, cents INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO categories (household_id, name) SELECT h.id, c.value FROM households h, json_each('["Groceries","Home","Transport","Fun and other"]') c;
  CREATE TABLE bills (
    id INTEGER PRIMARY KEY, household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    title TEXT NOT NULL, cents INTEGER NOT NULL, due TEXT NOT NULL, day INTEGER NOT NULL,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL, repeat INTEGER
  );
  CREATE TABLE expenses (
    id INTEGER PRIMARY KEY, household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('budget', 'split')), title TEXT NOT NULL, cents INTEGER NOT NULL, date TEXT NOT NULL,
    paid_by INTEGER NOT NULL REFERENCES members(id), category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL
  );
  CREATE INDEX expenses_household ON expenses(household_id, kind, date);
  CREATE TABLE expense_shares (
    expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id), cents INTEGER NOT NULL, PRIMARY KEY (expense_id, member_id)
  );
  CREATE TABLE settlements (
    id INTEGER PRIMARY KEY, household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    from_id INTEGER NOT NULL REFERENCES members(id), to_id INTEGER NOT NULL REFERENCES members(id), cents INTEGER NOT NULL, date TEXT NOT NULL
  );
`, `
  -- How long a chore takes now follows from its start and end.
  UPDATE items SET "end" = strftime('%H:%M', start, '+' || minutes || ' minutes') WHERE start IS NOT NULL AND "end" IS NULL AND minutes BETWEEN 1 AND 1439;
`];

export function openDb(path: string): DB {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  const version = db.pragma('user_version', { simple: true }) as number;
  MIGRATIONS.slice(version).forEach((sql, i) => {
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${version + i + 1}`);
    })();
  });
  return db;
}
