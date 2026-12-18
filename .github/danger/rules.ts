/**
 * The pull request rules from AGENTS.md that a compiler or linter cannot see. Pure on purpose: dangerfile.ts feeds it the
 * PR as data and reports what it returns, and rules.test.ts runs it on made-up PRs.
 */
export const TITLE = /^(feat|fix|chore|refactor|docs|test|perf|ci|build|style|revert)(\([a-z0-9][a-z0-9-]*\))?!?: \S.*$/;
const UI_FILE = /^apps\/dashboard\/src\/.+\.(tsx|css)$/;
const GENERATED_UI = /^apps\/dashboard\/src\/components\/ui\//;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp)$/i;
const IMAGE_ALLOWED_DIRS = /^(apps\/dashboard\/public|docs)\//;
const IMAGE_ALLOWED_FILES = new Set(['.claude/skills/record-demo/assets/wallpaper.png']);
const ATTACHED_IMAGE = /user-attachments\/assets|!\[[^\]]*\]\(|<img\b/i;
const LONG_BODY_LINES = 40;

export type PullRequest = {
  title: string;
  body: string | null;
  draft: boolean;
  created: string[];
  modified: string[];
  deleted: string[];
  /** The bodies of the PR's conversation comments. Evidence may live there when the description would pass 40 lines. */
  comments: string[];
};

export function checkPullRequest(pr: PullRequest): { fails: string[]; warns: string[] } {
  const fails: string[] = [], warns: string[] = [];
  const body = pr.body ?? '';
  const changed = [...pr.created, ...pr.modified];

  if (!TITLE.test(pr.title)) fails.push('The title must look like `type(scope): subject`, for example `fix(dashboard): wrap the chart legend`.');
  if (pr.draft) fails.push('Open the pull request ready for review, not as a draft.');
  if (!/^#{1,6}\s*Verification\b/im.test(body)) fails.push('The description needs a `Verification` section: the commands you ran and their results, what you checked by hand, and what you did not check.');

  const uiChanged = changed.filter((file) => UI_FILE.test(file) && !GENERATED_UI.test(file));
  if (uiChanged.length > 0 && ![body, ...pr.comments].some((text) => ATTACHED_IMAGE.test(text))) {
    warns.push(`This changes the UI (${uiChanged[0]}${uiChanged.length > 1 ? ` and ${uiChanged.length - 1} more` : ''}) but has no screenshots. They help reviewers, so consider attaching them with \`gh pr create --attach\` or \`gh pr comment --attach\`.`);
  }

  const committedImages = pr.created.filter((file) => IMAGE_FILE.test(file) && !IMAGE_ALLOWED_DIRS.test(file) && !IMAGE_ALLOWED_FILES.has(file));
  if (committedImages.length > 0) fails.push(`Do not commit screenshots to the repo (${committedImages.join(', ')}). Attach them with \`gh --attach\` instead.`);

  const migrations = changed.filter((file) => /^apps\/worker\/migrations\/.+\.sql$/.test(file));
  if (migrations.length > 0 && !/migrat/i.test(body)) warns.push(`This adds or changes a D1 migration (${migrations.join(', ')}). CI applies it to production on merge, so say in the description how you tested it.`);
  const edited = pr.modified.filter((file) => /^apps\/worker\/migrations\/.+\.sql$/.test(file));
  if (edited.length > 0 || pr.deleted.some((file) => /^apps\/worker\/migrations\//.test(file))) fails.push(`Applied migrations are never edited or deleted (${[...edited, ...pr.deleted.filter((file) => /^apps\/worker\/migrations\//.test(file))].join(', ')}). Add a new migration instead.`);

  if (body.split('\n').length > LONG_BODY_LINES) warns.push(`The description is over ${LONG_BODY_LINES} lines. Move screenshots and long logs to a PR comment (\`gh pr comment --attach\`) and link to it.`);
  return { fails, warns };
}

export function formatFindingsSummary(findings: { fails: string[]; warns: string[] }): string {
  const sections = ['## Danger findings'];
  if (findings.fails.length > 0) sections.push(`### Failures\n${findings.fails.map((message) => `- ${message}`).join('\n')}`);
  if (findings.warns.length > 0) sections.push(`### Warnings\n${findings.warns.map((message) => `- ${message}`).join('\n')}`);
  if (findings.fails.length === 0 && findings.warns.length === 0) sections.push('No findings.');
  return sections.join('\n\n');
}
