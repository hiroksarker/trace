import type { Locator, Page } from 'playwright-core';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

/** Comparing a page with the picture a person approved. The pixels are compared by pixelmatch. */

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Difference {
  same: boolean;
  /** The share of the picture that changed, 0 to 1. */
  changed: number;
  /** Where, as boxes in pixels. */
  areas: Area[];
}

/** So many changed pixels in one 16 by 16 square are something a person would see; fewer are rendering noise. */
const WINDOW = 16;
const NOISE = 28;
const CELL = 16;
const MAX_AREAS = 20;

/** The picture's pixels on a canvas of the given size. */
function onCanvas(png: PNG, width: number, height: number): Buffer {
  if (png.width === width && png.height === height) return png.data;
  const out = Buffer.alloc(width * height * 4);
  for (let y = 0; y < png.height; y++) png.data.copy(out, y * width * 4, y * png.width * 4, (y + 1) * png.width * 4);
  return out;
}

export function compare(approved: Buffer, latest: Buffer): Difference {
  if (approved.equals(latest)) return { same: true, changed: 0, areas: [] };
  const [a, b] = [PNG.sync.read(approved), PNG.sync.read(latest)];
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const [one, two] = [onCanvas(a, width, height), onCanvas(b, width, height)];
  const resized = a.width !== b.width || a.height !== b.height;
  const mask = Buffer.alloc(width * height * 4);
  const pixels = pixelmatch(one, two, mask, width, height, { diffMask: true });
  const dense = pixels ? pixelmatch(one, two, null, width, height, { windowSize: WINDOW }) : 0;
  if (!resized && dense <= NOISE) return { same: true, changed: 0, areas: [] };
  return { same: false, changed: Math.max(pixels, 1) / (width * height), areas: areasOf(mask, width, height) };
}

/** Boxes around the changed pixels, those near each other in one, the biggest first. */
export function areasOf(mask: Buffer, width: number, height: number): Area[] {
  const cols = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const hit = new Uint8Array(cols * rows);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if (mask[(y * width + x) * 4 + 3]) hit[Math.floor(y / CELL) * cols + Math.floor(x / CELL)] = 1;
  }
  const areas: Area[] = [];
  for (let start = 0; start < hit.length; start++) {
    if (!hit[start]) continue;
    hit[start] = 0;
    let [left, right, top, bottom] = [cols, 0, rows, 0];
    const todo = [start];
    while (todo.length) {
      const at = todo.pop()!;
      const cx = at % cols;
      const cy = (at - cx) / cols;
      left = Math.min(left, cx); right = Math.max(right, cx); top = Math.min(top, cy); bottom = Math.max(bottom, cy);
      // Two squares away still counts as near, so a line of text is one box.
      for (let y = Math.max(0, cy - 1); y <= Math.min(rows - 1, cy + 1); y++) {
        for (let x = Math.max(0, cx - 2); x <= Math.min(cols - 1, cx + 2); x++) {
          const near = y * cols + x;
          if (hit[near]) { hit[near] = 0; todo.push(near); }
        }
      }
    }
    areas.push({
      x: left * CELL, y: top * CELL,
      width: Math.min(width, (right + 1) * CELL) - left * CELL, height: Math.min(height, (bottom + 1) * CELL) - top * CELL,
    });
  }
  return areas.sort((p, q) => q.width * q.height - p.width * p.height).slice(0, MAX_AREAS);
}

/** A picture of the page once it has stopped moving: animations off, fonts in, two in a row alike. */
export async function steadyPicture(page: Page, full: boolean, mask: Locator[], patience: number): Promise<Buffer> {
  // Waits for web fonts, so the first picture isn't one with the fallback font.
  await page.evaluate('document.fonts.ready.then(() => null)').catch(() => {});
  const take = () => page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide', scale: 'css', fullPage: full, mask, maskColor: '#9aa1ab' });
  const deadline = Date.now() + patience;
  let last = await take();
  for (;;) {
    await page.waitForTimeout(200);
    const next = await take();
    if (next.equals(last) || Date.now() > deadline) return next;
    last = next;
  }
}
