/**
 * Generates docs/FEATURES.docx, the feature guide for GitHub Custom Notifier.
 *
 *   pnpm run docs    (or: node docs/build-features-doc.cjs)
 *
 * To document a new feature: add an entry to FEATURES (and CHANGELOG), then re-run.
 */
const fs = require('fs');
const path = require('path');
const {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  ShadingType,
  BorderStyle,
  LevelFormat,
  AlignmentType,
  TableOfContents,
  Footer,
  PageNumber,
  PageBreak,
} = require('docx');

const VERSION = '0.1.3';
const UPDATED = '2026-11-28';
const ACCENT = '2F5597';
const FONT = 'Arial';

// ───────────────────────────── Content ─────────────────────────────

/** Each feature: what it does, how to use it, and how it works (for maintainers). */
const FEATURES = [
  {
    group: 'Reliability',
    items: [
      {
        name: 'Polling no longer stops after an error',
        what: 'Previously, one failing repository (renamed, deleted, no access) threw an error that skipped scheduling the next poll, so the extension silently stopped checking every repo. Each repo is now isolated, and the next poll is always scheduled.',
        how: 'Nothing to configure.',
        tech: 'src/lib/api.ts: per-repo try/catch in doFetchAndUpdate(); scheduleNextFetch() runs in a finally block. A guard (fetchInFlight) prevents two overlapping polls.',
      },
      {
        name: 'Error badge for bad tokens',
        what: 'When GitHub rejects the token (HTTP 401), the toolbar badge turns red with "!" and its tooltip explains the problem, instead of quietly showing nothing.',
        how: 'Fix the token in Options; the badge clears on the next successful poll.',
        tech: 'renderError() from services-ext/badge.ts, called from api.ts.',
      },
      {
        name: 'Single poller',
        what: 'Opening the popup used to start a second poll in the popup itself, which could send duplicate alerts. The popup now asks the background worker to poll.',
        how: 'Nothing to configure.',
        tech: "Popup sends { type: 'poll' }; background.ts handles it. Options changes re-poll only when the token, URL or interval changes.",
      },
      {
        name: 'Mentioned reason text fixed',
        what: 'The "mentioned" notification printed the whole list of watched users. It now names the user who was mentioned, and the comparison is case-insensitive.',
        how: 'Nothing to configure.',
        tech: 'onMentioned() in api.ts.',
      },
    ],
  },
  {
    group: 'New notification triggers (per repository)',
    items: [
      {
        name: 'Assigned',
        what: 'Notify when an issue or PR is assigned to one of the listed users.',
        how: 'Popup → Settings → open a repo → Assigned. Type a login, or * for anyone.',
        tech: "GitHub issue event 'assigned' (assignee.login). Handler: onUserTargeted().",
      },
      {
        name: 'Review requested',
        what: 'Notify when a pull-request review is requested from one of the listed users or team slugs.',
        how: 'Settings → Review req. Type your login (or * for every request).',
        tech: "Issue event 'review_requested' (requested_reviewer.login or requested_team.slug).",
      },
      {
        name: 'State changes: closed / reopened / merged',
        what: 'Notify when issues or PRs in the repo are closed, reopened or merged.',
        how: 'Settings → State. Pick any of closed, reopened, merged.',
        tech: 'Issue events closed/reopened/merged. Handler: onStateChanged().',
      },
      {
        name: 'Releases',
        what: 'Notify when a new release or pre-release is published. The first check only records existing releases, so enabling it never floods you.',
        how: 'Settings → Releases toggle.',
        tech: 'GET /repos/{o}/{r}/releases; seen IDs kept in storage key local:releaseWatermarks (same design as commits).',
      },
      {
        name: 'Commits (default branch)',
        what: 'Notify on every new commit pushed to the default branch, tracked by commit SHA so late pushes are never missed.',
        how: 'Settings → Commits toggle.',
        tech: 'GET /repos/{o}/{r}/commits; seen SHAs in local:commitWatermarks.',
      },
      {
        name: 'Regex keyword matching',
        what: 'Comment/description keywords can now be regular expressions, so one rule can catch many phrasings or match regardless of case.',
        how: 'In Commented, enter /pattern/flags, for example /crash|panic|segfault/i. Plain text still works as a case-sensitive substring, and * matches everything.',
        tech: 'matchPattern() in src/lib/util.ts. An invalid regex simply never matches.',
      },
      {
        name: 'Pause a repository',
        what: 'Temporarily stop polling a repo without deleting its rules. Paused repos show a "Paused" chip; others show how many rules are active.',
        how: 'Settings → open a repo → Pause repo.',
        tech: 'RepoSettingV1.muted; filtered out at the start of each poll.',
      },
    ],
  },
  {
    group: 'Noise control',
    items: [
      {
        name: 'Quiet hours',
        what: 'Mute sound and desktop pop-ups during a daily window (for example 22:00 to 08:00, which wraps past midnight). The inbox and badge keep updating.',
        how: 'Options → Notifications → Quiet hours.',
        tech: 'isWithinQuietHours() in util.ts; checked in updateCount().',
      },
      {
        name: 'Snooze',
        what: 'One-click snooze for 1 hour, 4 hours, or until 8:00 tomorrow. A banner shows the snooze, with a Resume button.',
        how: 'Popup → Updates → Snooze.',
        tech: 'options.snoozeUntil timestamp.',
      },
      {
        name: 'Telegram during quiet time',
        what: 'Choose whether Telegram keeps receiving messages while local alerts are muted.',
        how: 'Options → Integrations → "Keep forwarding during quiet hours / snooze" (on by default).',
        tech: 'options.integrationsIgnoreQuiet.',
      },
    ],
  },
  {
    group: 'Inbox (popup Updates tab)',
    items: [
      {
        name: 'Search and filters',
        what: 'Free-text search across title, repo, reason and number; filter chips per event type with counts; a repo dropdown.',
        how: 'Popup → Updates. Bulk buttons act on the filtered list ("Open shown unread", "Mark shown read").',
        tech: 'src/entrypoints/popup/components/Updates.tsx.',
      },
      {
        name: 'Read items stay in the list',
        what: 'Opening a notification or clicking Mark read no longer deletes it. It stays in the list, dimmed, with "read 5m ago", and only unread items count on the badge. Read items are kept for 7 days. A line above the list shows how many are unread and read.',
        how: 'Popup → Updates. Each card has Mark read / Mark unread. "Hide read" shows only unread items; "Clear read" removes the read items now. "Mark all read" and "Open all unread" act on unread items only, and the AI digest summarizes only unread ones.',
        tech: 'NotifyItemV1.readAt; setItemsRead(), markItemRead() and removeNotifyItemsByIds() in storage/customNotifications.ts. A poll that sees the same event again keeps its read state; cleared items are remembered for 24 hours so they do not come back.',
      },
      {
        name: 'Poll interval in seconds',
        what: 'The polling interval can be set in seconds or minutes, down to 10 seconds (default 2 minutes). The Options page estimates GitHub API requests per hour for your active repos and warns before you would pass GitHub\'s 5,000/hour limit.',
        how: 'Options → Polling Interval: type a number and choose seconds or minutes, then Save.',
        tech: 'options.pollSeconds (older installs are migrated from the minutes-based interval). Chrome alarms fire at most every 30 seconds for store installs; unpacked installs have no limit. Each poll uses about 5 requests per active repo.',
      },
      {
        name: 'Relative times',
        what: 'Times show as "5m ago" or "3h ago"; hover for the exact date and time.',
        how: 'Automatic.',
        tech: 'timeAgo() in util.ts.',
      },
      {
        name: 'Keyboard shortcut',
        what: 'Open the popup from anywhere in the browser.',
        how: 'Alt+Shift+G. Change it at chrome://extensions/shortcuts.',
        tech: 'manifest commands._execute_action in wxt.config.ts.',
      },
    ],
  },
  {
    group: 'Options page',
    items: [
      {
        name: 'Test connection',
        what: 'Checks the token before saving and shows the signed-in login plus the remaining API quota and its reset time.',
        how: 'Options → API Access → Test connection.',
        tech: 'GET /user and GET /rate_limit with the unsaved token.',
      },
      {
        name: 'Backup and restore',
        what: 'Export all repo rules and options to a JSON file; import them on another browser or machine. Secrets are removed from the export unless you choose to include them, and an import never wipes secrets you already have.',
        how: 'Options → Backup & Restore.',
        tech: 'exportBackup() / importBackup() in src/entrypoints/options/App.tsx.',
      },
      {
        name: 'Token input hidden',
        what: 'The token and every secret field are now password inputs, and fine-grained tokens (github_pat_…) are accepted.',
        how: 'Automatic.',
        tech: '',
      },
    ],
  },
];

