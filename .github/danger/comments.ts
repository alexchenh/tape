type PullRequestComment = { body?: string | null };

export async function readCommentBodies(
  readComments: () => Promise<PullRequestComment[]>,
  allowUnavailable: boolean,
  onUnavailable: () => void = () => console.warn('Could not read pull request comments; continuing without comment evidence.')
): Promise<string[]> {
  try {
    return (await readComments()).map((comment) => comment.body ?? '');
  } catch (error) {
    if (!allowUnavailable) throw error;
    onUnavailable();
    return [];
  }
}
