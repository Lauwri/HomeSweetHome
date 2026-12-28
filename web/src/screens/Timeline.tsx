import { useState, type CSSProperties } from 'react';
import { layOut, toMinutes, type Entry } from '../../../shared/calendar.ts';
import { timeRange } from '../format.ts';
import { useNow } from '../hooks.ts';
import { entryLook, itemMeta } from '../model.ts';
import { useStore } from '../store.tsx';
import { Avatars, Tick } from '../ui.tsx';
import { useEntryActions } from './Rows.tsx';

export interface Column { key: string; name: string; entries: Entry[] }
interface Props {
  date: string;
  columns: Column[];
  hourHeight: number;
  /** Shows a plus in every free slot, while a backlog item is being placed. */
  placing?: boolean;
  onPick: (time: string, column: Column) => void;
}

/** Hours down the left, with a marker at the current time, and one column for each entry in `columns`. */
export function HourGrid({ date, columns, hourHeight, placing, onPick }: Props) {
  const { state } = useStore();
  const { open } = useEntryActions();
  const now = useNow();
  const [early, setEarly] = useState(false);
  const isToday = date === now.today;
  const starts = columns.flatMap((c) => c.entries).flatMap((e) => (e.start ? [Math.floor(toMinutes(e.start) / 60)] : []));
  const from = early ? 0 : Math.max(0, Math.min(8, ...starts, ...(isToday ? [Math.floor(now.minutes / 60) - 1] : [])));
  const nowTop = ((now.minutes - from * 60) / 60) * hourHeight;
  const total = (24 - from) * hourHeight;
  const template = `var(--rail) repeat(${columns.length}, minmax(0, 1fr))`;

  return (
    <div className="stack">
      {from > 0 && <button type="button" className="btn soft" style={{ alignSelf: 'flex-start' }} onClick={() => setEarly(true)}>Show earlier hours</button>}
      <div className="hours">
        <span className="rail" /><span className="elapsed" style={{ height: isToday ? nowTop : date < now.today ? total : 0 }} />
        {Array.from({ length: 24 - from }, (_, i) => {
          const time = `${String(from + i).padStart(2, '0')}:00`;
          const hidden = isToday && Math.abs(i * hourHeight + 14 - nowTop) < 20;
          return (
            <div className="hour" key={time} style={{ height: hourHeight, gridTemplateColumns: template }}>
              <span style={{ opacity: hidden ? 0 : 1 }}>{time}</span>
              {columns.map((c) => <button type="button" key={c.key} className={placing ? 'place' : ''} aria-label={`${placing ? 'Put it' : 'Add something'} at ${time}${columns.length > 1 ? `, ${c.name}` : ''}`} onClick={() => onPick(time, c)}>{placing && '+'}</button>)}
            </div>
          );
        })}
        {isToday && <div className="now-line" role="img" aria-label={`Now ${now.label}`} style={{ top: nowTop }}><i /><b /><time>{now.label}</time></div>}
        {columns.map((c, col) => layOut(c.entries, from, hourHeight, Math.min(44, hourHeight)).map((b) => {
          const look = entryLook(b.entry, state);
          const share = `(100% - var(--rail) - 4px) / ${columns.length}`;
          const style = {
            top: b.top + 1, height: b.height - 2, width: `calc(${share} / ${b.cols} - 5px)`,
            left: `calc(var(--rail) + 4px + ${share} * ${col + b.col / b.cols})`, background: look.className ? undefined : look.color ?? undefined, '--list': look.color,
          } as CSSProperties;
          return (
            <button type="button" key={c.key + b.entry.key} className={`block ${look.className}`} style={style} onClick={() => open(b.entry)}>
              <strong className={`ellipsis${b.entry.done ? ' done' : ''}`}>{b.entry.title}</strong>
              <span className="ellipsis">{timeRange(b.entry.start, b.entry.end)}{look.className || columns.length > 1 ? `, ${look.label}` : ''}</span>
            </button>
          );
        }))}
      </div>
    </div>
  );
}

/** The day list under Week and Month: the same day as a short timeline. */
export function DayLine({ date, entries }: { date: string; entries: Entry[] }) {
  const { state } = useStore();
  const { open, toggle } = useEntryActions();
  const now = useNow();
  const passed = entries.filter((e) => e.start && toMinutes(e.start) <= now.minutes).length;
  const marker = <li key="now" className="now-row" aria-label={`Now ${now.label}`}><time>{now.label}</time><span className="dot" style={{ background: 'var(--now)' }} /><i /></li>;
  const rows = entries.map((e) => {
    const look = entryLook(e, state, '6px');
    const sub = [e.end && `until ${e.end}`, e.type === 'item' && itemMeta({ ...e.item, start: null }, state.me), look.label].filter(Boolean).join(', ');
    return (
      <li className="line" key={e.key}>
        <time>{e.start ?? 'Any time'}</time>
        <span className={`dot ${look.className}`} style={{ background: look.color ?? undefined }} />
        <button type="button" className="text" onClick={() => open(e)}><span className={e.done ? 'done' : ''}>{e.title}</span><span className="small">{sub}</span></button>
        {!(e.type === 'item' && e.item.kind === 'event') && <Tick done={e.done} label={e.title} onClick={() => toggle(e)} />}
        {e.type === 'item' && <Avatars item={e.item} members={state.members} />}
      </li>
    );
  });
  if (date === now.today) rows.splice(passed, 0, marker);
  return <ul className="card" style={{ padding: '4px 14px 4px 4px' }}>{rows}</ul>;
}
