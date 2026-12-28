import { addMonths, dayOfMonth } from './calendar.ts';

/** Reads what people type, such as 12, 12.5, 12,50 or 1 200,00. Null when it is not an amount above zero. */
export function parseEuros(text: string): number | null {
  const clean = text.replace(/[€\s]/g, '');
  const match = clean.match(/^(\d+|\d{1,3}(?:,\d{3})+(?=\.))(?:[.,](\d{1,2}))?$/);
  if (!match) return null;
  const cents = Number(match[1]!.replaceAll(',', '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents > 0 && Number.isSafeInteger(cents) ? cents : null;
}
export const euros = (cents: number) => `€${(Math.abs(cents) / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ',')}`;

/** Splits to the cent: the first few people pay one cent more when it does not divide evenly. */
export function splitEvenly(cents: number, people: number): number[] {
  const base = Math.floor(cents / people);
  return Array.from({ length: people }, (_, i) => base + (i < cents % people ? 1 : 0));
}

export interface Transfer { from: number; to: number; cents: number }

/** The payments that bring everyone to zero. A positive balance means the person is owed money. */
export function transfersFor(balances: ReadonlyMap<number, number>): Transfer[] {
  const sorted = [...balances].filter(([, c]) => c !== 0).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const out: Transfer[] = [];
  let i = 0, j = sorted.length - 1;
  while (i < j) {
    const [debtor, creditor] = [sorted[i]!, sorted[j]!];
    const cents = Math.min(-debtor[1], creditor[1]);
    out.push({ from: debtor[0], to: creditor[0], cents });
    debtor[1] += cents;
    creditor[1] -= cents;
    if (debtor[1] === 0) i++;
    if (creditor[1] === 0) j--;
  }
  return out;
}

/** `day` is the day the bill was first due, so that one due on the 31st goes back to it after a short month. */
export function nextDue(due: string, day: number, months: number) {
  const first = addMonths(due, months);
  const last = new Date(Date.parse(`${addMonths(first, 1)}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return `${first.slice(0, 8)}${String(Math.min(day, dayOfMonth(last))).padStart(2, '0')}`;
}
