import { useEffect, useState, useSyncExternalStore } from 'react';
import { localDate } from '../../shared/calendar.ts';

const read = () => {
  const d = new Date();
  return { today: localDate(d), minutes: d.getHours() * 60 + d.getMinutes(), label: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };
};

/** The device clock, kept up to date so that the marker moves and the day changes at midnight. */
export function useNow() {
  const [now, setNow] = useState(read);
  useEffect(() => {
    const update = () => setNow((old) => { const next = read(); return next.label === old.label && next.today === old.today ? old : next; });
    const timer = setInterval(update, 10_000);
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  return now;
}

const wide = matchMedia('(min-width: 900px)');
export const useWide = () => useSyncExternalStore((l) => { wide.addEventListener('change', l); return () => wide.removeEventListener('change', l); }, () => wide.matches);
