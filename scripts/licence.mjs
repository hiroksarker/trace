// Makes the licence keys that open the paid features of a hosted Trace. For whoever runs it; see docs/LICENCES.md.
//   node scripts/licence.mjs keygen [--file]                         once: makes the pair of keys
//   node scripts/licence.mjs issue WORKSPACE_ID "Who bought it" 2028-01-31
// On a Mac the private key is made in its Secure Enclave and never leaves it. A second, backup key goes in a file that
// opens only with a recovery code, for when that Mac breaks: TRACE_LICENCE_KEY=licence-backup-key node scripts/licence.mjs issue ...
// Elsewhere, or with --file, it is a file. Both are kept outside the repository, in ~/.trace or where TRACE_LICENCE_KEY says.
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, scryptSync, sign, verify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const keyFile = process.env.TRACE_LICENCE_KEY ?? join(homedir(), '.trace', 'licence-key');
const fail = (text) => {
  console.error(text);
  process.exit(1);
};
const enclave = (args, input) => {
  try {
    return execFileSync('swift', [join(dirname(fileURLToPath(import.meta.url)), 'licence-mac.swift'), ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] }).trim();
  } catch (err) {
    return fail(err.code === 'ENOENT' ? 'This needs Apple’s command line tools: xcode-select --install' : 'Nothing was made.');
  }
};

const spki = (key) => key.export({ format: 'der', type: 'spki' }).toString('base64');

// The recovery code is 160 random bits, in letters that are hard to mix up on paper, so it can't be guessed.
const LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789';
const newCode = () => [...randomBytes(32)].map((b) => LETTERS[b % 32]).join('').match(/.{4}/g).join('-');
const unlockKey = (code, salt) => scryptSync(code.toUpperCase().replace(/[^A-Z0-9]/g, ''), salt, 32);
const lock = (text, code) => {
  const [salt, iv] = [randomBytes(16), randomBytes(12)];
  const cipher = createCipheriv('aes-256-gcm', unlockKey(code, salt), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return JSON.stringify({ backup: Object.fromEntries(Object.entries({ salt, iv, tag: cipher.getAuthTag(), data }).map(([k, v]) => [k, v.toString('base64')])) });
};
const unlock = (kept, code) => {
  const [salt, iv, tag, data] = ['salt', 'iv', 'tag', 'data'].map((k) => Buffer.from(kept[k], 'base64'));
  try {
    const decipher = createDecipheriv('aes-256-gcm', unlockKey(code, salt), iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return fail('That is not the recovery code for this backup key.');
  }
};
const ask = async (question) => {
  const lines = createInterface({ input: process.stdin, output: process.stderr });
  const answer = await lines.question(question);
  lines.close();
  return answer;
};

const [command, ...args] = process.argv.slice(2);
if (command === 'keygen') {
  const backupFile = join(dirname(keyFile), 'licence-backup-key');
  for (const file of [keyFile, backupFile]) if (existsSync(file)) fail(`${file} is there already. Move it away yourself if you mean to make another.`);
  const onMac = process.platform === 'darwin' && !args.includes('--file');
  const pair = generateKeyPairSync('ed25519');
  const pem = pair.privateKey.export({ format: 'pem', type: 'pkcs8' });
  const keep = (file, text) => writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
  mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
  const shown = [spki(pair.publicKey)];
  if (onMac) {
    const [handle, publicKey] = enclave(['create']).split('\n');
    const code = newCode();
    keep(keyFile, JSON.stringify({ enclave: handle, public: publicKey }));
    keep(backupFile, lock(pem, code));
    shown.unshift(publicKey);
    console.log(`1. The key is in this Mac's Secure Enclave. Only this Mac can use it, and it asks for Touch ID or your password each time.
   ${keyFile} is how the Mac finds it.

2. If this Mac breaks, the backup key makes licences on any computer. It opens only with this recovery code:

   ${code}

   Write the code on paper now. It isn't shown again.
   Copy ${backupFile} to another place, such as a USB stick, and keep it apart from the code.
   Whoever has both can make licences.
`);
  } else {
    keep(keyFile, pem);
    console.log(`Private key: ${keyFile}\nKeep it secret and back it up. Whoever has it can make licences, and without it you can't.\n`);
  }
  console.log(`On your hosted Trace, and nowhere else, set this in .env and start it again:\nTRACE_LICENCE_PUBLIC_KEY=${shown.join(',')}`);
} else if (command === 'issue') {
  const [workspace, holder, until] = args;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(workspace ?? '') || !holder || !/^\d{4}-\d{2}-\d{2}$/.test(until ?? '') || Number.isNaN(Date.parse(until))) {
    fail('Usage: node scripts/licence.mjs issue WORKSPACE_ID "Who bought it" YYYY-MM-DD');
  }
  if (!existsSync(keyFile)) fail(`There is no key at ${keyFile}. Make one with: node scripts/licence.mjs keygen`);
  // It works through the whole of its last day, in UTC.
  const body = Buffer.from(JSON.stringify({ workspace: workspace.toLowerCase(), holder, until: `${until}T23:59:59.999Z` })).toString('base64url');
  const kept = readFileSync(keyFile, 'utf8');
  let signature;
  const key = kept.startsWith('{') ? JSON.parse(kept) : {};
  if (key.enclave) {
    signature = Buffer.from(enclave(['sign', key.enclave], body), 'base64');
    const publicKey = createPublicKey({ key: Buffer.from(key.public, 'base64'), format: 'der', type: 'spki' });
    if (!verify('sha256', Buffer.from(body), { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature)) fail('The signature does not fit the public key, so this licence would not work.');
  } else {
    signature = sign(null, Buffer.from(body), createPrivateKey(key.backup ? unlock(key.backup, await ask('Recovery code: ')) : kept));
  }
  console.log(`trace1.${body}.${signature.toString('base64url')}`);
} else {
  fail('Usage: node scripts/licence.mjs keygen [--file] | issue WORKSPACE_ID "Who bought it" YYYY-MM-DD');
}
