import { addDays, daysBetween } from '../../shared/calendar.ts';
import type { Repeat } from '../../shared/types.ts';

const formatter = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
  return (date: string) => f.format(new Date(`${date}T00:00:00Z`)).replace(',', '');
};
export const dayName = formatter({ weekday: 'short' });
export const longDay = formatter({ weekday: 'long', day: 'numeric', month: 'long' });
export const shortDay = formatter({ weekday: 'short', day: 'numeric', month: 'short' });
export const dayAndMonth = formatter({ day: 'numeric', month: 'long' });
export const monthName = formatter({ month: 'long', year: 'numeric' });

export function relativeDay(date: string, today: string) {
  if (date === today) return 'Today';
  if (date === addDays(today, 1)) return 'Tomorrow';
  const gap = daysBetween(today, date);
  return gap > 1 && gap < 7 ? dayName(date) : shortDay(date);
}
export const inSentence = (date: string, today: string) => relativeDay(date, today).replace(/^T(oday|omorrow)$/, 't$1');
export const timeRange = (start: string | null, end: string | null) => (start ? (end ? `${start} to ${end}` : start) : '');
export const duration = (minutes: number) => [minutes >= 60 && `${Math.floor(minutes / 60)} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ');

export const REPEATS: [Repeat | null, string][] = [[null, 'Never'], ['daily', 'Every day'], ['weekly', 'Every week'], ['biweekly', 'Every 2 weeks'], ['monthly', 'Every month']];
export const repeatLabel = (repeat: Repeat | null) => (repeat ? REPEATS.find(([r]) => r === repeat)![1].toLowerCase() : '');
