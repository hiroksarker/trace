import { tr } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import type { Api, Component, CustomField, Member, PickedItem, PickUse, Project, WorkflowState } from '../api';
import { POINT_SCALE } from '../Backlog';
import { Icon } from '../icons';
import { Avatar, PRIORITIES, PriorityIcon } from '../ticket/bits';
import { BUILT_IN, type Draft, isEmpty, type Value } from './form';
import { Pick } from './Pick';

/** What the fields choose from. */
export interface FormData {
  api: Api;
  project: Project;
  members: Member[];
  components: Component[];
  states: WorkflowState[];
  custom: CustomField[];
  meId: string;
}

const KIND_ICON: Record<CustomField['kind'], string> = {
  text: 'text', long: 'text', select: 'pick', multi: 'pick', number: 'number', url: 'link', date: 'calendar', user: 'user',
};
/** This few choices show as checkboxes, as Jira's Regression and Feature Flag do. */
const CHECKBOXES = 3;

export const nameOf = (id: string, custom: CustomField[]) => BUILT_IN[id]?.label ?? custom.find((c) => c.id === id)?.name ?? id;

/** One field of the window: its icon and "Add Partner" while empty, its name and value once filled in. */
export function Field({ id, data, value, required, invalid, use, onChange }: {
  id: string; data: FormData; value: Value; required: boolean; invalid: boolean; /** What a parent has to be able to hold. */ use: PickUse; onChange: (v: Value) => void;
}) {
  const own = data.custom.find((c) => c.id === id);
  const label = nameOf(id, data.custom);
  const star = required && <span className="ci-star" aria-hidden="true">*</span>;
  const boxes = own?.kind === 'multi' && own.options.length <= CHECKBOXES;
  const long = own?.kind === 'long' || id === 'criteria';
  const titled = !isEmpty(value) || boxes || long || id === 'status' || id === 'reporter';
  return (
    <div className={`ci-field${invalid ? ' bad' : ''}`} data-field={id}>
      {titled && <span className="ci-label">{label}{star}</span>}
      <Control id={id} own={own} label={label} data={data} value={value} use={use} invalid={invalid} onChange={onChange} star={star} />
      {invalid && <span className="ci-error" role="alert">{label} is required</span>}
    </div>
  );
}

