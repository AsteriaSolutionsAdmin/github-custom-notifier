import { getOctokit } from '../octokit';

/**
 * Get the latest N commits on the repo's default branch, newest first.
 */
export async function fetchLatestCommits(repoFullName: string, n: number = 20) {
  const octokit = await getOctokit();
  const { data } = await octokit.request('GET /repos/{owner}/{repo}/commits', {
    owner: repoFullName.split('/')[0],
    repo: repoFullName.split('/')[1],
    per_page: n,
  });
  return data;
}
