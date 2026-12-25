import type { Api, Project } from './api';
import { ReleasePage } from './release/ReleasePage';
import { ReleaseList } from './ReleaseList';

/** The project's releases: all of them in a list, or one on its own page. */
export function Release({ api, project, releaseId, onRelease, onProject, meId, canManage, canEditItems, onOpen, onOpenDoc, onReload, refresh }: {
  api: Api; project: Project; releaseId: string; onRelease: (id: string) => void; onProject: (key: string) => void; meId: string;
  canManage: boolean; canEditItems: boolean; onOpen: (ref: string) => void; onOpenDoc: (ref: string) => void; onReload: () => void;
  /** Goes up when a ticket's page closes, so the release reads its items again. */
  refresh: number;
}) {
  if (!releaseId) return <ReleaseList api={api} project={project} canManage={canManage} onPick={onRelease} onChanged={onReload} />;
  return (
    <ReleasePage
      key={releaseId} api={api} project={project} id={releaseId} onRelease={onRelease} onProject={onProject} meId={meId}
      canManage={canManage} canEditItems={canEditItems} onOpen={onOpen} onOpenDoc={onOpenDoc} onChanged={onReload} refresh={refresh}
    />
  );
}
