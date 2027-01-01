import { createContext, useContext, useEffect, useId, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { addDays, addMinutes, lengthOf } from '../../shared/calendar.ts';
import type { Item, Member } from '../../shared/types.ts';
import { duration, relativeDay, timeRange } from './format.ts';
import { useWide } from './hooks.ts';
import { EVERYONE, involved } from './model.ts';
import { openLayer } from './router.ts';
import { useStore } from './store.tsx';

const PATHS = {
  today: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  plan: 'M7 5h10a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM4 10h16M9 3v4M15 3v4',
  notes: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 12h6M9 16h6',
  food: 'M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 1-3 4-3 7 0 2 1 3 3 3zM17 3v18',
  money: 'M6 6h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3zM3 10h18M15 15h2',
  plus: 'M12 5v14M5 12h14', check: 'M5 12.5l4.5 4.5L19 7.5', close: 'M6 6l12 12M18 6L6 18', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7',
  people: 'M12.500 8a3.500 3.500 0 1 1-7 0 3.500 3.500 0 0 1 7 0M3 20c0-4 2.500-6 6-6s6 2 6 6M16 5a3.500 3.500 0 0 1 0 6.500M18 14.500c2 .8 3 2.700 3 5.500',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  flag: 'M6 21V4M6 4h12l-2.500 4L18 12H6', clock: 'M12 8v5l3 2M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', tray: 'M4 13l3-8h10l3 8v6H4zM4 13h5l1 2h4l1-2h5', urgent: 'M12 4v10M12 19.500h.01',
  list: 'M9 6h11M9 12h11M9 18h11M4.500 6h.01M4.500 12h.01M4.500 18h.01',
  star: 'M12 3.500l2.600 5.300 5.900.9-4.200 4.100 1 5.800-5.300-2.700-5.300 2.700 1-5.800L3.500 9.700l5.900-.9z',
  bag: 'M5 8h14v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1zM9 8V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3M5 13h14',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900c.6.5 1 1.200 1 2.100h5c0-.9.4-1.600 1-2.100A6 6 0 0 0 12 3z',
  home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z',
  heart: 'M12 20S4 15 4 9.500a4.200 4.200 0 0 1 8-2 4.200 4.200 0 0 1 8 2C20 15 12 20 12 20z',
  tent: 'M12 4L3 20h18zM12 12l-4 8M12 12l4 8',
};
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22, weight = 2, fill = 'none' }: { name: string; size?: number; weight?: number; fill?: string }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name as IconName] ?? PATHS.list} />
    </svg>
  );
}

const classes = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

/** Every button with words on it. Without a `kind` it is the main one. */
export function Button({ kind, big, className, ...rest }: ComponentProps<'button'> & { kind?: 'soft' | 'plain' | 'danger' | 'link'; big?: boolean }) {
  return <button type="button" className={classes(kind !== 'link' && 'btn', kind, big && 'big', className)} {...rest} />;
}
export function IconButton({ icon, label, bare, fill, ...rest }: Omit<ComponentProps<'button'>, 'className' | 'children'> & { icon: IconName; label: string; bare?: boolean; fill?: string }) {
  return <button type="button" className={classes('icon-btn', bare && 'bare')} aria-label={label} {...rest}><Icon name={icon} fill={fill} /></button>;
}

/** `headline` is for what the whole form is about. */
export function Input({ headline, className, ...rest }: ComponentProps<'input'> & { headline?: boolean }) {
  return <input className={classes('input', headline && 'headline', className)} {...rest} />;
}
/** A label above its input. */
export function Field({ label, error, children }: { label: string; error?: string | false; children: ReactNode }) {
  return <label className="field">{label}{children}{error && <span className="error small" role="alert">{error}</span>}</label>;
}
/** A heading above a group of chips. */
export function Choices({ legend, aside, hint, children }: { legend: string; aside?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <fieldset>
      <legend>{legend}{aside && <span className="small"> {aside}</span>}</legend>
      <div className="chips">{children}</div>
      {hint && <p className="small hint">{hint}</p>}
    </fieldset>
  );
}

/** `dot` is the colour of the person it stands for. */
export function Chip({ on, onClick, children, dot }: { on: boolean; onClick: () => void; children: ReactNode; dot?: string }) {
  return <button type="button" className="chip" aria-pressed={on} onClick={onClick}>{dot && <span className="dot" style={{ background: dot }} />}{children}</button>;
}

export function Chips<T>({ legend, options, value, onChange }: { legend: string; options: [T, string][]; value: T; onChange: (value: T) => void }) {
  return (
    <Choices legend={legend}>{options.map(([v, label]) => <Chip key={label} on={v === value} onClick={() => onChange(v)}>{label}</Chip>)}</Choices>
  );
}

