/**
 * Api module has the main functions that will be used by the extension entrypoints,
 * it accesses storages and integrate functions in `services-github/` and `services-ext/`.
 */

import { debounce } from 'lodash';

import { getOptions } from './storage/options';
import customNotifications, { saveNotifyItemByRepo, getUnreadInfo, NotifyItemV1 } from './storage/customNotifications';
import customNotificationSettings, { RepoSettingV1 } from './storage/customNotificationSettings';
import commitWatermarks from './storage/commitWatermarks';
import releaseWatermarks from './storage/releaseWatermarks';
import {
  fetchIssueEventsByRepo,
  fetchLatestCommits,
  fetchLatestReleases,
  fetchNIssueComments,
  fetchNIssues,
  OctokitIssueEvent,
} from './services-github';
import { renderCount, renderError } from './services-ext/badge';
import { queryPermission, showNotifications } from './services-ext';
import { dispatchToIntegrations } from './services-ext/integrations';
import { getGitHubOrigin, getISO8601String, isWithinQuietHours, logger, matchPattern } from './util';

type Repos = Record<string, RepoSettingV1>;

/** Issue-event types handled through the generic user/state matchers below */
const STATE_EVENTS = new Set(['closed', 'reopened', 'merged']);

// Poll data loop
export const startPollData = async () => {
  logger.info('[background] Starting poll data loop');
  await browser.alarms.clearAll();
  fetchAndUpdate();
};

// Prevents the popup fallback and the alarm from running two overlapping polls
let fetchInFlight: Promise<void> | null = null;

/**
 * Call github api to get events data, process them to notifications, and store them in storage.
 * Willed be used in background entrypoint to periodically poll data.
 *
 * IMPT: this function may take some time if there are too many events to process.
 *
 * Rate Limit: Github public 5000/hour, Github Enterprise 15000/hour
 * Assume 30 repos, 30 * 2 * 30 = 1800 events per hour, so it should be safe.
 */
export const fetchAndUpdate = async () => {
  if (fetchInFlight) return fetchInFlight;
  fetchInFlight = doFetchAndUpdate().finally(() => {
    fetchInFlight = null;
  });
  return fetchInFlight;
};

const doFetchAndUpdate = async () => {
  logger.info('[api] Fetching and updating data');
  try {
    const newUpdatedAt = Date.now();
    const { lastFetched } = await customNotifications.getValue();
    const lastFetchedISO = getISO8601String(new Date(lastFetched));
    const idsBefore = new Set((await getUnreadInfo()).allItems.map((i) => i.id));

    const { repos: allRepos } = await customNotificationSettings.getValue();
    // paused repos keep their settings but are not polled
    const repos: Repos = Object.fromEntries(Object.entries(allRepos).filter(([, s]) => !s.muted));
    const newEvents: any[] = [];
    let authFailed: Error | null = null;

    // Commits and releases are tracked by seen IDs, separately from the time-based issue events below
    await checkNewCommits(repos);
    await checkNewReleases(repos);

    for (const [repoFullName, repoSetting] of Object.entries(repos)) {
      try {
        await collectRepoEvents(repoFullName, repoSetting, lastFetched, lastFetchedISO, newUpdatedAt, newEvents);
      } catch (error: any) {
        // One bad repo (renamed, no access, ...) must not stop the others or the poll loop
        logger.error({ repoFullName, error }, '[api] Failed to fetch repo events');
        if (error?.status === 401) authFailed = error;
      }
    }

    // Process newEvents array to NotifyItems
    for (const event of newEvents) {
      // skip if event is earlier than lastFetched
      if (lastFetched && new Date(event.created_at).getTime() < lastFetched) {
        continue;
      }
      // process new event
      switch (event.event) {
        case 'custom-commented':
          await onCustomCommented(event);
          break;
        case 'labeled':
          await onLabeled(event);
          break;
        case 'mentioned':
          await onMentioned(event);
          break;
        case 'assigned':
        case 'review_requested':
          await onUserTargeted(event);
          break;
        default:
          if (STATE_EVENTS.has(event.event)) await onStateChanged(event);
          break;
      }
    }

    // Log the storage after update
    logger.info({ storage: await customNotifications.getValue() }, '[api] customNotifications storage after update');

    const { items } = await getUnreadInfo();
    const freshItems = items.filter((i) => !idsBefore.has(i.id));

    // Update extension icon badge, play a sound, desktop + third-party notifications
    await updateCount(freshItems);

    if (authFailed) renderError(new Error('client error'));

    // update lastFetched time
    await customNotifications.setValue({
      ...(await customNotifications.getValue()),
      lastFetched: newUpdatedAt,
    });
  } catch (error: any) {
    logger.error({ error }, '[api] fetchAndUpdate failed');
    renderError(
      new Error(
        error?.status === 401
          ? 'client error'
          : error?.message?.includes('not initialized')
            ? 'missing token'
            : 'default'
      )
    );
  } finally {
    // always schedule next fetch, even after an error, so polling never silently stops
    await scheduleNextFetch();
  }
};

