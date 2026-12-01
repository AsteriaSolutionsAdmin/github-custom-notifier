/**
 * Forward notifications to third-party services (currently Telegram).
 *
 * Every integration receives ONE message per poll that lists up to MAX_ITEMS new
 * notifications (plus "+N more"), so a busy repo never floods a chat.
 *
 * Requests run from the background service worker; the options page asks the
 * browser for host permission to the service's origin when the user saves.
 */
import type { NotifyItemV1 } from '../storage/customNotifications';
import type { IntegrationsV1 } from '../storage/options';
import { logger } from '../util';

export type IntegrationName = keyof IntegrationsV1;

export const INTEGRATION_LABELS: Record<IntegrationName, string> = {
  telegram: 'Telegram',
};

const MAX_ITEMS = 10;

const EVENT_LABEL: Record<string, string> = {
  labeled: 'Labeled',
  'custom-commented': 'Commented',
  mentioned: 'Mentioned',
  commit: 'Commit',
  assigned: 'Assigned',
  review_requested: 'Review requested',
  closed: 'Closed',
  reopened: 'Reopened',
  merged: 'Merged',
  release: 'Release',
};

export const eventLabel = (eventType: string) => EVENT_LABEL[eventType] || eventType;

const ref = (item: NotifyItemV1) =>
  item.commitSha ? item.commitSha.slice(0, 7) : item.issue.number ? `#${item.issue.number}` : '';

const headline = (items: NotifyItemV1[]) =>
  `GitHub Custom Notifier: ${items.length} new notification${items.length === 1 ? '' : 's'}`;

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function split(items: NotifyItemV1[]) {
  return { shown: items.slice(0, MAX_ITEMS), more: Math.max(0, items.length - MAX_ITEMS) };
}

async function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
  }
}

const senders: Record<IntegrationName, (cfg: any, items: NotifyItemV1[]) => Promise<void>> = {
  async telegram(cfg: IntegrationsV1['telegram'], items) {
    const { shown, more } = split(items);
    let text = `<b>${escapeHtml(headline(items))}</b>\n`;
    let left = more;
    for (const [n, i] of shown.entries()) {
      const entry = `\n<b>${escapeHtml(eventLabel(i.eventType))}</b> · ${escapeHtml(i.repoName)}\n<a href="${escapeHtml(
        i.link
      )}">${escapeHtml((i.issue.title || ref(i)).slice(0, 200))} ${escapeHtml(ref(i))}</a>\n${escapeHtml(i.reason.slice(0, 300))}\n`;
      // Telegram's limit is 4096 chars; never cut inside an HTML tag, drop whole entries instead
      if (text.length + entry.length > 3900) {
        left += shown.length - n;
        break;
      }
      text += entry;
    }
    if (left) text += `\n<i>+${left} more in the extension</i>`;
    await post(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
      chat_id: cfg.chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    });
  },
};

/** Whether an integration has the fields it needs to send. */
export function isConfigured(name: IntegrationName, integrations: IntegrationsV1) {
  const c: any = integrations[name];
  switch (name) {
    case 'telegram':
      return !!c.botToken && !!c.chatId;
  }
}

/** Host-permission origin patterns for an integration's endpoint. */
export function integrationOrigin(name: IntegrationName, integrations: IntegrationsV1): string | null {
  switch (name) {
    case 'telegram':
      return 'https://api.telegram.org/*';
  }
  return null;
}

/** Origins for every enabled + configured integration. */
export function enabledIntegrationOrigins(integrations: IntegrationsV1) {
  return (Object.keys(integrations) as IntegrationName[])
    .filter((n) => integrations[n].enabled && isConfigured(n, integrations))
    .map((n) => integrationOrigin(n, integrations))
    .filter((o): o is string => !!o);
}

/**
 * Send items to every enabled integration. Failures are logged per integration and
 * never throw, so one broken webhook can't break polling.
 */
export async function dispatchToIntegrations(items: NotifyItemV1[], integrations: IntegrationsV1) {
  if (!items.length) return [];
  const results: { name: IntegrationName; ok: boolean; error?: string }[] = [];
  for (const name of Object.keys(senders) as IntegrationName[]) {
    if (!integrations[name]?.enabled || !isConfigured(name, integrations)) continue;
    try {
      await senders[name](integrations[name], items);
      results.push({ name, ok: true });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      logger.error({ name, error }, '[integrations] send failed');
      results.push({ name, ok: false, error });
    }
  }
  return results;
}

/** Send a sample notification to one integration; throws on failure so the UI can show why. */
export async function testIntegration(name: IntegrationName, integrations: IntegrationsV1) {
  if (!isConfigured(name, integrations)) throw new Error('Fill in the required fields first');
  const sample: NotifyItemV1 = {
    id: `test-${Date.now()}`,
    eventType: 'labeled',
    reason: 'This is a test notification from GitHub Custom Notifier ✅',
    createdAt: Date.now(),
    repoName: 'qiweiii/github-custom-notifier',
    link: 'https://github.com/qiweiii/github-custom-notifier',
    issue: { number: 1, title: 'Integration test' },
  };
  await senders[name](integrations[name], [sample]);
}
