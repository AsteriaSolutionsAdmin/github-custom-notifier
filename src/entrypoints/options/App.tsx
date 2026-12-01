import { useEffect, useRef, useState } from 'react';
import { Octokit } from 'octokit';

import useOptionsState from '@/src/lib/hooks/useOptionsState';
import customNotificationSettings from '@/src/lib/storage/customNotificationSettings';
import optionsStorage, { AiProvider, IntegrationsV1, MIN_POLL_SECONDS, withDefaults } from '@/src/lib/storage/options';
import {
  INTEGRATION_LABELS,
  IntegrationName,
  integrationOrigin,
  testIntegration,
} from '@/src/lib/services-ext/integrations';
import { AI_MODELS, AI_PROVIDERS, GEMINI_MODELS, listGeminiModels } from '@/src/lib/services-ai/digest';
import { getApiUrl } from '@/src/lib/util';
import './App.css';

const inputCls =
  'border text-sm rounded-md block p-1.5 bg-gray-700 border-gray-600 placeholder-gray-400 text-gray-180 focus:ring-blue-500 focus:border-blue-500';

type Field = { key: string; label: string; placeholder: string; secret?: boolean };

const INTEGRATION_FIELDS: Record<IntegrationName, { fields: Field[]; help: React.ReactNode }> = {
  telegram: {
    fields: [
      { key: 'botToken', label: 'Bot token', placeholder: '123456:ABC-DEF…', secret: true },
      { key: 'chatId', label: 'Chat ID', placeholder: 'e.g. 123456789 or -100…' },
    ],
    help: (
      <>
        Create a bot with <code>@BotFather</code>, send it any message, then open{' '}
        <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> and copy <code>chat.id</code>.
      </>
    ),
  },
};

