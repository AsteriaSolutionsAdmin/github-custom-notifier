import { useState, useEffect } from 'react';
import optionsStorage, {
  clampPollSeconds,
  DEFAULT_OPTIONS,
  OptionsPageStorageV1,
  withDefaults,
} from '../storage/options';
import { logger, getApiUrl } from '../util';
import { enabledIntegrationOrigins } from '../services-ext/integrations';

export default function useOptionsState() {
  const [state, setState] = useState<Required<OptionsPageStorageV1>>({ ...DEFAULT_OPTIONS, rootUrl: '' });

  useEffect(() => {
    optionsStorage.getValue().then((value) => {
      if (value) setState(withDefaults(value));
    });
    const unwatch = optionsStorage.watch((value) => {
      if (value) setState(withDefaults(value));
    });
    return unwatch;
  }, []);

  /**
   * Save options. Must be called from a user gesture (click) so the browser lets us
   * request notification + integration host permissions.
   */
  const save = async (next: Required<OptionsPageStorageV1> = state) => {
    logger.info('[options page] Saving options');

    // Permissions first: browsers only allow requests synchronously after a click
    const origins = enabledIntegrationOrigins(next.integrations);
    if (next.ai.enabled) {
      if (next.ai.provider === 'anthropic' && next.ai.apiKey) origins.push('https://api.anthropic.com/*');
      if (next.ai.provider === 'gemini' && next.ai.geminiApiKey)
        origins.push('https://generativelanguage.googleapis.com/*');
    }
    // One combined request: a second request after `await` would lose the user gesture
    const permissions = next.showDesktopNotif ? (['notifications'] as const) : [];
    let hostGranted = true;
    if (origins.length || permissions.length) {
      try {
        hostGranted = await browser.permissions.request({ permissions: [...permissions], origins });
      } catch (e) {
        logger.error(e);
        hostGranted = false;
      }
    }

    await optionsStorage.setValue({
      ...next,
      token: next.token?.trim(),
      pollSeconds: clampPollSeconds(next.pollSeconds),
      // keep the legacy minutes field roughly in sync for anything still reading it
      interval: Math.max(1, Math.round(clampPollSeconds(next.pollSeconds) / 60)),
      rootUrl: getApiUrl(next.rootUrl || 'https://github.com'),
    });
    return { hostGranted };
  };

  return [state, setState, save] as const;
}
