import { useState } from 'react';
import type { Api, DesignLine, TestDesign } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';

type Row = DesignLine & { key: number };
let keys = 0;
const rows = (lines: DesignLine[]): Row[] => lines.map(({ id, text }) => ({ id, text, key: ++keys }));
const filled = (list: Row[]): DesignLine[] => list.filter((r) => r.text.trim()).map(({ id, text }) => ({ id, text: text.trim() }));

/** Lets a person change what the newest version says. Saving makes a new version; AI is not asked. */
export function DesignEditor({ api, design, onSaved, onClose, onTicket }: {
  api: Api; design: TestDesign; onSaved: () => void; onClose: () => void; onTicket: () => void;
}) {
  const a = design.analysis;
  const [criteria, setCriteria] = useState(() => rows(a.acceptance_criteria.filter((c) => c.derived)));
  const [rules, setRules] = useState(() => rows(a.business_rules));
  const [never, setNever] = useState(() => rows(a.must_never_happen));
  const [questions, setQuestions] = useState(() => rows(a.open_questions.map((text) => ({ text }))));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.editDesign(design.item, { version: design.version, criteria: filled(criteria), rules: filled(rules), never: filled(never), questions: filled(questions).map((q) => q.text) });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="tile mind-editor" aria-label="Edit the map" onSubmit={(e) => (e.preventDefault(), void save())}>
      <header><h3>Edit the map</h3><button type="button" className="ghost" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>
      <p className="meta">Saving makes version {design.version + 1}. Version {design.version} stays as it is, and AI keeps what you write here.</p>
      <p className="meta">The ticket's own acceptance criteria are changed on <button type="button" className="link" onClick={onTicket}>the ticket</button>.</p>
      <Lines title={tr('Worked out criteria')} add={tr('Add a criterion')} list={criteria} set={setCriteria} />
      <Lines title={tr('Rules')} add={tr('Add a rule')} list={rules} set={setRules} />
      <Lines title={tr('Must never happen')} add={tr('Add one')} list={never} set={setNever} />
      <Lines title={tr('Open questions')} add={tr('Add a question')} list={questions} set={setQuestions} />
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : tr(`Save as version ${design.version + 1}`)}</button>
        <button type="button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function Lines({ title, add, list, set }: { title: string; add: string; list: Row[]; set: (list: Row[]) => void }) {
  return (
    <fieldset>
      <legend>{title}</legend>
      {list.map((r) => (
        <div key={r.key} className="mind-line">
          <textarea rows={2} maxLength={1000} value={r.text} aria-label={title} autoFocus={!r.id && !r.text} onChange={(e) => set(list.map((x) => (x.key === r.key ? { ...x, text: e.target.value } : x)))} />
          <button type="button" className="ghost" aria-label="Remove" title="Remove" onClick={() => set(list.filter((x) => x.key !== r.key))}><Icon name="trash" /></button>
        </div>
      ))}
      {list.length < 50 && <button type="button" className="link" onClick={() => set([...list, { text: '', key: ++keys }])}><Icon name="plus" /> {add}</button>}
    </fieldset>
  );
}