/** Third-party integration setup guides. */
const INTEGRATIONS = [
  {
    name: 'Telegram',
    needs: 'A bot token and your chat ID',
    steps: [
      'In Telegram, message @BotFather, send /newbot and follow the prompts. Copy the bot token.',
      'Send any message to your new bot (or add it to a group).',
      'Open https://api.telegram.org/bot<token>/getUpdates in a browser and copy the "chat":{"id": …} value. Group IDs start with -100.',
      'Fill both fields in Options → Integrations → Telegram, enable it, and click Send test, then Save.',
    ],
    format: 'One HTML-formatted message per poll with bold event types and linked titles, up to 10 items (fewer if they would pass Telegram\'s 4,096-character limit) plus "+N more".',
  },
  {
    name: 'AI digest with Google Gemini (free)',
    needs: 'A Google account. No credit card for the free tier.',
    steps: [
      'Open aistudio.google.com/apikey, sign in, click Create API key and copy it (it starts with AIza).',
      'Options → AI Digest: tick Enable, set Provider to Google Gemini, and paste the key.',
      'Leave Model as gemini-flash-latest (an alias Google keeps pointed at the current Flash model), or click Load models to list what your key can use and pick one. gemini-flash-lite-latest has the highest free limits.',
      'Click Save and allow access to generativelanguage.googleapis.com, then click AI digest in the popup.',
      'If you see "free-tier limit reached", wait a minute (per-minute limit) or until the daily reset at midnight Pacific time. Google shows your exact limits in AI Studio.',
    ],
    format: 'Same digest as Claude. Privacy: on the free tier Google may use what you send to improve its products, and humans may review it. That includes issue and PR titles from private repos. Link a billing account to the Google Cloud project if that matters; the paid tier does not use your data that way.',
  },
  {
    name: 'AI digest with Anthropic Claude (paid)',
    needs: 'An Anthropic API key (pay-as-you-go)',
    steps: [
      'Create a key at platform.claude.com → Settings → API keys and add credit to the account.',
      'Options → AI Digest: tick Enable, set Provider to Anthropic Claude, paste the key, pick a model, click Save and allow access to api.anthropic.com.',
      'In the popup, click AI digest. It summarizes the notifications you are currently viewing (filters apply).',
    ],
    format: 'A short Markdown digest: an overview, a "Needs you" list (review requests, assignments, urgent wording) with links, and an FYI section grouped by repo. Default model: Claude Opus 5.5; Sonnet 5.5 and Haiku 5.5 are cheaper options. Notification text is only sent when you click the button.',
  },
];