export function Segments<T extends string>({ label, options, value, onChange, fit }: { label: string; options: [T, string, number?][]; value: T; onChange: (value: T) => void; /** Longer words get more room. */ fit?: boolean }) {
  return (
    <div className={`seg${fit ? ' fit' : ''}`} role="group" aria-label={label}>
      {options.map(([v, text, count]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}{!!count && <> <span className="count">{count}</span></>}</button>)}
    </div>
  );
}

export function Tick({ done, label, onClick, large }: { done: boolean; label: string; onClick: () => void; large?: boolean }) {
  return (
    <button type="button" className={`tick${large ? ' large' : ''}`} aria-pressed={done} aria-label={`Mark ${label} done`} onClick={onClick}>
      <span><Icon name="check" size={large ? 24 : 16} weight={3} /></span>
    </button>
  );
}

export function Avatar({ member }: { member: Member }) {
  return <span className="avatar" style={{ background: member.color }}>{[...member.name][0]?.toUpperCase()}</span>;
}

export function Avatars({ item, members }: { item: Item; members: Member[] }) {
  if (item.everyone) return <span className="avatars" aria-hidden="true"><span className="avatar all" style={{ background: EVERYONE }}>All</span></span>;
  const ids = involved(item);
  return (
    <span className="avatars" aria-hidden="true">
      {ids.length === 0 && <span className="avatar open">?</span>}
      {ids.map((id) => {
        const member = members.find((m) => m.id === id);
        const asked = item.people.some((p) => p.id === id && p.status === 'asked');
        return member && (asked ? <span key={id} className="avatar open">{[...member.name][0]?.toUpperCase()}</span> : <Avatar key={id} member={member} />);
      })}
    </span>
  );
}

/** The first row of a page, with the way to the household and its people. On a wide screen that is in the side menu instead. */
export function PageBar({ children }: { children: ReactNode }) {
  const { setSheet } = useStore();
  const wide = useWide();
  return <div className="row"><div className="grow">{children}</div>{!wide && <IconButton icon="people" label="Household and people" onClick={() => setSheet({ type: 'household' })} />}</div>;
}

/** Steps through weeks or months. `back` returns to the current one. The second line is always there, so that nothing below it moves. */
export function PeriodNav({ unit, label, onStep, back }: { unit: 'week' | 'month'; label: string; onStep: (n: number) => void; back?: () => void }) {
  return (
    <div className="row between">
      <IconButton icon="left" label={`Previous ${unit}`} onClick={() => onStep(-1)} />
      <div className="period"><h2>{label}</h2>{back ? <Button kind="link" onClick={back}>Back to this {unit}</Button> : <span className="small">This {unit}</span>}</div>
      <IconButton icon="right" label={`Next ${unit}`} onClick={() => onStep(1)} />
    </div>
  );
}

export function ToastText({ inSheet }: { inSheet?: boolean }) {
  const { toast } = useStore();
  return <div className={`toast${inSheet ? ' in-sheet' : ''}`} role="status">{toast && <><span className="grow">{toast.text}</span>{toast.undo && <button type="button" onClick={toast.undo}>Undo</button>}</>}</div>;
}

const Busy = createContext(false);

/** A form that is sent once, however many times its button is tapped while it is on its way. */
export function Form({ onSubmit, className = 'stack wide', children }: { onSubmit: () => Promise<unknown> | void; className?: string; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try { await onSubmit(); } finally { running.current = false; setBusy(false); }
  };
  return <Busy value={busy}><form className={className} aria-busy={busy} onSubmit={(e) => void submit(e)}>{children}</form></Busy>;
}
export function Submit({ disabled, ...rest }: ComponentProps<typeof Button>) {
  return <Button type="submit" disabled={useContext(Busy) || disabled} {...rest} />;
}
/** One line that adds something to a list right away. */
export function QuickAdd({ label, onAdd }: { label: string; onAdd: (title: string) => Promise<boolean> }) {
  const [title, setTitle] = useState('');
  return (
    <Form className="row" onSubmit={() => onAdd(title).then((ok) => ok && setTitle(''))}>
      <Input className="grow" required maxLength={200} aria-label={label} placeholder={label} value={title} onChange={(e) => setTitle(e.target.value)} />
      <Submit>Add</Submit>
    </Form>
  );
}
/** The main button of a sheet, which stays in view however long the form is. `aside` goes beside it. */
export function Foot({ label, disabled, aside }: { label: string; disabled?: boolean; aside?: ReactNode }) {
  return <div className="foot">{aside}<Submit big className="grow" disabled={disabled}>{label}</Submit></div>;
}

