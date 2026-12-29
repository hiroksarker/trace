import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

/** The files in a small zip, such as a Playwright trace. Each is unpacked when it is asked for. */
export function unzip(path: string): Map<string, () => Buffer> {
  const zip = readFileSync(path);
  const files = new Map<string, () => Buffer>();
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) return files;
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0 && zip.readUInt32LE(at) === 0x02014b50; left--) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const [name, extra, note] = [28, 30, 32].map((o) => zip.readUInt16LE(at + o));
    const start = zip.readUInt32LE(at + 42);
    files.set(zip.toString('utf8', at + 46, at + 46 + name), () => {
      const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
      const data = zip.subarray(from, from + size);
      return method === 8 ? inflateRawSync(data) : Buffer.from(data);
    });
    at += 46 + name + extra + note;
  }
  return files;
}