const collectRepoEvents = async (
  repoFullName: string,
  repoSetting: RepoSettingV1,
  lastFetched: number,
  lastFetchedISO: string,
  newUpdatedAt: number,
  newEvents: any[]
) => {
  const { labeled, mentioned, customCommented } = repoSetting;

  // Comments are special, cannot use issue events APIs, need to use issue comments API.
  // Comments also include issue description for easier user settings, so send 2 request per repo.
  if (customCommented?.length) {
    let comments = [];
    let newIssues = [];
    if (!lastFetched || newUpdatedAt - lastFetched > 3 * 60 * 60 * 1000) {
      // fetch more issue comments if lastFetched is not set or when lastFetched is > 3 hours ago
      comments = await fetchNIssueComments(repoFullName, undefined, 60);
      // fetch issue descriptions
      newIssues = await fetchNIssues(repoFullName, undefined, 20);
    } else {
      // otherwise, fetch based on lastFetched time
      comments = await fetchNIssueComments(repoFullName, lastFetchedISO, 30);
      // fetch issue descriptions
      newIssues = await fetchNIssues(repoFullName, lastFetchedISO, 10);
    }
    logger.info(
      { lastFetchedISO, repo: repoFullName, comments },
      `[api] Comments fetched for (since=${lastFetchedISO})`
    );

    for (const comment of comments) {
      const { updated_at, body, html_url, user } = comment;
      // "html_url": "https://github.com/octocat/Hello-World/issues/1347#issuecomment-1",
      const issueNumber = html_url.match(/\/(issues|pull)\/(\d+)#issuecomment/)?.[2];
      newEvents.push({
        id: comment.id,
        event: 'custom-commented',
        repoFullName,
        issueNumber,
        link: html_url,
        body,
        user: user?.login,
        updated_at,
        filter: { match: customCommented },
      });
    }
    for (const issue of newIssues) {
      const { updated_at, html_url, number, title } = issue;
      newEvents.push({
        id: issue.id,
        event: 'custom-commented',
        repoFullName,
        issueNumber: number,
        issueTitle: title,
        link: html_url,
        body: issue.body || '',
        user: issue.user?.login || 'unknown',
        updated_at,
        filter: { match: customCommented },
      });
    }
  }

  const wantsIssueEvents =
    labeled?.length ||
    mentioned?.length ||
    repoSetting.assigned?.length ||
    repoSetting.reviewRequested?.length ||
    repoSetting.stateChanges?.length;

  // issue events API handling
  // NOTE: issue events endpoint does not provide a `since` param, so get latest 40 and dedup before adding to strage.
  if (wantsIssueEvents) {
    const events = await fetchIssueEventsByRepo(repoFullName);
    logger.info({ repoFullName, events }, '[api] Latest Issue Events fetched');
    for (const event of events) {
      const match =
        event.event === 'labeled'
          ? labeled
          : event.event === 'mentioned'
            ? mentioned
            : event.event === 'assigned'
              ? repoSetting.assigned
              : event.event === 'review_requested'
                ? repoSetting.reviewRequested
                : STATE_EVENTS.has(event.event)
                  ? repoSetting.stateChanges
                  : [];
      newEvents.push({
        ...event,
        repoFullName,
        issueNumber: event?.issue?.number,
        issueTitle: event?.issue?.title,
        filter: { match: match || [] },
      });
    }
  }
};

/**
 * For each repo with `commits` enabled, notify about commits not seen before.
 * The first check after enabling only records the current commits (no flood of old ones).
 */
const checkNewCommits = async (repos: Repos) => {
  const watermarks = { ...(await commitWatermarks.getValue()) };

  // forget repos that were removed or had commits turned off, so re-enabling starts fresh
  for (const repoFullName of Object.keys(watermarks)) {
    if (!repos[repoFullName]?.commits) delete watermarks[repoFullName];
  }

  for (const [repoFullName, repoSetting] of Object.entries(repos)) {
    if (!repoSetting.commits) continue;
    try {
      const commits = await fetchLatestCommits(repoFullName, 20);
      const seen = watermarks[repoFullName];
      logger.info({ repoFullName, commits, seen }, '[api] Latest commits fetched');

      if (seen) {
        const seenSet = new Set(seen);
        // oldest first, so notifications come in commit order
        const newCommits = commits.filter((c) => !seenSet.has(c.sha)).reverse();
        for (const c of newCommits) {
          const author = c.author?.login || c.commit.author?.name || 'someone';
          const message = (c.commit.message || '').split('\n')[0];
          await saveNotifyItemByRepo(repoFullName, {
            id: `commit-${c.sha}`,
            eventType: 'commit',
            reason: `@${author} pushed: "${message.length > 40 ? message.slice(0, 40) + '...' : message}"`,
            // use detection time: the commit date can be older than the last fetch for a late push
            createdAt: Date.now(),
            repoName: repoFullName,
            link: c.html_url,
            issue: { number: 0, title: message },
            commitSha: c.sha,
          });
        }
      }

      const merged = [...commits.map((c) => c.sha), ...(seen || [])];
      watermarks[repoFullName] = [...new Set(merged)].slice(0, 100);
    } catch (error) {
      // e.g. empty repo (409) or no access; don't break the poll loop
      logger.error({ repoFullName, error }, '[api] Failed to fetch commits');
    }
  }

  await commitWatermarks.setValue(watermarks);
};

/**
 * For each repo with `releases` enabled, notify about releases not seen before.
 * Like commits, the first check only records what exists.
 */
const checkNewReleases = async (repos: Repos) => {
  const watermarks = { ...(await releaseWatermarks.getValue()) };
  for (const repoFullName of Object.keys(watermarks)) {
    if (!repos[repoFullName]?.releases) delete watermarks[repoFullName];
  }

  for (const [repoFullName, repoSetting] of Object.entries(repos)) {
    if (!repoSetting.releases) continue;
    try {
      const releases = await fetchLatestReleases(repoFullName, 10);
      const seen = watermarks[repoFullName];
      if (seen) {
        const seenSet = new Set(seen);
        for (const r of releases.filter((r) => !seenSet.has(r.id)).reverse()) {
          const name = r.name || r.tag_name;
          await saveNotifyItemByRepo(repoFullName, {
            id: `release-${r.id}`,
            eventType: 'release',
            reason: `${r.author?.login ? '@' + r.author.login + ' published' : 'Published'} ${r.prerelease ? 'pre-release' : 'release'} ${r.tag_name}`,
            createdAt: Date.now(),
            repoName: repoFullName,
            link: r.html_url,
            issue: { number: 0, title: name },
          });
        }
      }
      watermarks[repoFullName] = [...new Set([...releases.map((r) => r.id), ...(seen || [])])].slice(0, 50);
    } catch (error) {
      logger.error({ repoFullName, error }, '[api] Failed to fetch releases');
    }
  }

  await releaseWatermarks.setValue(watermarks);
};

const scheduleNextFetch = async () => {
  const { pollSeconds } = await getOptions();
  await browser.alarms.clearAll();
  browser.alarms.create('fetch-data', { delayInMinutes: pollSeconds / 60 });
  logger.info(`[api] Next fetch scheduled in ${pollSeconds} seconds`);
};

/**
 * Whether local alerts (sound + desktop popups) are currently muted by quiet hours or snooze.
 */
export const isQuietNow = async () => {
  const { quietHours, snoozeUntil } = await getOptions();
  return (snoozeUntil && snoozeUntil > Date.now()) || isWithinQuietHours(quietHours);
};

/**
 * Update count on badge also trigger notification sound, desktop notification and
 * third-party integrations for items that are new in this poll.
 */
const updateCount = async (freshItems: NotifyItemV1[]) => {
  const { unReadCount, hasUpdatesAfterLastFetchedTime, items } = await getUnreadInfo();
  logger.info({ unReadCount, hasUpdatesAfterLastFetchedTime, freshItems }, '[api] Update count');

  renderCount(unReadCount);

  const options = await getOptions();
  const quiet = await isQuietNow();

  if (unReadCount && hasUpdatesAfterLastFetchedTime && !quiet) {
    if (options.playNotifSound) {
      await palySoundDebounced();
    }
    if (options.showDesktopNotif) {
      await showNotifications(items);
    }
  }

  if (freshItems.length && (!quiet || options.integrationsIgnoreQuiet)) {
    await dispatchToIntegrations(freshItems, options.integrations);
  }
};

/**
 * Event Handler for `commented`, process the comment and store it in storage as a customNotification.
 */
export const onCustomCommented = async (event: {
  id: number;
  event: string;
  repoFullName: string;
  issueNumber: string;
  issueTitle?: string;
  filter: { match: string[] };
  link: string;
  body: string;
  user: string;
  updated_at: string;
}) => {
  if (event.event !== 'custom-commented') return;
  logger.info({ event }, '[api] Event: custom commented');

  const { id, event: eventType, repoFullName, issueNumber, link, body, filter, user, updated_at } = event;
  // filter
  const { match } = filter;
  if (!match.length) return;

  let matched = '';

  if (match.includes('*')) {
    matched = body;
  } else {
    for (const m of match) {
      matched = matchPattern(body || '', m);
      if (matched) break;
    }
    if (!matched) return;
  }

  await saveNotifyItemByRepo(repoFullName, {
    id: `issuecomment-${id}`,
    eventType,
    reason: `@${user} commented: "${matched.length > 40 ? matched.slice(0, 40) + '...' : matched}"`,
    createdAt: new Date(updated_at).getTime(),
    repoName: repoFullName,
    link: link,
    issue: {
      number: parseInt(issueNumber),
      title: event.issueTitle || 'Issue/PR Number:',
    },
  });
};

/**
 * Event Handler for `labeled`, process the label and store it in storage as a customNotification.
 */
export const onLabeled = async (
  event: OctokitIssueEvent & {
    repoFullName: string;
    issueNumber: string;
    issueTitle: string;
    filter: { match: string[] };
  }
) => {
  if (event.event !== 'labeled') {
    return;
  }
  logger.info({ event }, '[api] Event: labeled');
  const { actor, id, event: eventType, repoFullName, issueNumber, issueTitle, filter, created_at } = event;

  // filter
  const { match } = filter;
  if (!match.length) return;
  let matched = '';
  for (const m of match) {
    if (event.label?.name?.toLowerCase() === m.toLowerCase()) {
      matched = m;
      break;
    }
  }
  if (!matched) return;

  const origin = await getGitHubOrigin();

  await saveNotifyItemByRepo(repoFullName, {
    id: `issueevent-${id}`,
    eventType,
    reason: `${actor?.login ? '@' + actor?.login + ' added' : 'Added'} label: "${matched}"`,
    // since label only has created_at, use it as createdAt
    createdAt: new Date(created_at).getTime(),
    repoName: repoFullName,
    link: `${origin}/${repoFullName}/issues/${issueNumber}`,
    issue: {
      number: parseInt(issueNumber),
      title: issueTitle,
    },
  });
};

/**
 * Event Handler for `mentioned`, process the mention and store it in storage as a customNotification.
 */
export const onMentioned = async (
  event: OctokitIssueEvent & {
    repoFullName: string;
    issueNumber: string;
    issueTitle: string;
    filter: { match: string[] };
  }
) => {
  if (event.event !== 'mentioned') {
    return;
  }
  logger.info({ event }, '[api] Event: mentioned');

  const { event: eventType, repoFullName, issueNumber, issueTitle, filter, id, created_at } = event;
  // filter

  const { match } = filter;
  if (!match.length) return;
  let matched = '';
  for (const m of match) {
    // for `mentioned` events, the actor is the user who was mentioned
    if (event.actor?.login?.toLowerCase() === m.toLowerCase()) {
      matched = m;
      break;
    }
  }
  if (!matched) return;

  const origin = await getGitHubOrigin();

  await saveNotifyItemByRepo(repoFullName, {
    id: `issueevent-${id}`,
    eventType,
    reason: `@${matched} was mentioned in the issue`,
    // since label only has created_at, use it as createdAt
    createdAt: new Date(created_at).getTime(),
    repoName: repoFullName,
    link: `${origin}/${repoFullName}/issues/${issueNumber}`,
    issue: {
      number: parseInt(issueNumber),
      title: issueTitle,
    },
  });
};

/**
 * Event Handler for `assigned` and `review_requested`: notify when the target user
 * (assignee / requested reviewer) is in the configured list. `*` matches anyone.
 */
export const onUserTargeted = async (event: any) => {
  const { event: eventType, repoFullName, issueNumber, issueTitle, filter, id, created_at, actor } = event;
  const match: string[] = filter?.match || [];
  if (!match.length) return;

  const target: string | undefined =
    eventType === 'assigned' ? event.assignee?.login : event.requested_reviewer?.login || event.requested_team?.slug;
  if (!target) return;
  const hit = match.find((m) => m === '*' || m.toLowerCase() === target.toLowerCase());
  if (!hit) return;

  const origin = await getGitHubOrigin();
  const by = actor?.login ? ` by @${actor.login}` : '';
  await saveNotifyItemByRepo(repoFullName, {
    id: `issueevent-${id}`,
    eventType,
    reason: eventType === 'assigned' ? `@${target} was assigned${by}` : `Review requested from @${target}${by}`,
    createdAt: new Date(created_at).getTime(),
    repoName: repoFullName,
    link: `${origin}/${repoFullName}/${eventType === 'review_requested' ? 'pull' : 'issues'}/${issueNumber}`,
    issue: { number: parseInt(issueNumber), title: issueTitle },
  });
};

/**
 * Event Handler for `closed`, `reopened` and `merged`.
 */
export const onStateChanged = async (event: any) => {
  const { event: eventType, repoFullName, issueNumber, issueTitle, filter, id, created_at, actor } = event;
  const match: string[] = filter?.match || [];
  if (!match.includes(eventType)) return;

  const origin = await getGitHubOrigin();
  const isPr = !!event.issue?.pull_request || eventType === 'merged';
  await saveNotifyItemByRepo(repoFullName, {
    id: `issueevent-${id}`,
    eventType,
    reason: `${isPr ? 'PR' : 'Issue'} ${eventType}${actor?.login ? ` by @${actor.login}` : ''}`,
    createdAt: new Date(created_at).getTime(),
    repoName: repoFullName,
    link: `${origin}/${repoFullName}/${isPr ? 'pull' : 'issues'}/${issueNumber}`,
    issue: { number: parseInt(issueNumber), title: issueTitle },
  });
};

/**
 * Plays audio files from extension service workers
 *
 * @param source - path of the audio file
 * @param volume - volume of the playback
 */
export async function playSound(source = 'bell.ogg', volume = 1) {
  if (await queryPermission('offscreen')) {
    await createOffscreen();
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      await browser.runtime.sendMessage({ play: { source, volume } });
    } catch {
      // not critical, ignore
    }
  }
}

const palySoundDebounced = debounce(playSound, 600);

// Create the offscreen document if it doesn't already exist
async function createOffscreen() {
  // @ts-ignore
  if (await browser.offscreen.hasDocument()) return;
  try {
    // @ts-ignore
    await browser.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'sound for notifications',
    });
  } catch {
    // not critical, ignore
  }
}
