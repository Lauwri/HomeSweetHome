import { useState } from 'react';
import type { Member, Role } from '../../../shared/types.ts';
import { api, messageOf } from '../api.ts';
import { useStore } from '../store.tsx';
import { Avatar, Chip, ConfirmButton } from '../ui.tsx';

export function PeopleEditor() {
  const { state, act } = useStore();
  const [name, setName] = useState('');
  const adult = state.me.role === 'adult';
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="card" style={{ padding: '4px 14px' }}>{state.members.map((m) => <Person key={m.id} member={m} />)}</div>
      {adult && (
        <form className="row" style={{ alignItems: 'flex-end' }} onSubmit={(e) => {
          e.preventDefault();
          void act(() => api('POST', '/members', { name, role: 'adult' })).then((ok) => ok && setName(''));
        }}>
          <label className="field grow">Add a person<input className="input" required maxLength={60} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <button className="btn soft" style={{ minHeight: 50 }}>Add</button>
        </form>
      )}
      {adult && <p className="small">Give each person their own invite. Children need no email, get a simpler view and never see money.</p>}
    </div>
  );
}

function Person({ member }: { member: Member }) {
  const { state, act, say } = useStore();
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState('');
  const me = member.id === state.me.id;
  const canManage = state.me.role === 'adult' && !me;

  const invite = async () => {
    try {
      const { url } = await api<{ url: string }>('POST', `/members/${member.id}/invite`);
      setLink(url);
      await share(url);
    } catch (err) { say(messageOf(err)); }
  };
  const share = async (url: string) => {
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text: `Join ${state.household.name}`, url });
      else { await navigator.clipboard.writeText(url); say(`Invite for ${member.name} is copied. Paste it in a message.`); }
    } catch { /* Sharing was closed or is not allowed: the link is shown below. */ }
  };
  const setRole = (role: Role) => { setLink(''); void act(() => api('PATCH', `/members/${member.id}`, { role })); };

  return (
    <div style={{ padding: '10px 0' }}>
      <div className="row">
        <Avatar member={member} />
        <span className="grow"><strong>{member.name}</strong><br /><span className="small">{member.role === 'adult' ? 'Adult' : 'Child'}{me ? ', you' : member.joined ? '' : ', not joined yet'}</span></span>
        {canManage && !member.joined && <button type="button" className="btn soft" onClick={() => void invite()}>Invite</button>}
        {canManage && <Chip on={open} onClick={() => setOpen(!open)}>Edit</Chip>}
      </div>
      {link && <label className="field small" style={{ marginTop: 8 }}>Works once, for 7 days<input className="input" readOnly value={link} onFocus={(e) => e.target.select()} /></label>}
      {open && canManage && (
        <div className="chips" style={{ marginTop: 8 }}>
          <Chip on={member.role === 'adult'} onClick={() => setRole('adult')}>Adult</Chip>
          <Chip on={member.role === 'child'} onClick={() => setRole('child')}>Child</Chip>
          {member.joined && member.role === 'child' && <button type="button" className="btn soft" onClick={() => void invite()}>Link for a new device</button>}
          <ConfirmButton label="Remove" confirm={`Remove ${member.name}?`} onConfirm={() => void act(() => api('DELETE', `/members/${member.id}`), `${member.name} is removed.`)} />
        </div>
      )}
    </div>
  );
}
