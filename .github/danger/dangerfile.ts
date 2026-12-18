import { danger, fail, schedule, warn } from 'danger';
import { readCommentBodies } from './comments.ts';
import { checkPullRequest, formatFindingsSummary } from './rules.ts';

schedule(async () => {
  const textOnly = process.env.DANGER_TEXT_ONLY === 'true';
  const pr = danger.github.pr;
  const { owner, repo } = danger.github.thisPR;
  const comments = await readCommentBodies(
    () => danger.github.api.paginate(danger.github.api.issues.listComments, { owner, repo, issue_number: pr.number, per_page: 100 }),
    textOnly
  );
  const { fails, warns } = checkPullRequest({
    title: pr.title,
    body: pr.body,
    draft: pr.draft === true,
    created: danger.git.created_files,
    modified: danger.git.modified_files,
    deleted: danger.git.deleted_files,
    comments
  });
  if (textOnly && process.env.GITHUB_STEP_SUMMARY) danger.github.setSummaryMarkdown(formatFindingsSummary({ fails, warns }));
  for (const message of fails) fail(message);
  for (const message of warns) warn(message);
});
