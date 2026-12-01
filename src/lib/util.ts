import optionsStorage from './storage/options';
import pino from 'pino';

/**
 * Get the GitHub origin from the options storage.
 */
export async function getGitHubOrigin() {
  const { rootUrl } = await optionsStorage.getValue();
  const { origin } = new URL(rootUrl);

  if (origin === 'https://api.github.com' || origin === 'https://github.com') {
    return 'https://github.com';
  }

  return origin;
}

/**
 * Get the GitHub API URL based on origin.
 */
export function getApiUrl(origin: string) {
  const { origin: o } = new URL(origin);
  if (o === 'https://api.github.com' || o === 'https://github.com') {
    return 'https://api.github.com';
  }

  return `${o}/api/v3`;
}

/**
 * Check if the current browser is Chrome.
 */
export function isChrome() {
  return navigator.userAgent.includes('Chrome');
}

/**
 * Parses a GitHub repository full name into owner and repository
 */
export function parseRepoFullName(fullName: string) {
  const [, owner, repository] = fullName.match(/^([^/]*)(?:\/(.*))?/) || [];
  return { owner, repository };
}

export const logger = pino({
  browser: {
    disabled: !process.env.NODE_ENV || process.env.NODE_ENV === 'prod',
    asObject: true,
  },
});

/**
 * format: YYYY-MM-DDTHH:MM:SSZ
 * need to remove milisecond
 */
export function getISO8601String(date: Date) {
  return date.toISOString().split('.')[0] + 'Z';
}

const toMinutes = (hhmm: string) => {
  const [h, m] = (hhmm || '0:0').split(':').map((n) => parseInt(n, 10) || 0);
  return h * 60 + m;
};

/**
 * Whether `now` falls inside a quiet-hours window. Handles windows that wrap
 * past midnight (e.g. 22:00 -> 08:00).
 */
export function isWithinQuietHours(quiet: { enabled: boolean; start: string; end: string } | undefined, now = new Date()) {
  if (!quiet?.enabled) return false;
  const start = toMinutes(quiet.start);
  const end = toMinutes(quiet.end);
  const cur = now.getHours() * 60 + now.getMinutes();
  if (start === end) return false;
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}

/**
 * Compact relative time, e.g. "just now", "5m ago", "3h ago", "2d ago".
 */
export function timeAgo(ts: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
}

/**
 * Match `text` against a user pattern. `/regex/flags` is treated as a regular
 * expression; anything else is a case-sensitive substring (the original behavior).
 * Returns the matched text, or '' when there is no match.
 */
export function matchPattern(text: string, pattern: string): string {
  const re = pattern.match(/^\/(.+)\/([gimsuy]*)$/);
  if (re) {
    try {
      const m = text.match(new RegExp(re[1], re[2].replace('g', '')));
      return m ? m[0] || pattern : '';
    } catch {
      return '';
    }
  }
  return text.includes(pattern) ? pattern : '';
}