const PERMISSIONS = [
  ['alarms, storage, offscreen', 'Required (unchanged)', 'Polling schedule, local data, notification sound'],
  ['notifications', 'Optional (unchanged)', 'Desktop pop-ups, asked for when you enable them'],
  ['Host access to api.telegram.org', 'Optional (new)', 'Only if Telegram is enabled; asked for when you save or click Send test'],
  ['Host access to api.anthropic.com', 'Optional (new)', 'Only if the AI digest is enabled with Claude'],
  ['Host access to generativelanguage.googleapis.com', 'Optional (new)', 'Only if the AI digest is enabled with Gemini'],
];

const FILES = [
  ['src/lib/api.ts', 'Poll loop rewritten: error isolation, new triggers, releases, quiet hours, integration dispatch'],
  ['src/lib/services-ext/integrations.ts', 'New. Telegram sender plus test helper; generic so other services can be added later'],
  ['src/lib/services-ai/digest.ts', 'New. AI digest with Gemini (official @google/genai SDK) or Claude (official @anthropic-ai/sdk)'],
  ['src/lib/services-github/releases.ts', 'New. Releases and connection-info API calls'],
  ['src/lib/storage/options.ts', 'New option fields with withDefaults()/getOptions() so older installs upgrade safely'],
  ['src/lib/storage/customNotificationSettings.ts', 'New per-repo fields: assigned, reviewRequested, stateChanges, releases, muted'],
  ['src/lib/storage/releaseWatermarks.ts', 'New. Seen release IDs'],
  ['src/lib/storage/customNotifications.ts', 'removeNotifyItemsByIds() bulk removal'],
  ['src/lib/util.ts', 'matchPattern(), isWithinQuietHours(), timeAgo()'],
  ['src/entrypoints/popup/components/Settings.tsx', 'Data-driven rule rows, toggles, pause, active-rule chips'],
  ['src/entrypoints/popup/components/Updates.tsx', 'Search, filters, bulk actions, snooze, AI digest panel'],
  ['src/entrypoints/options/App.tsx', 'Test connection, quiet hours, integrations, AI, backup and restore'],
  ['src/entrypoints/background.ts', "Handles the 'poll' message; re-polls only on API config changes"],
  ['wxt.config.ts', 'optional_host_permissions, keyboard shortcut'],
];

