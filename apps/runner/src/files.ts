import { PNG } from 'pngjs';

/** Small files made for a test to upload, so nobody has to keep any. */

export interface SampleFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

const TEXT: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', log: 'text/plain', csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json',
  xml: 'application/xml', html: 'text/html', svg: 'image/svg+xml', yml: 'application/yaml', yaml: 'application/yaml',
};
const START: Record<string, string> = {
  csv: 'name,value\nSample,1\n', tsv: 'name\tvalue\nSample\t1\n', json: '{"name": "Sample"}\n', xml: '<?xml version="1.0"?>\n<sample/>\n',
  html: '<!doctype html><title>Sample</title><p>Sample</p>\n', yml: 'name: Sample\n', yaml: 'name: Sample\n',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#c8d5e8"/></svg>\n',
};
/** A plain picture, 160 by 100. */
const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wAARCABkAKADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAID/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AoQGqAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH/2Q==';

function png(): Buffer {
  const p = new PNG({ width: 160, height: 100 });
  for (let i = 0; i < p.data.length; i += 4) p.data.set([200, 213, 232, 255], i);
  return PNG.sync.write(p);
}

function pdf(): Buffer {
  const text = 'BT /F1 18 Tf 40 100 Td (Sample file) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const starts = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const table = out.length;
  return Buffer.from(`${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
}

/** The file a step names, by its ending; null for a kind that can't be made. `content` is what a text file says. */
export function sampleFile(path: string, content?: string): SampleFile | null {
  const name = path.split(/[\\/]/).at(-1)!;
  const kind = name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : '';
  if (kind === 'png') return { name, mimeType: 'image/png', buffer: png() };
  if (kind === 'jpg' || kind === 'jpeg') return { name, mimeType: 'image/jpeg', buffer: Buffer.from(JPEG, 'base64') };
  if (kind === 'pdf') return { name, mimeType: 'application/pdf', buffer: pdf() };
  return TEXT[kind] ? { name, mimeType: TEXT[kind], buffer: Buffer.from(content ?? START[kind] ?? 'Sample file\n') } : null;
}
