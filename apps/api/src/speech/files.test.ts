import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileNamed, MODELS, VAD } from './catalog.js';
import { SpeechFiles } from './files.js';

const right = Buffer.from('a voice model');
const file = { name: 'xx.tzf.gz', bytes: right.length, sha256: createHash('sha256').update(right).digest('hex') };
let server: Server;
let source = '';
let answers: Buffer[] = [];
let asked = 0;
let dir = '';

before(async () => {
  server = createServer((_req, res) => {
    asked++;
    const body = answers.shift();
    if (body) res.end(body);
    else res.writeHead(500).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  source = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
after(() => server.close());
beforeEach(async () => {
  if (dir) await rm(dir, { recursive: true });
  dir = await mkdtemp(join(tmpdir(), 'speech-test-'));
  answers = [];
  asked = 0;
});

test('people who ask at the same time share one download', async () => {
  answers = [right];
  const files = new SpeechFiles(dir, source);
  const [a, b] = await Promise.all([files.get(file), files.get(file)]);
  assert.equal(a, b);
  assert.equal(asked, 1);
  assert.deepEqual(await readFile(a), right);
});

test('a file already on the server needs no internet', async () => {
  await writeFile(join(dir, file.name), right);
  await new SpeechFiles(dir, source).get(file);
  assert.equal(asked, 0);
});

test('a changed or oversized download is refused and leaves nothing behind, and the next try can work', async () => {
  const files = new SpeechFiles(dir, source);
  answers = [Buffer.from('a voice mode1'), Buffer.alloc(5000), right];
  await assert.rejects(files.get(file), /not the file/);
  await assert.rejects(files.get(file), /larger/);
  assert.deepEqual(await readdir(dir), []);
  await files.get(file);
  assert.deepEqual(await readdir(dir), [file.name]);
});

test('a damaged file on the server is downloaded again', async () => {
  await writeFile(join(dir, file.name), 'half of i');
  answers = [right];
  assert.deepEqual(await readFile(await new SpeechFiles(dir, source).get(file)), right);
});

test('each language is offered once, and only listed files can be asked for', () => {
  const ids = MODELS.flatMap((m) => Object.keys(m.languages));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('en') && ids.includes('bn'));
  assert.equal(fileNamed(VAD.name), VAD);
  assert.equal(fileNamed('../../etc/passwd'), undefined);
});