function Control({ id, own, label, data, value, use, invalid, onChange, star }: {
  id: string; own?: CustomField; label: string; data: FormData; value: Value; use: PickUse; invalid: boolean; onChange: (v: Value) => void; star: React.ReactNode;
}) {
  const icon = <Icon name={own ? KIND_ICON[own.kind] : BUILT_IN[id]?.icon ?? 'text'} />;
  const one = Array.isArray(value) ? (value[0] ?? '') : value;
  const many = Array.isArray(value) ? value : value ? [value] : [];
  // Jira's words: add one of several, set a number or a day, select from a list.
  const verb = tr(own?.kind === 'multi' || own?.kind === 'text' || own?.kind === 'url' || id === 'components' ? 'Add'
    : own?.kind === 'number' || own?.kind === 'date' || ['start', 'due', 'estimate'].includes(id) ? 'Set' : 'Select');
  const add = <>{verb} {label}{star}</>;
  const pick = (options: Parameters<typeof Pick>[0]['options'], clear?: string) => (
    <Pick label={label} options={options} value={one} onChange={onChange} placeholder={add} icon={icon} clear={clear} invalid={invalid} />
  );
  const words = (options: string[]) => options.map((o) => ({ id: o, label: o }));
  const people = data.members.map((m) => ({ id: m.id, label: m.name || m.email, hint: m.name ? m.email : undefined, icon: <Avatar name={m.name || m.email} size={22} /> }));

  if (own?.kind === 'multi' && own.options.length <= CHECKBOXES) {
    return (
      <div className="ci-boxes" role="group" aria-label={label}>
        {own.options.map((o) => (
          <label key={o}>
            <input type="checkbox" aria-invalid={invalid || undefined} checked={many.includes(o)} onChange={(e) => onChange(e.target.checked ? [...many, o] : many.filter((x) => x !== o))} />
            {o}
          </label>
        ))}
      </div>
    );
  }
  if (own?.kind === 'multi' || id === 'components') {
    const options = own ? words(own.options) : data.components.map((c) => ({ id: c.name, label: c.name }));
    return <Pick label={label} options={options} value={many} onChange={onChange} placeholder={add} icon={icon} invalid={invalid} />;
  }
  if (own?.kind === 'select') return pick(words(own.options), tr('None'));
  if (own?.kind === 'user' || id === 'qa') return pick(people, tr('Nobody'));
  if (id === 'assignee') {
    return (
      <div className="ci-side">
        {pick(people, tr('Unassigned'))}
        {data.meId && one !== data.meId && people.some((p) => p.id === data.meId) && <button type="button" className="link" onClick={() => onChange(data.meId)}>Assign to me</button>}
      </div>
    );
  }
  if (id === 'reporter') return <Pick label={label} options={people} value={one || data.meId} onChange={onChange} icon={icon} placeholder="You" />;
  if (id === 'status') {
    const options = data.states.map((s) => ({ id: s.id, label: s.name, icon: <span className={`ci-dot stage-${s.stage}`} /> }));
    return <Pick label={label} options={options} value={options.some((o) => o.id === one) ? one : (options[0]?.id ?? '')} onChange={onChange} icon={icon} placeholder="The project's first status" />;
  }
  if (id === 'priority') return pick(PRIORITIES.map((p) => ({ ...p, icon: <PriorityIcon id={p.id} /> })));
  if (id === 'severity') return pick([{ id: 'critical', label: tr('Critical') }, { id: 'major', label: tr('Major') }, { id: 'minor', label: tr('Minor') }]);
  if (id === 'sprint') return pick((data.project.sprints ?? []).filter((s) => s.state !== 'closed').map((s) => ({ id: s.id, label: s.name, hint: s.active ? 'active' : undefined })), tr('Backlog'));
  if (id === 'release') return pick(data.project.releases.filter((r) => !r.archived && r.status !== 'released').map((r) => ({ id: r.id, label: r.name })), tr('None'));
  if (id === 'points') return pick(POINT_SCALE.map((p) => ({ id: String(p), label: String(p) })), tr('Not sized'));
  if (id === 'parent') return <ItemPick data={data} label={label} value={one} use={use} invalid={invalid} placeholder={add} onChange={onChange} />;
  if (id === 'labels') return <Labels label={label} values={many} invalid={invalid} onChange={onChange} />;
  if (own?.kind === 'long' || id === 'criteria') {
    return <textarea className="ci-long" aria-label={label} aria-invalid={invalid || undefined} rows={2} maxLength={20_000} value={Array.isArray(value) ? value.join('\n') : value} placeholder={own ? `Add ${label.toLowerCase()}` : 'One per line'} onChange={(e) => onChange(e.target.value)} />;
  }
  const date = own?.kind === 'date' || id === 'start' || id === 'due';
  const type = date ? 'date' : own?.kind === 'number' ? 'number' : own?.kind === 'url' ? 'url' : 'text';
  return <Line icon={icon} label={label} type={type} value={one} invalid={invalid} placeholder={add} hint={id === 'estimate' ? 'Such as 2h 30m' : type === 'url' ? 'https://' : undefined} onChange={onChange} />;
}

/** A one-line value that reads "Add QA Estimation" until it is clicked. */
function Line({ icon, label, type, value, invalid, placeholder, hint, onChange }: {
  icon: React.ReactNode; label: string; type: string; value: string; invalid: boolean; placeholder: React.ReactNode; hint?: string; onChange: (v: string) => void;
}) {
  const [on, setOn] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  if (!on && !value) {
    return (
      <button type="button" className="ci-pick-button" aria-label={label} aria-invalid={invalid || undefined} onClick={() => setOn(true)}>{icon}<span className="ci-empty">{placeholder}</span></button>
    );
  }
  return (
    <span className="ci-line">
      {icon}
      <input
        ref={input} autoFocus={on} type={type} step={type === 'number' ? 'any' : undefined} aria-label={label} aria-invalid={invalid || undefined} value={value} placeholder={hint ?? label}
        // A half-typed date or number reads as empty, so the box stays until it is left.
        onFocus={() => setOn(true)} onBlur={() => setOn(!!input.current?.validity.badInput)} onChange={(e) => onChange(e.target.value)}
      />
    </span>
  );
}

