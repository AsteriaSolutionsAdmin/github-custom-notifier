import { getOctokit } from '../octokit';

/**
 * Get the latest N published releases, newest first.
 */
export async function fetchLatestReleases(repoFullName: string, n: number = 10) {
  const octokit = await getOctokit();
  const { data } = await octokit.request('GET /repos/{owner}/{repo}/releases', {
    owner: repoFullName.split('/')[0],
    repo: repoFullName.split('/')[1],
    per_page: n,
  });
  return data.filter((r) => !r.draft);
}

/**
 * Current user + core rate limit, used by the options page "Test connection" button.
 */
export async function fetchConnectionInfo() {
  const octokit = await getOctokit();
  const [{ data: user }, { data: rate }] = await Promise.all([
    octokit.request('GET /user'),
    octokit.request('GET /rate_limit').catch(() => ({ data: null as any })),
  ]);
  return { login: user.login, core: rate?.resources?.core as { limit: number; remaining: number; reset: number } | undefined };
}
