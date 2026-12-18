import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPullRequest, formatFindingsSummary, type PullRequest } from './rules.ts';

const ok: PullRequest = { title: 'fix(dashboard): wrap the chart legend', body: '## Summary\nx\n\n## Verification\n- pnpm check passes', draft: false, created: [], modified: ['apps/worker/src/index.ts'], deleted: [], comments: [] };
const check = (patch: Partial<PullRequest>) => checkPullRequest({ ...ok, ...patch });

test('a conforming pull request passes clean', () => {
  assert.deepEqual(check({}), { fails: [], warns: [] });
});

test('the title must be type(scope): subject', () => {
  assert.equal(check({ title: 'Fix the legend' }).fails.length, 1);
  assert.equal(check({ title: 'fix: no scope is fine' }).fails.length, 0);
  assert.equal(check({ title: 'feat(audit)!: breaking' }).fails.length, 0);
  assert.equal(check({ title: 'fix(Dashboard): capital' }).fails.length, 1);
});

test('drafts and missing Verification sections fail', () => {
  assert.equal(check({ draft: true }).fails.length, 1);
  assert.equal(check({ body: '## Summary\nonly this' }).fails.length, 1);
  assert.equal(check({ body: null }).fails.length, 1);
  assert.equal(check({ body: '### Verification\nok' }).fails.length, 0);
});

test('UI changes without an attached image get a warning, not a failure; generated shadcn files are exempt', () => {
  const ui = { modified: ['apps/dashboard/src/App.tsx'] };
  assert.equal(check(ui).fails.length, 0);
  assert.equal(check(ui).warns.length, 1);
  assert.equal(check({ ...ui, body: ok.body + '\n![Legend](https://github.com/user-attachments/assets/abc)' }).warns.length, 0);
  assert.equal(check({ ...ui, comments: ['Screens: https://github.com/user-attachments/assets/abc'] }).warns.length, 0);
  assert.equal(check({ modified: ['apps/dashboard/src/components/ui/select.tsx'] }).warns.length, 0);
  assert.equal(check({ modified: ['apps/dashboard/src/lib/overview.ts'] }).fails.length, 0);
});

test('screenshots are not committed, except approved static images', () => {
  assert.equal(check({ created: ['shot.png'] }).fails.length, 1);
  assert.equal(check({ created: ['apps/dashboard/public/logo.png'] }).fails.length, 0);
  assert.equal(check({ created: ['docs/og.png'] }).fails.length, 0);
  assert.equal(check({ created: ['.claude/skills/record-demo/assets/wallpaper.png'] }).fails.length, 0);
  assert.equal(check({ created: ['.claude/skills/record-demo/assets/capture.png'] }).fails.length, 1);
});

test('applied migrations are never edited or deleted, and a new one asks for how it was tested', () => {
  assert.equal(check({ modified: ['apps/worker/migrations/0014_event_city.sql'] }).fails.length, 1);
  assert.equal(check({ deleted: ['apps/worker/migrations/0014_event_city.sql'] }).fails.length, 1);
  const added = check({ created: ['apps/worker/migrations/0016_x.sql'] });
  assert.deepEqual([added.fails.length, added.warns.length], [0, 1]);
  assert.equal(check({ created: ['apps/worker/migrations/0016_x.sql'], body: ok.body + '\nTested the migration on a local copy.' }).warns.length, 0);
});

test('a long description is a warning', () => {
  assert.equal(check({ body: ok.body + '\n'.repeat(45) }).warns.length, 1);
});

test('the job summary lists failures and warnings, or reports no findings', () => {
  assert.equal(formatFindingsSummary({ fails: [], warns: [] }), '## Danger findings\n\nNo findings.');
  assert.equal(formatFindingsSummary({ fails: ['Bad title'], warns: ['No screenshots'] }), '## Danger findings\n\n### Failures\n- Bad title\n\n### Warnings\n- No screenshots');
});
