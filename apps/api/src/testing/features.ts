/** Feature folders for test cases, as TestRail sections: "Checkout > Payments > Cards". */

/** Tidies a folder path a person typed: "checkout>payments " -> "checkout > payments". */
export function cleanFeature(path: string | null | undefined): string {
  return (path ?? '')
    .split(/\s*(?:>|\/)\s*/)
    .map((p) => p.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join(' > ')
    .slice(0, 300);
}

/** True when a case's folder is `folder` or one under it. */
export function inFeature(caseFeature: string, folder: string): boolean {
  const a = cleanFeature(caseFeature).toLowerCase();
  const b = cleanFeature(folder).toLowerCase();
  return a === b || a.startsWith(`${b} > `);
}

export interface FeatureNode {
  name: string;
  path: string;
  /** Cases in this folder only. */
  own: number;
  /** Cases in this folder and every folder under it. */
  total: number;
  children: FeatureNode[];
}

/** Builds the folder tree from each folder's case count. Cases with no folder go under "(No feature)". */
export function featureTree(counts: { feature: string; cases: number }[]): FeatureNode[] {
  const root: FeatureNode = { name: '', path: '', own: 0, total: 0, children: [] };
  for (const { feature, cases } of counts) {
    const parts = cleanFeature(feature).split(' > ').filter(Boolean);
    if (!parts.length) parts.push('(No feature)');
    let node = root;
    node.total += cases;
    parts.forEach((name, i) => {
      const path = parts.slice(0, i + 1).join(' > ');
      let next = node.children.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (!next) {
        next = { name, path: path === '(No feature)' ? '' : path, own: 0, total: 0, children: [] };
        node.children.push(next);
      }
      next.total += cases;
      node = next;
    });
    node.own += cases;
  }
  const sort = (n: FeatureNode) => {
    n.children.sort((a, b) => (a.name === '(No feature)' ? 1 : b.name === '(No feature)' ? -1 : a.name.localeCompare(b.name)));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}
