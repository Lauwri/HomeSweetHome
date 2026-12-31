import { useState, type CSSProperties, type ReactNode } from 'react';
import { endOf, layOut, toMinutes, type Entry } from '../../../shared/calendar.ts';
import { timeRange } from '../format.ts';
import { useNow } from '../hooks.ts';
import { entryLook, itemMeta } from '../model.ts';
import { useStore } from '../store.tsx';
import { Avatars, Tick } from '../ui.tsx';
import { useEntryActions } from './Rows.tsx';

export interface Column { key: string; name: string; entries: Entry[] }

/** The first hour the timeline shows, so that now is near its top. */
export const firstHour = (minutes: number) => Math.max(0, Math.floor(minutes / 60) - 1);

/** Today by the hour, one column for each entry in `columns`, with a marker at the current time. `header` goes right above the columns. */
export function HourGrid({ columns, header, hourHeight, onPick }: { columns: Column[]; header?: ReactNode; hourHeight: number; onPick: (time: string, column: Column) => void }) {
  const { state } = useStore();
  const { open, toggle } = useEntryActions();
  const now = useNow();
  const [early, setEarly] = useState(false);
  const from = early ? 0 : firstHour(now.minutes);
  const over = new Set(columns.flatMap((c) => c.entries).filter((e) => endOf(e) <= from * 60).map((e) => e.key)).size;
  const nowTop = ((now.minutes - from * 60) / 60) * hourHeight;
  const template = `var(--rail) repeat(${columns.length}, minmax(0, 1fr))`;

  return (
    <div className="stack">
      {from > 0 && <button type="button" className="btn soft" style={{ alignSelf: 'flex-start' }} onClick={() => setEarly(true)}>Show earlier hours{over > 0 && `, ${over} ${over === 1 ? 'thing' : 'things'}`}</button>}
      {header}
      <div className="hours">
        <span className="rail" /><span className="elapsed" style={{ height: nowTop }} />
        {Array.from({ length: 24 - from }, (_, i) => {
          const time = `${String(from + i).padStart(2, '0')}:00`;
          const hidden = Math.abs(i * hourHeight + 14 - nowTop) < 20;
          return (
            <div className="hour" key={time} style={{ height: hourHeight, gridTemplateColumns: template }}>
              <span style={{ opacity: hidden ? 0 : 1 }}>{time}</span>
              {columns.map((c) => <button type="button" key={c.key} aria-label={`Add something at ${time}${columns.length > 1 ? `, ${c.name}` : ''}`} onClick={() => onPick(time, c)} />)}
            </div>
          );
        })}
        <div className="now-line" role="img" aria-label={`Now ${now.label}`} style={{ top: nowTop }}><i /><b /><time>{now.label}</time></div>
        {columns.map((c, col) => layOut(c.entries, from, hourHeight, Math.min(44, hourHeight)).map((b) => {
          const look = entryLook(b.entry, state);
          const own = b.entry.type === 'item' ? b.entry.item : b.entry.note; // Something from last night starts at 00:00 here.
          const share = `(100% - var(--rail) - 4px) / ${columns.length}`;
          const style = {
            top: b.top + 1, height: b.height - 2, width: `calc(${share} / ${b.cols} - 5px)`,
            left: `calc(var(--rail) + 4px + ${share} * ${col + b.col / b.cols})`, background: look.className ? undefined : look.color ?? undefined, '--list': look.color,
          } as CSSProperties;
          return (
            <div key={c.key + b.entry.key} className={`block ${look.className}`} style={style}>
              <button type="button" onClick={() => open(b.entry)}>
                <strong className={`ellipsis${b.entry.done ? ' done' : ''}`}>{b.entry.title}</strong>
                <span className={b.height < 80 ? 'ellipsis' : undefined}>{timeRange(own.start, own.end)}, {look.label}</span>
              </button>
              {!(b.entry.type === 'item' && b.entry.item.kind === 'event') && <Tick done={b.entry.done} label={b.entry.title} onClick={() => toggle(b.entry)} />}
            </div>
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
  const passed = entries.filter((e) => !e.start || toMinutes(e.start) <= now.minutes).length;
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