const TESTING = [
  ['TypeScript (tsc --noEmit)', 'Passes'],
  ['Production build (wxt build, Chrome MV3)', 'Passes; manifest contains the new permissions and shortcut'],
  ['Quiet hours: overnight and daytime windows, boundary minutes', 'Passes'],
  ['Regex matching: case-insensitive, no match, plain substring, invalid regex', 'Passes'],
  ['Telegram message with the network stubbed (12 long items)', 'Passed: sent to api.telegram.org/bot…/sendMessage, stays under the length limit, HTML tags never cut, "+9 more" shown, HTML escaped'],
  ['Read state with an in-memory store', 'Passed: mark read keeps items and lowers the unread count; a re-detected event stays read; mark unread works; read items older than 7 days are pruned; cleared items are not re-added'],
  ['Poll interval migration', 'Passed: old interval 5 (minutes) becomes 300 s; values under 10 s are raised to 10; default is 120 s'],
  ['Old settings that still contain Slack and other removed integrations', 'Passed: dropped on load; Telegram settings kept'],
  ['Gemini digest and model list with the network stubbed', 'Passed: request goes to generativelanguage.googleapis.com with the system prompt, the digest text is returned, embedding/TTS models are filtered out, and 429 shows the free-tier message'],
  ['Telegram and AI digest against the live services', 'Not run (needs your bot token / API key). Use Send test and the AI digest button after setup'],
  ['Manual check in the browser', 'Pending: load .output/chrome-mv3 unpacked and try each feature'],
];

const ROADMAP = [
  ['GitHub Actions failures', 'Notify when a workflow run on the default branch fails (GET /actions/runs?status=failure).'],
  ['Sign in with GitHub (OAuth device flow)', 'Replace pasting a PAT. Needs a GitHub OAuth App client ID that you register.'],
  ['Webhook relay backend', 'Real-time push instead of polling: GitHub repo webhook → a small serverless function → Web Push. Needs a hosted endpoint (e.g. Vercel or Cloudflare Workers).'],
  ['Per-rule routing', 'Send only review requests to Telegram, everything else to the inbox only.'],
  ['Daily email digest', 'Scheduled summary via an email API (e.g. Resend or SendGrid). Needs an API key.'],
  ['Firefox / Edge store builds', 'Verify optional host permissions on Firefox MV3 and publish.'],
];

const CHANGELOG = [
  [
    `0.1.3 · ${UPDATED}`,
    'Read notifications stay in the popup (dimmed) instead of disappearing, with Mark unread, Hide read and Clear read; kept 7 days. Polling interval can be set in seconds (minimum 10) with a rate-limit estimate.',
  ],
  [
    `0.1.2 · ${UPDATED}`,
    'Removed Slack, Discord, Microsoft Teams, ntfy and custom webhook integrations; Telegram is the only one left. Host permissions narrowed from any site to api.telegram.org, generativelanguage.googleapis.com and api.anthropic.com. Telegram messages now drop whole items instead of cutting HTML at the length limit. Old settings and backups that mention removed integrations still load.',
  ],
  [
    `0.1.1 · ${UPDATED}`,
    'AI digest can use Google Gemini (free tier) as well as Claude. Gemini is the default for new setups; existing Claude setups keep Claude. Load models lists the Gemini models your key can use.',
  ],
  [
    `0.1.0 · ${UPDATED}`,
    'New triggers (assigned, review requested, closed/reopened/merged, releases, regex), repo pause, quiet hours, snooze, inbox search/filters/bulk actions, keyboard shortcut, Test connection, backup and restore, third-party integrations, AI digest, polling reliability fixes.',
  ],
  ['Unreleased (before this doc)', 'Commit notifications on the default branch; error messages in search inputs; free-typing owner/repo.'],
];

