// Makes the licence keys that open the paid features of a hosted Trace. For whoever runs it; see docs/LICENCES.md.
//   node scripts/licence.mjs keygen                                  once: makes the pair of keys
//   node scripts/licence.mjs issue WORKSPACE_ID "Who bought it" 2028-01-31
// The private key stays outside the repository, in ~/.trace/licence-private-key.pem or where TRACE_LICENCE_KEY says.
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const privateFile = process.env.TRACE_LICENCE_KEY ?? join(homedir(), '.trace', 'licence-private-key.pem');
const fail = (text) => {
  console.error(text);
  process.exit(1);
};

const [command, ...args] = process.argv.slice(2);
if (command === 'keygen') {
  if (existsSync(privateFile)) fail(`${privateFile} is there already. A new one would stop every key you sold from being renewed, so move it away yourself if you mean it.`);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  mkdirSync(dirname(privateFile), { recursive: true, mode: 0o700 });
  writeFileSync(privateFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
  console.log(`Private key: ${privateFile}\nKeep it secret and back it up. Without it you can't make licences.\n\nOn your hosted Trace, and nowhere else, set this in .env and start it again:\nTRACE_LICENCE_PUBLIC_KEY=${publicKey.export({ format: 'der', type: 'spki' }).toString('base64')}`);
} else if (command === 'issue') {
  const [workspace, holder, until] = args;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(workspace ?? '') || !holder || !/^\d{4}-\d{2}-\d{2}$/.test(until ?? '') || Number.isNaN(Date.parse(until))) {
    fail('Usage: node scripts/licence.mjs issue WORKSPACE_ID "Who bought it" YYYY-MM-DD');
  }
  if (!existsSync(privateFile)) fail(`There is no private key at ${privateFile}. Make one with: node scripts/licence.mjs keygen`);
  // It works through the whole of its last day, in UTC.
  const body = Buffer.from(JSON.stringify({ workspace: workspace.toLowerCase(), holder, until: `${until}T23:59:59.999Z` })).toString('base64url');
  console.log(`trace1.${body}.${sign(null, Buffer.from(body), createPrivateKey(readFileSync(privateFile))).toString('base64url')}`);
} else {
  fail('Usage: node scripts/licence.mjs keygen | issue WORKSPACE_ID "Who bought it" YYYY-MM-DD');
}
