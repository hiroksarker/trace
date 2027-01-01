import './weighed.css';
import type { TestDesign } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';

const VERDICT = { conflicts: tr('Conflicts'), adds: tr('Adds to it'), agrees: tr('Agrees'), not_relevant: tr('Not about this') };
const TEST = { outdated: tr('No longer fits'), update: tr('Needs an update'), keep: tr('Keep') };

/** What AI found in each source before it designed anything, and what it thinks of the tests there were. Conflicts come first. */
export function Weighed({ design, open }: { design: TestDesign; open?: boolean }) {
  const { evaluation = [], tests = [] } = design.analysis;
  if (!evaluation.length && !tests.length) return null;
  const order = <K extends string>(names: Record<K, string>) => Object.keys(names) as K[];
  const sources = order(VERDICT).flatMap((v) => evaluation.filter((e) => e.verdict === v));
  const judged = order(TEST).flatMap((v) => tests.filter((t) => t.verdict === v));
  const conflicts = evaluation.filter((e) => e.verdict === 'conflicts').length;
  const stale = tests.filter((t) => t.verdict !== 'keep').length;
  return (
    <details className="tile weighed" open={open ?? conflicts + stale > 0}>
      <summary>
        <Icon name="readiness" /> <b>What AI checked first</b>
        <span className="meta">
          {[evaluation.length === 1 ? tr('1 source') : tr(`${evaluation.length} sources`), conflicts && tr(`${conflicts} in conflict`), stale && (stale === 1 ? tr('1 test to look at') : tr(`${stale} tests to look at`))].filter(Boolean).join(' · ')}
        </span>
      </summary>
      <ul>
        {sources.map((e, i) => (
          <li key={i}><span className={`weighed-tag ${e.verdict}`}>{VERDICT[e.verdict]}</span><span><b>{e.source}</b> <span className="meta">{e.finding}</span></span></li>
        ))}
        {judged.map((t) => (
          <li key={t.ref}><span className={`weighed-tag ${t.verdict}`}>{TEST[t.verdict]}</span><span><b className="mono">{t.ref}</b> <span className="meta">{t.why}</span></span></li>
        ))}
      </ul>
    </details>
  );
}
