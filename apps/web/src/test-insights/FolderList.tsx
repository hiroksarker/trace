import type { ReactNode } from 'react';
import type { ResultStatus } from '../api';
import { Icon } from '../icons';
import { STATUS } from '../TestRun';
import type { Folder, RunTestRow } from './order';

const ORDER: ResultStatus[] = ['passed', 'skipped', 'retest', 'blocked', 'failed'];

/** A run's tests in their folders, each with how far it is. A click on a folder shuts it. */
export function FolderList({ list, shut, onShut, rows }: {
  list: Folder[]; shut: Set<string>; onShut: (path: string) => void; rows: (tests: RunTestRow[]) => ReactNode;
}) {
  return (
    <>
      {list.map((f) => {
        const open = !shut.has(f.path);
        return (
          <div key={f.path} className={`ti-folder ${f.depth ? 'inner' : ''}`}>
            <button className="ti-folder-head" aria-expanded={open} onClick={() => onShut(f.path)}>
              <span className={`chev ${open ? 'open' : ''}`}><Icon name="chevron" /></span>
              <Icon name="folder" />
              <span className="name">{f.name}</span>
              <span className="mini" aria-hidden="true">
                {ORDER.map((s) => (f.counts[s] ? <i key={s} style={{ width: `${(f.counts[s]! / f.total) * 100}%`, background: STATUS[s].color }} /> : null))}
              </span>
              <span className={`meta ${f.done === f.total ? 'full' : ''}`}>{`${f.done} of ${f.total} done`}</span>
            </button>
            {open && (
              <div className="ti-folder-body">
                {f.tests.length > 0 && rows(f.tests)}
                <FolderList list={f.children} shut={shut} onShut={onShut} rows={rows} />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