/** `dirty` says if closing would lose something. Without it, anything typed counts. */
export function Sheet({ title, onClose, dirty, children }: { title: string; onClose: () => void; dirty?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const { say } = useStore();
  const [typed, setTyped] = useState(false);
  const [asking, setAsking] = useState(false);
  const pressedOutside = useRef(false);
  /** Closes, or asks first when something would be lost. */
  const leave = () => {
    if (dirty ?? typed) { setAsking(true); return false; }
    onClose();
    return true;
  };
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => {
    ref.current?.showModal();
    // showModal moves to the Close button. A field would open the keyboard on a phone, so the sheet itself gets the focus.
    ref.current?.focus();
    say(''); // An older message would cover part of the form.
    return openLayer(() => latest.current());
  }, [say]);
  return (
    <dialog ref={ref} tabIndex={-1} aria-labelledby={id} onClose={onClose} onInput={() => setTyped(true)} onCancel={(e) => { e.preventDefault(); leave(); }}
      onPointerDown={(e) => { pressedOutside.current = e.target === ref.current && !inside(ref.current, e); }}
      onClick={(e) => { if (pressedOutside.current && e.target === ref.current && !inside(ref.current, e)) leave(); }}>
      <header className="row between"><h2 id={id}>{title}</h2><IconButton icon="close" label="Close" onClick={leave} bare /></header>
      <div className="sheet-body stack wide">
        {children}
        <ToastText inSheet />
        {asking && (
          <div className="foot ask-leave" role="alertdialog" aria-label="Unsaved changes">
            <p>Throw away what you have not saved?</p>
            <div className="two"><Button autoFocus onClick={() => setAsking(false)}>Keep editing</Button><Button kind="plain" onClick={onClose}>Throw away</Button></div>
          </div>
        )}
      </div>
    </dialog>
  );
}
/** A click on the padding also targets the dialog itself, so tell it apart from the backdrop. */
function inside(el: HTMLElement, e: { clientX: number; clientY: number }) {
  const r = el.getBoundingClientRect();
  return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
}

/** A row that shows its value and opens to change it. */
export function Fold({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <details onToggle={(e) => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'nearest' }); }}>
      <summary><span className="grow">{label}</span><span>{value}</span><Icon name="right" size={18} /></summary>
      {children}
    </details>
  );
}
export function FoldChips<T>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T; onChange: (value: T) => void }) {
  return (
    <Fold label={label} value={options.find(([v]) => v === value)?.[1] ?? ''}>
      <div className="chips" role="group" aria-label={label}>{options.map(([v, text]) => <Chip key={text} on={v === value} onClick={() => onChange(v)}>{text}</Chip>)}</div>
    </Fold>
  );
}

export function DateField({ legend, value, onChange, today, none }: { legend: string; value: string | null; onChange: (date: string | null) => void; today: string; none: string }) {
  const [picking, setPicking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const tomorrow = addDays(today, 1);
  const other = value !== null && value !== today && value !== tomorrow;
  const choose = (date: string | null) => { setPicking(false); onChange(date); };
  useEffect(() => {
    if (!picking) return;
    input.current?.focus();
    try { input.current?.showPicker(); } catch { /* Not every browser can open it, and the field is there to type in. */ }
  }, [picking]);
  return (
    <Choices legend={legend}>
      <Chip on={value === today} onClick={() => choose(today)}>Today</Chip>
      <Chip on={value === tomorrow} onClick={() => choose(tomorrow)}>Tomorrow</Chip>
      <Chip on={other} onClick={() => setPicking(true)}>{other ? relativeDay(value, today) : 'Other day'}</Chip>
      <Chip on={value === null} onClick={() => choose(null)}>{none}</Chip>
      {picking && <Input ref={input} type="date" aria-label="Another day" value={value ?? ''} onChange={(e) => { if (e.target.value) onChange(e.target.value); }} />}
    </Choices>
  );
}

export function TimeFold({ start, end, onChange }: { start: string | null; end: string | null; onChange: (start: string | null, end: string | null) => void }) {
  const length = start && end ? lengthOf(start, end) : 0;
  const value = start ? [timeRange(start, length ? end : null), length && duration(length)].filter(Boolean).join(', ') : 'None';
  // The length stays when the start moves.
  const move = (to: string | null) => onChange(to, to && length ? addMinutes(to, length) : end);
  return (
    <Fold label="Time" value={value}>
      <div className="two">
        <Field label="Starts"><Input type="time" value={start ?? ''} onChange={(e) => move(e.target.value || null)} /></Field>
        <Field label="Ends"><Input type="time" value={end ?? ''} disabled={!start} onChange={(e) => onChange(start, e.target.value || null)} /></Field>
      </div>
      {start && end && end < start && <p className="small" role="status">Ends the next day.</p>}
      {start && end === start && <p className="error small" role="alert">The end is the same as the start, so only the start is saved.</p>}
      {start ? <Button kind="link" onClick={() => onChange(null, null)}>Clear the time</Button> : <p className="small">Choose a start first.</p>}
    </Fold>
  );
}

/** Asks for a second tap before something that cannot be undone. */
export function ConfirmButton({ label, confirm, onConfirm }: { label: string; confirm: string; onConfirm: () => void }) {
  const [sure, setSure] = useState(false);
  return <Button kind="danger" onBlur={() => setSure(false)} onClick={() => (sure ? onConfirm() : setSure(true))}>{sure ? confirm : label}</Button>;
}
