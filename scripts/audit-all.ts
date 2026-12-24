// Runs every browser audit against a local app it sets up and takes down itself. CI runs this, and so can you.
//   pnpm audit:all              every audit
//   pnpm audit:all loading      only the ones named
// It builds the dashboard, applies the local D1 migrations, turns the local feature flags on, puts demo data in,
// starts `cf dev`, runs each audit even when an earlier one fails, and stops the server.
// The server runs with LOCAL_ONLY, so it needs no Cloudflare account and cannot send a chat message.
// It needs Google Chrome, or AUDIT_BROWSER=chromium after `pnpm exec playwright-core install chromium`.
// AUDIT_PORT picks the port (8787). AUDIT_SHOTS is a folder for the loading audit's screenshots.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTRA_FLAGS } from '../apps/dashboard/src/lib/router.ts';

const EVERY = ['loading', 'phone', 'forms', 'cursors', 'tables'];
const AUDITS = process.argv.length > 2 ? process.argv.slice(2) : EVERY;
for (const audit of AUDITS) if (!EVERY.includes(audit)) throw new Error(`No audit called "${audit}". There are ${EVERY.join(', ')}.`);
/** A screen behind a flag that is off would pass by not being there. */
const FLAGS = ['chat', ...EXTRA_FLAGS];

const root = fileURLToPath(new URL('..', import.meta.url));
const worker = join(root, 'apps/worker');
const port = process.env.AUDIT_PORT || '8787';
const base = 'http://localhost:' + port;
const log = join(tmpdir(), 'audit-all-server.log');

const config = readFileSync(join(worker, 'cloudflare.config.ts'), 'utf8');
function idOf(binding: string): string {
  const found = new RegExp(`bindings\\.${binding}\\(\\{[^}]*?id: "([^"]+)"`).exec(config)?.[1];
  if (!found) throw new Error(`cloudflare.config.ts has no ${binding} binding with an id.`);
  return found;
}

function run(command: string, args: string[], cwd = root) {
  if (spawnSync(command, args, { cwd, stdio: 'inherit' }).status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
}
const cf = (args: string[]) => spawnSync('pnpm', ['exec', 'cf', ...args], { cwd: worker, encoding: 'utf8' });

// A fresh checkout has no .dev.vars, and without it the server runs as production, where there is no test sign-in.
const vars = join(worker, '.dev.vars');
if (!existsSync(vars)) {
  writeFileSync(vars, `ENVIRONMENT=development\nAUTH_SECRET=${randomBytes(32).toString('hex')}\n`, { flag: 'wx' });
  process.on('exit', () => rmSync(vars, { force: true }));
}

run('pnpm', ['dashboard:build']);
run('pnpm', ['exec', 'cf', 'd1', 'migrations', 'apply', idOf('d1'), '--dir', 'migrations', '--local'], worker);

const flags = ['flagship', 'apps', 'flags'], app = ['--app-id', idOf('flagship'), '--local'];
for (const key of FLAGS) cf([...flags, 'create', idOf('flagship'), '--local', '--key', key, '--default-variation', 'on', '--variations', '{"on":true,"off":false}', '--rules', '[]', '--enabled']);
// Creating a flag that is already there fails, so what matters is that each one is there now.
const listed = cf([...flags, 'list', ...app]).stdout;
for (const key of FLAGS) if (!listed.includes(`"${key}"`)) throw new Error(`The local flag "${key}" was not created:\n${listed}`);

run('node', ['scripts/seed-chat-demo.ts']);

if (await fetch(base).then(() => true, () => false)) throw new Error(`Something is already serving ${base}. Set AUDIT_PORT to another port.`);
const output = openSync(log, 'w');
// Its own process group, so that stopping it takes the runtime it starts with it.
const server = spawn('pnpm', ['exec', 'cf', 'dev', '--', '--port', port, '--local-upstream', 'localhost:' + port], { cwd: worker, detached: true, stdio: ['ignore', output, output], env: { ...process.env, LOCAL_ONLY: 'true' } });
const stop = () => { try { process.kill(-server.pid!); } catch { /* already gone */ } };
process.on('exit', stop);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(1));

async function serving() {
  for (let attempt = 0; attempt < 120 && server.exitCode === null; attempt++) {
    const signedIn = await fetch(base + '/api/dev/signin?as=admin&next=/', { redirect: 'manual' }).catch(() => null);
    const cookie = signedIn?.headers.get('set-cookie')?.split(';')[0];
    if (cookie) return cookie;
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error(`The server did not start:\n${readFileSync(log, 'utf8').slice(-4000)}`);
}

const cookie = await serving();
const chat = await fetch(base + '/api/chat/options', { headers: { cookie } });
if (!chat.ok) throw new Error(`Chat answered ${chat.status}, so its screens would go unchecked.`);

const failed = AUDITS.filter((audit) => {
  console.log(`\n== audit:${audit}`);
  const shots = audit === 'loading' && process.env.AUDIT_SHOTS ? [process.env.AUDIT_SHOTS] : [];
  return spawnSync('node', [`scripts/audit-${audit}.ts`, base, ...shots], { cwd: root, stdio: 'inherit' }).status !== 0;
});
console.log(failed.length ? `\nfailed: ${failed.join(', ')}` : '\nevery audit passed');
process.exit(failed.length ? 1 : 0);
