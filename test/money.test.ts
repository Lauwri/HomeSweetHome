import { describe, expect, it } from 'vitest';
import { guessAisle } from '../shared/aisles.ts';
import { euros, nextDue, parseEuros, splitEvenly, transfersFor } from '../shared/money.ts';

describe('amounts', () => {
  it('reads commas and points', () => {
    expect(['12', '12.5', '12,50', '€1 200,00', '1,200.00', '0,05'].map(parseEuros)).toEqual([1200, 1250, 1250, 120000, 120000, 5]);
    expect(['', '0', '-5', 'abc', '1,200', '1.234'].map(parseEuros)).toEqual([null, null, null, null, null, null]);
  });
  it('writes euros', () => expect([euros(8420), euros(240000), euros(-5), euros(123456789)]).toEqual(['€84.20', '€2,400.00', '€0.05', '€1,234,567.89']));
});

describe('splitting', () => {
  it('never loses a cent', () => expect(splitEvenly(1000, 3)).toEqual([334, 333, 333]));
  it('settles several people with few payments', () => {
    const transfers = transfersFor(new Map([[1, 5000], [2, -3000], [3, -2000], [4, 0]]));
    expect(transfers).toEqual([{ from: 2, to: 1, cents: 3000 }, { from: 3, to: 1, cents: 2000 }]);
  });
});

it('finds the next due date', () => {
  expect(nextDue('2027-01-31', 31, 1)).toBe('2027-02-28');
  expect(nextDue('2027-02-28', 31, 1)).toBe('2027-03-31');
  expect(nextDue('2028-02-29', 29, 12)).toBe('2029-02-28');
  expect(nextDue('2026-11-15', 15, 3)).toBe('2027-02-15');
});

it('guesses the aisle', () => {
  expect(['Potatoes', 'Cherry tomatoes', 'Orange juice', 'Frozen peas', 'Ice cream', 'Eggs', 'Thing'].map(guessAisle))
    .toEqual(['Fruit and vegetables', 'Fruit and vegetables', 'Drinks', 'Frozen', 'Frozen', 'Dairy', 'Other']);
});
