export interface Box { top: number; right: number; bottom: number; left: number }

/** The part of an element that can be seen, inside everything around it that scrolls. Null when hardly any of it can. */
export function visiblePart(el: Element): Box | null {
  const { top, right, bottom, left } = el.getBoundingClientRect();
  const box = { top: Math.max(0, top), right: Math.min(innerWidth, right), bottom: Math.min(innerHeight, bottom), left: Math.max(0, left) };
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(p);
    const r = p.getBoundingClientRect();
    if (overflowY !== 'visible') (box.top = Math.max(box.top, r.top)), (box.bottom = Math.min(box.bottom, r.bottom));
    if (overflowX !== 'visible') (box.left = Math.max(box.left, r.left)), (box.right = Math.min(box.right, r.right));
  }
  return box.bottom - box.top < 24 || box.right - box.left < 60 ? null : box;
}

/** Where the bubble goes: under the text when there is room, else above it, else over its end. */
export function bubblePlace(box: Box, height: number, windowHeight: number): { top: number } | { bottom: number } {
  if (windowHeight - box.bottom >= height + 12) return { top: box.bottom + 6 };
  if (box.top >= height + 12) return { bottom: windowHeight - box.top + 6 };
  return { bottom: windowHeight - box.bottom + 40 };
}