function Labels({ label, values, invalid, onChange }: { label: string; values: string[]; invalid: boolean; onChange: (v: string[]) => void }) {
  const [text, setText] = useState('');
  const add = () => {
    const word = text.trim().replace(/\s+/g, '-');
    if (word && !values.some((v) => v.toLowerCase() === word.toLowerCase())) onChange([...values, word]);
    setText('');
  };
  return (
    <span className="ci-line">
      <Icon name="tag" />
      {values.map((v) => <span key={v} className="ci-chip">{v}<button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}>×</button></span>)}
      <input
        value={text} maxLength={100} aria-label={label} aria-invalid={invalid || undefined} placeholder={values.length ? 'Add another' : 'Add labels'} onChange={(e) => setText(e.target.value)} onBlur={add}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ',') && text.trim() && (e.preventDefault(), add())}
      />
    </span>
  );
}

/** Finds a work item by title or key, asking the server for a few at a time. */
function ItemPick({ data, label, value, use, invalid, placeholder, exclude = [], onChange }: {
  data: FormData; label: string; value: string; use: PickUse; invalid?: boolean; placeholder: React.ReactNode; exclude?: string[]; onChange: (ref: string) => void;
}) {
  const [found, setFound] = useState<PickedItem[]>([]);
  const [chosen, setChosen] = useState<PickedItem | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (text === null) return;
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      data.api.pickItems(data.project.key, text.trim(), 20, use).then(
        (r) => live && (setFound(r), setBusy(false)), () => live && (setFound([]), setBusy(false)),
      );
    }, text ? 200 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [data.api, data.project.key, text, use]);
  const shown = found.filter((i) => !exclude.includes(i.ref));
  const list = chosen && chosen.ref === value && !shown.some((i) => i.ref === value) && !text ? [chosen, ...shown] : shown;
  return (
    <Pick
      label={label} value={value} invalid={invalid} placeholder={placeholder} icon={<Icon name={use === 'link' ? 'search' : 'epic'} />} clear={value ? 'None' : undefined} busy={busy} onSearch={setText}
      options={list.map((i) => ({ id: i.ref, label: `${i.ref} ${i.title}`, icon: <span className={`type-badge ${i.type}`}><Icon name={i.type} /></span> }))}
      onChange={(v) => (setChosen(list.find((i) => i.ref === v) ?? null), onChange(v as string))}
    />
  );
}

/** Links to add once the item exists: "is blocked by SHOP-12". */
export function LinksField({ data, links, required, invalid, onChange }: {
  data: FormData; links: Draft['links']; required: boolean; invalid: boolean; onChange: (v: Draft['links']) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kinds, setKinds] = useState<string[]>([]);
  const [kind, setKind] = useState('blocks');
  useEffect(() => {
    if (open && !kinds.length) data.api.linkTypes().then((l) => setKinds(l.map((x) => x.label)), () => setKinds(['blocks']));
  }, [open, kinds.length, data.api]);
  const star = required && <span className="ci-star" aria-hidden="true">*</span>;
  return (
    <div className={`ci-field${invalid ? ' bad' : ''}`} data-field="links">
      {(open || links.length > 0) && <span className="ci-label">Linked work items{star}</span>}
      {links.length > 0 && (
        <ul className="ci-links">
          {links.map((l) => (
            <li key={`${l.label} ${l.ref}`}><span className="meta">{l.label}</span> <b className="mono">{l.ref}</b>
              <button type="button" className="ghost icon-only" aria-label={`Remove link to ${l.ref}`} onClick={() => onChange(links.filter((x) => x !== l))}><Icon name="close" /></button>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <div className="ci-link-add">
          <Pick label="Kind of link" options={kinds.map((k) => ({ id: k, label: k }))} value={kind} onChange={(v) => setKind(v as string)} />
          <ItemPick data={data} label="Work item to link" use="link" value="" placeholder="Find a work item" exclude={links.filter((l) => l.label === kind).map((l) => l.ref)} onChange={(ref) => ref && onChange([...links, { label: kind, ref }])} />
        </div>
      ) : (
        <button type="button" className="ci-pick-button" aria-label="Add linked work items" aria-invalid={invalid || undefined} onClick={() => setOpen(true)}><Icon name="link" /><span className="ci-empty">Add linked work items{!links.length && star}</span></button>
      )}
      {invalid && <span className="ci-error" role="alert">Link at least one work item</span>}
    </div>
  );
}