// ───────────────────────────── Builders ─────────────────────────────

const p = (text, opts = {}) =>
  new Paragraph({ spacing: { after: 120 }, ...opts, children: [new TextRun({ text, ...(opts.run || {}) })] });

const rich = (runs, opts = {}) =>
  new Paragraph({ spacing: { after: 120 }, ...opts, children: runs.map((r) => (typeof r === 'string' ? new TextRun(r) : new TextRun(r))) });

const h1 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(text)] });
const h2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(text)] });
const h3 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(text)] });

const bullet = (text) => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 60 }, children: [new TextRun(text)] });
const numbered = (ref, text) =>
  new Paragraph({ numbering: { reference: ref, level: 0 }, spacing: { after: 60 }, children: [new TextRun(text)] });

const labeled = (label, text) => rich([{ text: `${label}: `, bold: true }, text], { spacing: { after: 80 } });

const TABLE_WIDTH = 9026; // A4 with 1" margins
const border = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' };
const borders = { top: border, bottom: border, left: border, right: border };

function table(headers, rows, widths) {
  const cell = (text, w, header) =>
    new TableCell({
      width: { size: w, type: WidthType.DXA },
      borders,
      shading: header ? { type: ShadingType.CLEAR, color: 'auto', fill: 'DCE6F2' } : undefined,
      margins: { top: 60, bottom: 60, left: 100, right: 100 },
      children: [new Paragraph({ children: [new TextRun({ text, bold: header, size: 20 })] })],
    });
  return new Table({
    width: { size: TABLE_WIDTH, type: WidthType.DXA },
    columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true, children: headers.map((h, i) => cell(h, widths[i], true)) }),
      ...rows.map((r) => new TableRow({ children: r.map((c, i) => cell(c, widths[i], false)) })),
    ],
  });
}

const spacer = () => new Paragraph({ spacing: { after: 120 }, children: [] });

// ───────────────────────────── Document ─────────────────────────────

const children = [];

children.push(
  new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun('GitHub Custom Notifier')] }),
  p('Feature Guide', { run: { size: 32, color: ACCENT } }),
  p(`Version ${VERSION} · Last updated ${UPDATED}`, { run: { color: '595959' } }),
  new Paragraph({
    border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: ACCENT, space: 4 } },
    spacing: { after: 240 },
    children: [],
  }),
  p(
    'This document describes the features added to the GitHub Custom Notifier browser extension, how to use each one, how to set up every third-party integration, and where the code lives. It is generated from docs/build-features-doc.cjs; edit that file and run "pnpm run docs" to update it.'
  ),
  new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }),
  new Paragraph({ children: [new PageBreak()] })
);

// Summary
children.push(h1('1. At a glance'));
children.push(
  table(
    ['Area', 'What you get'],
    [
      ['Reliability', 'Polling survives broken repos, a red badge for bad tokens, no duplicate polls'],
      ['Triggers', 'Assigned, Review requested, Closed/Reopened/Merged, Releases, Commits, Regex keywords, Pause repo'],
      ['Noise control', 'Quiet hours, Snooze (1h / 4h / tomorrow)'],
      ['Inbox', 'Search, type and repo filters, read items kept and dimmed, Mark unread, Hide/Clear read, relative times, Alt+Shift+G'],
      ['Options', 'Test connection with quota display, Backup and restore'],
      ['Integrations', 'Telegram'],
      ['AI', 'Digest that highlights what needs you, using free Google Gemini or Anthropic Claude'],
    ],
    [2200, 6826]
  ),
  spacer()
);

// Features
children.push(h1('2. Features'));
FEATURES.forEach((g, gi) => {
  children.push(h2(`2.${gi + 1} ${g.group}`));
  g.items.forEach((f) => {
    children.push(h3(f.name));
    children.push(p(f.what));
    children.push(labeled('How to use', f.how));
    if (f.tech) children.push(labeled('Under the hood', f.tech));
  });
});

