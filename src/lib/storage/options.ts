export type QuietHoursV1 = {
  enabled: boolean;
  /** "HH:MM", 24h local time */
  start: string;
  /** "HH:MM", 24h local time; may be earlier than start (wraps past midnight) */
  end: string;
};

export type IntegrationsV1 = {
  telegram: { enabled: boolean; botToken: string; chatId: string };
};

export type AiProvider = 'gemini' | 'anthropic';

export type AiOptionsV1 = {
  enabled: boolean;
  /** Which AI service writes the digest */
  provider: AiProvider;
  /** Anthropic API key */
  apiKey: string;
  /** Claude model */
  model: string;
  /** Google AI Studio (Gemini) API key */
  geminiApiKey: string;
  /** Gemini model */
  geminiModel: string;
};

export type OptionsPageStorageV1 = {
  token: string;
  /**
   * This is GitHub Origin url, not API url, use `getApiUrl()` to get api url
   */
  rootUrl: string;
  /**
   * @deprecated legacy poll interval in minutes; use `pollSeconds`. Kept so older installs migrate.
   */
  interval: number;
  /** Poll interval in seconds (MIN_POLL_SECONDS or more) */
  pollSeconds?: number;
  playNotifSound: boolean;
  showDesktopNotif: boolean;
  /** Mute sound + desktop notifications during these hours (inbox still fills) */
  quietHours?: QuietHoursV1;
  /** Timestamp (ms) until which sound + desktop notifications are snoozed */
  snoozeUntil?: number;
  /** Forward new notifications to external services */
  integrations?: IntegrationsV1;
  /** Also forward to integrations during quiet hours / snooze */
  integrationsIgnoreQuiet?: boolean;
  /** AI digest of unread notifications (Gemini or Claude) */
  ai?: AiOptionsV1;
};

/**
 * Chrome fires alarms at most every 30 s for packed (store) installs; unpacked installs have no limit.
 * 10 s is the floor here so a typo can't burn through the GitHub rate limit.
 */
export const MIN_POLL_SECONDS = 10;
export const DEFAULT_POLL_SECONDS = 120;

export const clampPollSeconds = (n: number | undefined) =>
  Math.min(3600, Math.max(MIN_POLL_SECONDS, Math.round(n || DEFAULT_POLL_SECONDS)));

export const DEFAULT_INTEGRATIONS: IntegrationsV1 = {
  telegram: { enabled: false, botToken: '', chatId: '' },
};

export const DEFAULT_AI: AiOptionsV1 = {
  enabled: false,
  provider: 'gemini',
  apiKey: '',
  model: 'claude-opus-5-5',
  geminiApiKey: '',
  // Google's alias that always points at the current Flash model, so it survives model retirements
  geminiModel: 'gemini-flash-latest',
};

export const DEFAULT_OPTIONS: Required<OptionsPageStorageV1> = {
  token: '',
  rootUrl: 'https://github.com',
  interval: 2,
  pollSeconds: DEFAULT_POLL_SECONDS,
  playNotifSound: false,
  showDesktopNotif: false,
  quietHours: { enabled: false, start: '22:00', end: '08:00' },
  snoozeUntil: 0,
  integrations: DEFAULT_INTEGRATIONS,
  integrationsIgnoreQuiet: true,
  ai: DEFAULT_AI,
};

const optionsStorage = storage.defineItem<OptionsPageStorageV1>('local:optionsStorage', {
  defaultValue: DEFAULT_OPTIONS,
});

/**
 * Fill in fields added after a user first saved their options, so older installs
 * never see `undefined` for new settings.
 */
export function withDefaults(value: OptionsPageStorageV1 | null | undefined): Required<OptionsPageStorageV1> {
  const v = value || ({} as OptionsPageStorageV1);
  // Only known integrations are kept, so settings left over from removed ones are dropped
  const integrations = { ...DEFAULT_INTEGRATIONS } as IntegrationsV1;
  for (const key of Object.keys(DEFAULT_INTEGRATIONS) as (keyof IntegrationsV1)[]) {
    integrations[key] = { ...DEFAULT_INTEGRATIONS[key], ...(v.integrations?.[key] || {}) } as any;
  }
  return {
    ...DEFAULT_OPTIONS,
    ...v,
    quietHours: { ...DEFAULT_OPTIONS.quietHours, ...(v.quietHours || {}) },
    snoozeUntil: v.snoozeUntil || 0,
    // older installs only have `interval` (minutes)
    pollSeconds: clampPollSeconds(v.pollSeconds ?? (v.interval ? v.interval * 60 : undefined)),
    integrations,
    integrationsIgnoreQuiet: v.integrationsIgnoreQuiet ?? DEFAULT_OPTIONS.integrationsIgnoreQuiet,
    ai: {
      ...DEFAULT_AI,
      // Installs from before Gemini support that already set up a Claude key keep using Claude
      ...(v.ai?.apiKey && !v.ai.provider ? { provider: 'anthropic' as const } : {}),
      ...(v.ai || {}),
    },
  };
}

export async function getOptions() {
  return withDefaults(await optionsStorage.getValue());
}

export default optionsStorage;
