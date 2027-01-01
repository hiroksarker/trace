import { type PointerEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NODE, type Placed } from './mapLayout';

export interface View { x: number; y: number; k: number }
export const inside = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** Moving around a map of pages: drag, zoom, and following the page where something happens until a person takes over. */
export function useBoard(placed: Map<string, Placed>, nowAt: string, large: boolean, node: { width: number; height: number } = NODE) {
  const [view, setView] = useState<View>({ x: 40, y: 60, k: 0.7 });
  const [follow, setFollow] = useState(true);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; from: View; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = board.current!;
    const seen = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const spots = [...placed.values()];
  // Not Math.max(...spots): a map can have more things than a call takes.
  const edge = (pick: (p: Placed) => number, of: typeof Math.max) => spots.reduce((n, p) => of(n, pick(p)), 0);
  const [left, top] = [edge((p) => p.x, Math.min), edge((p) => p.y, Math.min)];
  const right = edge((p) => p.x, Math.max) + node.width;
  const bottom = edge((p) => p.y, Math.max) + node.height;
  const all = useCallback((): View => {
    const [w, h] = [right - left + 130, bottom - top + 110];
    const k = inside(Math.min(size.width / w, size.height / h), 0.2, 1);
    return { k, x: (size.width - w * k) / 2 + (90 - left) * k, y: (size.height - h * k) / 2 + (50 - top) * k };
  }, [left, top, right, bottom, size]);
  const centre = (path: string, k: number): View => {
    const p = placed.get(path)!;
    return { k, x: size.width / 2 - (p.x + node.width / 2) * k, y: size.height / 2 - (p.y + node.height / 2) * k };
  };
  useEffect(() => {
    if (!follow || !size.width) return;
    const whole = all();
    // A map too big to read in one piece stays with the page where something happens.
    setView(whole.k < 0.45 && placed.has(nowAt) ? centre(nowAt, 0.7) : whole);
  }, [follow, all, nowAt]);

  const zoom = (by: number, cx = size.width / 2, cy = size.height / 2) => {
    setFollow(false);
    setView((v) => {
      const k = inside(v.k * by, 0.15, 3);
      return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
    });
  };
  // React listens to the wheel passively, which can't keep the page from scrolling.
  useEffect(() => {
    const el = board.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && !large) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoom(Math.exp(-e.deltaY / (e.ctrlKey ? 100 : 400)), e.clientX - r.x, e.clientY - r.y);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  const up = () => void (drag.current = null);
  return {
    view, setView, follow, setFollow, size, board, zoom, centre,
    /** Shows everything, however small it gets. */
    fit: () => (setFollow(false), setView(all())),
    /** A drag that ends on a page is not a click. */
    dragged: () => !!drag.current?.moved,
    look: {
      className: `map-board ${drag.current?.moved ? 'dragging' : ''}`, ref: board,
      style: { backgroundSize: `${28 * view.k}px ${28 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` },
      onPointerDown: (e: PointerEvent) => {
        if (e.button === 0) drag.current = { x: e.clientX, y: e.clientY, from: view, moved: false };
      },
      onPointerMove: (e: PointerEvent) => {
        const d = drag.current;
        if (!d) return;
        if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
        if (!d.moved) board.current!.setPointerCapture(e.pointerId);
        d.moved = true;
        setFollow(false);
        setView({ ...d.from, x: d.from.x + e.clientX - d.x, y: d.from.y + e.clientY - d.y });
      },
      onPointerUp: up, onPointerCancel: up,
    },
    layer: { className: `map-layer ${drag.current ? '' : 'glide'}`, style: { transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, ['--back' as string]: 1 / view.k } },
  };
}