function App() {
  const [state, setState, save] = useOptionsState();
  const [saveMsg, setSaveMsg] = useState('');
  const [conn, setConn] = useState<{ ok: boolean; text: string } | null>(null);
  const [testMsg, setTestMsg] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [pollUnit, setPollUnit] = useState<'seconds' | 'minutes'>('minutes');
  const [pollText, setPollText] = useState('');
  const [activeRepos, setActiveRepos] = useState(0);
  useEffect(() => {
    customNotificationSettings
      .getValue()
      .then((v) => setActiveRepos(Object.values(v?.repos || {}).filter((r) => !r.muted).length));
  }, []);
  // Show the saved interval in the unit that reads best once options load
  const pollSeconds = state.pollSeconds;
  useEffect(() => {
    // Resync when the stored value changes (options loaded, import); typing keeps them equal already
    const typed = parseFloat(pollText);
    if (Number.isFinite(typed) && (pollUnit === 'minutes' ? typed * 60 : typed) === pollSeconds) return;
    const unit = pollSeconds % 60 === 0 ? 'minutes' : 'seconds';
    setPollUnit(unit);
    setPollText(String(unit === 'minutes' ? pollSeconds / 60 : pollSeconds));
  }, [pollSeconds]);
  const setPoll = (text: string, unit: 'seconds' | 'minutes') => {
    setPollText(text);
    setPollUnit(unit);
    const n = parseFloat(text);
    if (Number.isFinite(n) && n > 0) setState((s) => ({ ...s, pollSeconds: unit === 'minutes' ? n * 60 : n }));
  };
  // ~5 GitHub requests per watched repo per poll (comments, issues, issue events, commits, releases)
  const requestsPerHour = Math.round((3600 / Math.max(MIN_POLL_SECONDS, pollSeconds)) * Math.max(1, activeRepos) * 5);
  const [geminiModels, setGeminiModels] = useState<{ id: string; label: string }[]>([]);
  const [geminiMsg, setGeminiMsg] = useState('');

  // Click handler: the permission request must be the first await to keep the user gesture
  const loadGeminiModels = async () => {
    setGeminiMsg('Loading…');
    try {
      const ok = await browser.permissions.request({ origins: ['https://generativelanguage.googleapis.com/*'] });
      if (!ok) return setGeminiMsg('Permission to reach Google was not granted.');
      const models = await listGeminiModels(state.ai.geminiApiKey);
      setGeminiModels(models);
      setGeminiMsg(`${models.length} models available to this key. Pick one from the Model field's dropdown.`);
    } catch (e) {
      setGeminiMsg(e instanceof Error ? e.message : String(e));
    }
  };
  const [backupMsg, setBackupMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const setIntegration = (name: IntegrationName, patch: Record<string, unknown>) =>
    setState((s) => ({
      ...s,
      integrations: { ...s.integrations, [name]: { ...s.integrations[name], ...patch } } as IntegrationsV1,
    }));

  const onSave = async () => {
    const { hostGranted } = await save();
    setSaveMsg(
      hostGranted ? 'Saved ✓' : 'Saved, but some permissions were denied: integrations/AI may not be able to send.'
    );
    setTimeout(() => setSaveMsg(''), 5000);
  };

  const testConnection = async () => {
    setConn({ ok: true, text: 'Testing…' });
    try {
      const octokit = new Octokit({
        auth: state.token.trim(),
        baseUrl: getApiUrl(state.rootUrl || 'https://github.com'),
      });
      const { data: user } = await octokit.request('GET /user');
      let rate = '';
      try {
        const { data } = await octokit.request('GET /rate_limit');
        const core = data.resources.core;
        rate = ` · API quota ${core.remaining}/${core.limit}, resets ${new Date(core.reset * 1000).toLocaleTimeString()}`;
      } catch {
        // rate limit endpoint can be disabled on Enterprise
      }
      setConn({ ok: true, text: `Connected as @${user.login}${rate}` });
    } catch (e: any) {
      setConn({ ok: false, text: e?.status === 401 ? 'Invalid token (401)' : e?.message || String(e) });
    }
  };

  const runTest = async (name: IntegrationName) => {
    setTestMsg((m) => ({ ...m, [name]: { ok: true, text: 'Sending…' } }));
    try {
      const origin = integrationOrigin(name, state.integrations);
      if (!origin) throw new Error('Invalid URL');
      const granted = await browser.permissions.request({ origins: [origin] });
      if (!granted) throw new Error(`Permission to reach ${origin.replace('/*', '')} was denied`);
      await testIntegration(name, state.integrations);
      setTestMsg((m) => ({ ...m, [name]: { ok: true, text: 'Sent! Check the destination.' } }));
    } catch (e) {
      setTestMsg((m) => ({ ...m, [name]: { ok: false, text: e instanceof Error ? e.message : String(e) } }));
    }
  };

  const exportBackup = async () => {
    const options = withDefaults(await optionsStorage.getValue());
    const { repos } = await customNotificationSettings.getValue();
    const stripped = includeSecrets
      ? options
      : {
          ...options,
          token: '',
          ai: { ...options.ai, apiKey: '', geminiApiKey: '' },
          integrations: Object.fromEntries(
            Object.entries(options.integrations).map(([k, v]) => [
              k,
              Object.fromEntries(
                Object.entries(v).map(([f, val]) =>
                  INTEGRATION_FIELDS[k as IntegrationName].fields.find((x) => x.key === f)?.secret ? [f, ''] : [f, val]
                )
              ),
            ])
          ),
        };
    const blob = new Blob(
      [JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), repos, options: stripped }, null, 2)],
      {
        type: 'application/json',
      }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `github-custom-notifier-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg(includeSecrets ? 'Exported (contains secrets, keep it private)' : 'Exported (secrets removed)');
  };

  const importBackup = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      if (!data || typeof data.repos !== 'object') throw new Error('Not a GitHub Custom Notifier backup');
      const current = await customNotificationSettings.getValue();
      await customNotificationSettings.setValue({ repos: { ...current.repos, ...data.repos } });
      if (data.options) {
        const cur = withDefaults(await optionsStorage.getValue());
        const imported = withDefaults(data.options);
        // never wipe secrets that the backup doesn't carry
        const merged = withDefaults({
          ...imported,
          token: imported.token || cur.token,
          rootUrl: imported.rootUrl || cur.rootUrl,
          ai: {
            ...imported.ai,
            apiKey: imported.ai.apiKey || cur.ai.apiKey,
            geminiApiKey: imported.ai.geminiApiKey || cur.ai.geminiApiKey,
          },
          integrations: Object.fromEntries(
            // Skip integrations this version no longer has (backups made before they were removed)
            Object.entries(imported.integrations)
              .filter(([k]) => k in cur.integrations)
              .map(([k, v]) => [
                k,
                Object.fromEntries(
                  Object.entries(v).map(([f, val]) => [f, val === '' ? (cur.integrations as any)[k][f] : val])
                ),
              ])
          ) as unknown as IntegrationsV1,
        });
        await optionsStorage.setValue(merged);
      }
      setBackupMsg(
        `Imported ${Object.keys(data.repos).length} repo setting(s). Click Save to grant any needed permissions.`
      );
    } catch (e) {
      setBackupMsg(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className='text-left'>
      <section>
        <div className='flex justify-between'>
          <h3 className='text-xl'>API Access</h3>
          <a
            href='https://github.com/qiweiii/github-custom-notifier/tree/main'
            target='_blank'
            rel='noopener noreferrer'
          >
            Source Code & Issues
          </a>
        </div>

        <label>
          <h4 className='text-lg my-2'>Root URL</h4>
          <input
            className={`w-96 ${inputCls}`}
            type='url'
            name='rootUrl'
            placeholder='e.g. https://github.yourco.com'
            value={state.rootUrl}
            onChange={(e) => setState((s) => ({ ...s, rootUrl: e.target.value }))}
          />
        </label>
        <p>Specify the root URL to your GitHub Enterprise (defaults to https://github.com)</p>

        <label>
          <h4 className='text-lg my-2'>
            Token (<span className='text-red-500'>required</span>)
          </h4>
          <input
            className={`w-96 ${inputCls}`}
            type='password'
            name='token'
            placeholder='ghp_… or github_pat_…'
            spellCheck='false'
            autoComplete='off'
            required
            value={state.token}
            onChange={(e) => setState((s) => ({ ...s, token: e.target.value }))}
          />
        </label>
        <p>
          <a
            href='https://github.com/settings/tokens/new?scopes=repo&description=GitHub Custom Notifier extension'
            target='_blank'
          >
            Create a token
          </a>{' '}
          with the <strong>repo</strong> permission.
        </p>
        <div className='flex items-center gap-3 mt-2'>
          <button onClick={testConnection} disabled={!state.token} type='button'>
            Test connection
          </button>
          {conn && <span className={conn.ok ? 'text-green-400' : 'text-red-400'}>{conn.text}</span>}
        </div>
      </section>

      <hr className='my-5' />

      <section>
        <h3 className='text-xl my-2'>Polling Interval</h3>
        <label className='flex items-center gap-2'>
          Fetch data every
          <input
            className={`w-20 inline ${inputCls}`}
            type='number'
            name='pollInterval'
            min={pollUnit === 'seconds' ? MIN_POLL_SECONDS : 1}
            max={pollUnit === 'seconds' ? 3600 : 60}
            step='1'
            value={pollText}
            onChange={(e) => setPoll(e.target.value, pollUnit)}
          />
          <select
            className={`w-28 inline ${inputCls}`}
            value={pollUnit}
            onChange={(e) => {
              const unit = e.target.value as 'seconds' | 'minutes';
              // keep the same duration when switching units
              setPoll(String(unit === 'minutes' ? +(pollSeconds / 60).toFixed(2) : pollSeconds), unit);
            }}
          >
            <option value='seconds'>seconds</option>
            <option value='minutes'>minutes</option>
          </select>
        </label>
        <p className='text-sm opacity-70 mt-1'>
          Default 2 minutes. Shortest is {MIN_POLL_SECONDS} seconds; Chrome store installs can't poll faster than every
          30 seconds (unpacked installs can). Opening the popup also checks right away.
        </p>
        {pollSeconds < MIN_POLL_SECONDS && (
          <p className='text-sm text-yellow-400'>Will be saved as {MIN_POLL_SECONDS} seconds.</p>
        )}
        <p
          className={`text-sm mt-1 ${requestsPerHour > 4000 ? 'text-red-400' : requestsPerHour > 2500 ? 'text-yellow-400' : 'opacity-70'}`}
        >
          About {requestsPerHour.toLocaleString()} GitHub API requests/hour for {activeRepos || 1} active repo
          {activeRepos === 1 ? '' : 's'} (GitHub allows 5,000/hour per token).
          {requestsPerHour > 4000 && ' This will likely hit the rate limit: poll less often or pause some repos.'}
        </p>
      </section>

      <hr className='my-5' />

      <section>
        <h3 className='text-xl my-2'>Notifications</h3>
        <label className='flex items-center'>
          <input
            className='w-10'
            type='checkbox'
            name='showDesktopNotif'
            checked={state.showDesktopNotif}
            onChange={(e) => setState((s) => ({ ...s, showDesktopNotif: e.target.checked }))}
          />
          Show desktop notifications
        </label>
        <label className='flex items-center'>
          <input
            className='w-10'
            type='checkbox'
            name='playNotifSound'
            checked={state.playNotifSound}
            onChange={(e) => setState((s) => ({ ...s, playNotifSound: e.target.checked }))}
          />
          Enable notification sound
        </label>

        <h4 className='text-lg mt-4 mb-1'>Quiet hours</h4>
        <label className='flex items-center flex-wrap gap-1'>
          <input
            className='w-10'
            type='checkbox'
            checked={state.quietHours.enabled}
            onChange={(e) => setState((s) => ({ ...s, quietHours: { ...s.quietHours, enabled: e.target.checked } }))}
          />
          Mute sound & desktop pop-ups from
          <input
            type='time'
            className={`inline w-28 ${inputCls}`}
            value={state.quietHours.start}
            onChange={(e) => setState((s) => ({ ...s, quietHours: { ...s.quietHours, start: e.target.value } }))}
          />
          to
          <input
            type='time'
            className={`inline w-28 ${inputCls}`}
            value={state.quietHours.end}
            onChange={(e) => setState((s) => ({ ...s, quietHours: { ...s.quietHours, end: e.target.value } }))}
          />
        </label>
        <p className='text-sm opacity-70'>
          The inbox and badge keep updating. You can also snooze for 1h/4h/until tomorrow from the popup.
        </p>
      </section>

      <hr className='my-5' />

      <section>
        <h3 className='text-xl my-2'>Integrations</h3>
        <p className='text-sm opacity-70 mb-2'>
          Forward new notifications to Telegram. Each poll sends one grouped message (up to 10 items). The bot token is
          stored only in this browser.
        </p>
        <label className='flex items-center mb-3'>
          <input
            className='w-10'
            type='checkbox'
            checked={state.integrationsIgnoreQuiet}
            onChange={(e) => setState((s) => ({ ...s, integrationsIgnoreQuiet: e.target.checked }))}
          />
          Keep forwarding during quiet hours / snooze
        </label>

        {(Object.keys(INTEGRATION_FIELDS) as IntegrationName[]).map((name) => {
          const cfg: any = state.integrations[name];
          const meta = INTEGRATION_FIELDS[name];
          return (
            <details key={name} className='mb-2 border border-gray-600 rounded-md p-2' open={cfg.enabled}>
              <summary className='cursor-pointer flex items-center gap-2'>
                <input
                  type='checkbox'
                  checked={cfg.enabled}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setIntegration(name, { enabled: e.target.checked })}
                />
                <strong>{INTEGRATION_LABELS[name]}</strong>
                {cfg.enabled && <span className='text-xs text-green-400'>enabled</span>}
              </summary>
              <p className='text-sm opacity-70 my-1'>{meta.help}</p>
              {meta.fields.map((f) => (
                <label key={f.key} className='block my-1'>
                  <span className='text-sm'>{f.label}</span>
                  <input
                    className={`w-full ${inputCls}`}
                    type={f.secret ? 'password' : 'text'}
                    autoComplete='off'
                    placeholder={f.placeholder}
                    value={cfg[f.key] || ''}
                    onChange={(e) => setIntegration(name, { [f.key]: e.target.value.trim() })}
                  />
                </label>
              ))}
              <div className='flex items-center gap-3 mt-2'>
                <button type='button' onClick={() => runTest(name)}>
                  Send test
                </button>
                {testMsg[name] && (
                  <span className={testMsg[name].ok ? 'text-green-400 text-sm' : 'text-red-400 text-sm'}>
                    {testMsg[name].text}
                  </span>
                )}
              </div>
            </details>
          );
        })}
      </section>

      <hr className='my-5' />

      <section>
        <h3 className='text-xl my-2'>AI Digest</h3>
        <p className='text-sm opacity-70'>
          Adds an <strong>AI digest</strong> button to the popup that summarizes unread notifications and highlights
          what needs you. Uses your own API key; notification text is sent only to the provider you pick, and only when
          you click the button.
        </p>
        <label className='flex items-center my-2'>
          <input
            className='w-10'
            type='checkbox'
            checked={state.ai.enabled}
            onChange={(e) => setState((s) => ({ ...s, ai: { ...s.ai, enabled: e.target.checked } }))}
          />
          Enable AI digest
        </label>
        <label className='block my-1'>
          <span className='text-sm'>Provider</span>
          <select
            className={`w-96 ${inputCls}`}
            value={state.ai.provider}
            onChange={(e) => setState((s) => ({ ...s, ai: { ...s.ai, provider: e.target.value as AiProvider } }))}
          >
            {AI_PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>

        {state.ai.provider === 'gemini' ? (
          <>
            <p className='text-sm opacity-70 my-1'>
              Free key, no credit card:{' '}
              <a href='https://aistudio.google.com/apikey' target='_blank' rel='noreferrer'>
                Google AI Studio → Get API key
              </a>
              . On the free tier Google may use what you send to improve its products and humans may review it, so
              titles and comments from private repos leave your machine. Turn on billing for the key if that matters.
            </p>
            <label className='block my-1'>
              <span className='text-sm'>Gemini API key</span>
              <input
                className={`w-96 ${inputCls}`}
                type='password'
                autoComplete='off'
                placeholder='AIza…'
                value={state.ai.geminiApiKey}
                onChange={(e) => setState((s) => ({ ...s, ai: { ...s.ai, geminiApiKey: e.target.value.trim() } }))}
              />
            </label>
            <label className='block my-1'>
              <span className='text-sm'>Model</span>
              <div className='flex items-center gap-2'>
                <input
                  className={`w-96 ${inputCls}`}
                  list='gemini-models'
                  value={state.ai.geminiModel}
                  onChange={(e) => setState((s) => ({ ...s, ai: { ...s.ai, geminiModel: e.target.value.trim() } }))}
                />
                <datalist id='gemini-models'>
                  {[...GEMINI_MODELS, ...geminiModels.filter((m) => !GEMINI_MODELS.some((g) => g.id === m.id))].map(
                    (m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    )
                  )}
                </datalist>
                <button
                  type='button'
                  className='px-2 py-1 border rounded text-sm'
                  disabled={!state.ai.geminiApiKey || geminiMsg === 'Loading…'}
                  onClick={loadGeminiModels}
                >
                  Load models
                </button>
              </div>
              {geminiMsg && <span className='text-sm opacity-70'>{geminiMsg}</span>}
            </label>
          </>
        ) : (
          <>
            <p className='text-sm opacity-70 my-1'>
              Paid per use.{' '}
              <a href='https://platform.claude.com/settings/keys' target='_blank' rel='noreferrer'>
                Get an Anthropic API key
              </a>
            </p>
            <label className='block my-1'>
              <span className='text-sm'>Anthropic API key</span>
              <input
                className={`w-96 ${inputCls}`}
                type='password'
                autoComplete='off'
                placeholder='sk-ant-…'
                value={state.ai.apiKey}
                onChange={(e) => setState((s) => ({ ...s, ai: { ...s.ai, apiKey: e.target.value.trim() } }))}
              />
            </label>
            <label className='block my-1'>
              <span className='text-sm'>Model</span>
              <select
                className={`w-96 ${inputCls}`}
                value={state.ai.model}
                onChange={(e) => setState((s) => ({ ...s, ai: { ...s.ai, model: e.target.value } }))}
              >
                {AI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </section>

      <hr className='my-5' />

      <section>
        <h3 className='text-xl my-2'>Backup & Restore</h3>
        <p className='text-sm opacity-70'>Move your repo rules and options to another browser or machine.</p>
        <label className='flex items-center my-2'>
          <input
            className='w-10'
            type='checkbox'
            checked={includeSecrets}
            onChange={(e) => setIncludeSecrets(e.target.checked)}
          />
          Include GitHub token, API keys and Telegram bot token in the export
        </label>
        <div className='flex items-center gap-3'>
          <button type='button' onClick={exportBackup}>
            Export
          </button>
          <button type='button' onClick={() => fileRef.current?.click()}>
            Import…
          </button>
          <input
            ref={fileRef}
            type='file'
            accept='application/json'
            className='hidden'
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importBackup(f);
              e.target.value = '';
            }}
          />
          {backupMsg && <span className='text-sm'>{backupMsg}</span>}
        </div>
      </section>

      <hr className='my-5' />

      <section>
        <h3 className='text-xl'>Buy Me a Coffee!</h3>
        <p>
          If you like this extension, consider buying me a coffee. Your support will help me to continue maintaining
          this extension for <strong>free</strong>.
        </p>
        <a href='https://www.buymeacoffee.com/qiwei' target='_blank' rel='noopener noreferrer'>
          <img
            src='https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png'
            alt='Buy Me A Coffee'
            style={{ width: '150px' }}
          />
        </a>
      </section>

      <hr className='my-5' />

      <p>
        Please save and click on the "Github Custom Notifier" extension icon in the browser toolbar (or press{' '}
        <kbd>Alt+Shift+G</kbd>) to configure which repos to receive notifications from.
      </p>

      <div className='flex items-center gap-3 mt-5'>
        <button
          onClick={onSave}
          disabled={!state.token}
          className={state.token ? 'cursor-pointer' : 'cursor-not-allowed'}
        >
          Save
        </button>
        {saveMsg && <span className='text-sm'>{saveMsg}</span>}
      </div>
    </div>
  );
}

export default App;