// Integrations
children.push(new Paragraph({ children: [new PageBreak()] }));
children.push(h1('3. Third-party integrations: setup guide'));
children.push(
  p(
    'Telegram and the AI digest are optional and off by default. When new notifications arrive in a poll, Telegram (if enabled) receives one grouped message (up to 10 items), so a busy repo never floods a chat. Secrets (bot token, API keys) stay in this browser\'s local extension storage.'
  )
);
children.push(
  table(
    ['Service', 'You provide', 'Cost'],
    [
      ['Telegram', 'Bot token + chat ID', 'Free'],
      ['AI digest (Gemini)', 'Google AI Studio API key', 'Free tier with daily limits'],
      ['AI digest (Claude)', 'Anthropic API key', 'Pay per use, usually well under $0.10 per digest'],
    ],
    [2400, 3800, 2826]
  ),
  spacer()
);
INTEGRATIONS.forEach((it, i) => {
  children.push(h2(`3.${i + 1} ${it.name}`));
  children.push(labeled('You need', it.needs));
  children.push(p('Steps:', { run: { bold: true } }));
  it.steps.forEach((s) => children.push(numbered(`steps${i}`, s)));
  children.push(labeled('What arrives', it.format));
});

// Permissions & privacy
children.push(h1('4. Permissions and privacy'));
children.push(table(['Permission', 'Type', 'Why'], PERMISSIONS, [2900, 1900, 4226]), spacer());
[
  'No data leaves your browser except to GitHub and to the services you explicitly enable.',
  'The AI digest sends notification titles, reasons and links to the provider you chose (Google or Anthropic) only when you click the button. On the Gemini free tier Google may use that data to improve its products.',
  'Backups exclude the GitHub token, API keys and Telegram bot token unless you tick the include box.',
  'Text from GitHub users is treated as data in the AI prompt, never as instructions.',
].forEach((t) => children.push(bullet(t)));

// Maintainers
children.push(h1('5. For maintainers'));
children.push(h2('5.1 Files changed'));
children.push(table(['File', 'Change'], FILES, [3900, 5126]), spacer());
children.push(h2('5.2 Adding a new trigger'));
[
  'Add an optional field to RepoSettingV1 (src/lib/storage/customNotificationSettings.ts).',
  'Collect events in collectRepoEvents() or a watermark check in src/lib/api.ts, and save with saveNotifyItemByRepo().',
  'Add a row to LIST_ROWS or TOGGLE_ROWS in popup/components/Settings.tsx.',
  'Add a color and label in Updates.tsx and a label in services-ext/integrations.ts (EVENT_LABEL).',
  'Document it in docs/build-features-doc.cjs and run pnpm run docs.',
].forEach((t) => children.push(numbered('addtrigger', t)));
children.push(h2('5.3 Verification'));
children.push(table(['Check', 'Result'], TESTING, [5000, 4026]), spacer());

// Roadmap
children.push(h1('6. Roadmap: next ideas'));
children.push(table(['Idea', 'Notes'], ROADMAP, [2900, 6126]), spacer());

// Changelog
children.push(h1('7. Changelog'));
children.push(table(['Version', 'Changes'], CHANGELOG, [2400, 6626]));

const stepRefs = INTEGRATIONS.map((_, i) => `steps${i}`).concat(['addtrigger']);

const doc = new Document({
  creator: 'GitHub Custom Notifier',
  title: 'GitHub Custom Notifier: Feature Guide',
  features: { updateFields: true },
  styles: {
    default: { document: { run: { font: FONT, size: 22 } } },
    paragraphStyles: [
      { id: 'Title', name: 'Title', basedOn: 'Normal', run: { font: FONT, size: 52, bold: true, color: '1F1F1F' }, paragraph: { spacing: { before: 0, after: 80 }, keepNext: true } },
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 32, bold: true, color: ACCENT }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 26, bold: true, color: '1F3864' }, paragraph: { spacing: { before: 280, after: 120 }, keepNext: true, outlineLevel: 1 } },
      { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 23, bold: true, color: '262626' }, paragraph: { spacing: { before: 200, after: 80 }, keepNext: true, outlineLevel: 2 } },
    ],
  },
  numbering: {
    config: [
      { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] },
      ...stepRefs.map((reference) => ({
        reference,
        levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }],
      })),
    ],
  },
  sections: [
    {
      properties: { page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
      footers: {
        default: new Footer({
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [new TextRun({ text: 'GitHub Custom Notifier · Feature Guide · Page ', size: 18, color: '808080' }), new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '808080' })],
            }),
          ],
        }),
      },
      children,
    },
  ],
});

const out = path.join(__dirname, 'FEATURES.docx');
Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(out, buf);
  console.log(`Wrote ${out}`);
});
