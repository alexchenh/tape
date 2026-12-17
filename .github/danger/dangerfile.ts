import { danger, fail, schedule, warn } from 'danger';
import { checkPullRequest } from './rules.ts';

schedule(async () => {
  const pr = danger.github.pr;
  const { owner, repo } = danger.github.thisPR;
  const comments = await danger.github.api.paginate(danger.github.api.issues.listComments, { owner, repo, issue_number: pr.number, per_page: 100 });
  const { fails, warns } = checkPullRequest({
    title: pr.title,
    body: pr.body,
    draft: pr.draft === true,
    created: danger.git.created_files,
    modified: danger.git.modified_files,
    deleted: danger.git.deleted_files,
    comments: comments.map((comment) => comment.body ?? '')
  });
  for (const message of fails) fail(message);
  for (const message of warns) warn(message);
});
