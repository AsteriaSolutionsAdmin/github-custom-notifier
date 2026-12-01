import { Fragment, useEffect, useMemo, useState } from 'react';
import Button from '@mui/material/Button';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Alert from '@mui/material/Alert';
import CircularProgress from '@mui/material/CircularProgress';
import Link from '@mui/material/Link';

import { openTab, openTabs } from '@/src/lib/services-ext';
import { markItemRead, removeNotifyItemsByIds, setItemsRead } from '@/src/lib/storage/customNotifications';
import optionsStorage, { getOptions } from '@/src/lib/storage/options';
import useNotifyItems from '@/src/lib/hooks/useNotifyItems';
import useOptionsState from '@/src/lib/hooks/useOptionsState';
import { generateDigest } from '@/src/lib/services-ai/digest';
import { isWithinQuietHours, timeAgo } from '@/src/lib/util';

const mapEventTypeToColor: { [event: string]: string } = {
  labeled: '#4caf50',
  'custom-commented': '#ff9800',
  mentioned: '#2196f3',
  commit: '#ba68c8',
  assigned: '#26c6da',
  review_requested: '#ef5350',
  closed: '#9e9e9e',
  reopened: '#8bc34a',
  merged: '#7e57c2',
  release: '#ffca28',
};

const mapEventTypeToText: { [event: string]: string } = {
  labeled: 'Labeled',
  'custom-commented': 'Commented',
  mentioned: 'Mentioned',
  commit: 'Commit',
  assigned: 'Assigned',
  review_requested: 'Review',
  closed: 'Closed',
  reopened: 'Reopened',
  merged: 'Merged',
  release: 'Release',
};

const HOUR = 60 * 60 * 1000;

const tomorrowMorning = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.getTime();
};

async function setSnooze(until: number) {
  const opts = await getOptions();
  await optionsStorage.setValue({ ...opts, snoozeUntil: until });
}

/** Minimal Markdown for the digest: headings, bullets, **bold** and [links](url). */
function MiniMarkdown({ text }: { text: string }) {
  const renderInline = (line: string, key: number) => {
    const parts: React.ReactNode[] = [];
    const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      if (m.index > last) parts.push(line.slice(last, m.index));
      if (m[1]) parts.push(<strong key={`${key}-${m.index}`}>{m[1]}</strong>);
      else
        parts.push(
          <Link key={`${key}-${m.index}`} sx={{ cursor: 'pointer' }} onClick={() => openTab(m![3])}>
            {m[2]}
          </Link>
        );
      last = re.lastIndex;
    }
    parts.push(line.slice(last));
    return parts;
  };
  return (
    <Box sx={{ fontSize: 12, lineHeight: 1.5 }}>
      {text.split('\n').map((raw, i) => {
        const line = raw.trimEnd();
        if (!line) return <Box key={i} sx={{ height: 6 }} />;
        const h = line.match(/^#{1,6}\s+(.*)/);
        if (h)
          return (
            <Typography key={i} sx={{ fontSize: 13, fontWeight: 700, mt: '4px' }}>
              {renderInline(h[1], i)}
            </Typography>
          );
        const li = line.match(/^\s*[-*]\s+(.*)/);
        if (li)
          return (
            <Box key={i} sx={{ pl: '12px', textIndent: '-8px' }}>
              • {renderInline(li[1], i)}
            </Box>
          );
        return <Box key={i}>{renderInline(line, i)}</Box>;
      })}
    </Box>
  );
}

export default function Updates({ setTabIdx }: { setTabIdx: (idx: number) => void }) {
  const notifyItems = useNotifyItems();
  const [options] = useOptionsState();
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [repoFilter, setRepoFilter] = useState('');
  const [hideRead, setHideRead] = useState(false);
  const [snoozeAnchor, setSnoozeAnchor] = useState<HTMLElement | null>(null);
  const [digest, setDigest] = useState('');
  const [digestError, setDigestError] = useState('');
  const [digestLoading, setDigestLoading] = useState(false);
  const [, setTick] = useState(0);

  // refresh relative times
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const types = useMemo(() => [...new Set(notifyItems.map((i) => i.eventType))], [notifyItems]);
  const repos = useMemo(() => [...new Set(notifyItems.map((i) => i.repoName))].sort(), [notifyItems]);

  const unreadTotal = useMemo(() => notifyItems.filter((i) => !i.readAt).length, [notifyItems]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notifyItems.filter(
      (i) =>
        (!hideRead || !i.readAt) &&
        (!typeFilter.length || typeFilter.includes(i.eventType)) &&
        (!repoFilter || i.repoName === repoFilter) &&
        (!q || `${i.repoName} ${i.issue.title} ${i.reason} #${i.issue.number}`.toLowerCase().includes(q))
    );
  }, [notifyItems, query, typeFilter, repoFilter, hideRead]);

  const isFiltered = !!(query.trim() || typeFilter.length || repoFilter);
  const unreadShown = useMemo(() => filtered.filter((i) => !i.readAt), [filtered]);
  const readShown = filtered.length - unreadShown.length;

  const openAll = async () => {
    await setItemsRead(
      unreadShown.map((i) => i.id),
      true
    );
    openTabs(unreadShown.map((item) => item.link));
  };

  const markAllRead = async () => {
    await setItemsRead(
      unreadShown.map((i) => i.id),
      true
    );
  };

  const clearRead = async () => {
    await removeNotifyItemsByIds(filtered.filter((i) => i.readAt).map((i) => i.id));
  };

  const runDigest = async () => {
    setDigestLoading(true);
    setDigestError('');
    setDigest('');
    try {
      const opts = await getOptions();
      setDigest(await generateDigest(unreadShown, opts.ai));
    } catch (e) {
      setDigestError(e instanceof Error ? e.message : String(e));
    } finally {
      setDigestLoading(false);
    }
  };

  const snoozed = (options.snoozeUntil || 0) > Date.now();
  const quiet = isWithinQuietHours(options.quietHours);

  const statusBar = (snoozed || quiet) && (
    <Alert
      severity='info'
      sx={{ py: 0, fontSize: 12, '& .MuiAlert-message': { py: '4px' } }}
      action={
        snoozed ? (
          <Button color='inherit' size='small' sx={{ textTransform: 'none' }} onClick={() => setSnooze(0)}>
            Resume
          </Button>
        ) : undefined
      }
    >
      {snoozed
        ? `Alerts snoozed until ${new Date(options.snoozeUntil!).toLocaleString([], {
            weekday: 'short',
            hour: 'numeric',
            minute: '2-digit',
          })}`
        : `Quiet hours (${options.quietHours?.start}–${options.quietHours?.end}): sound & pop-ups muted`}
    </Alert>
  );

  const toolbar = (
    <Stack direction='row' spacing={0.5} sx={{ flexWrap: 'wrap', rowGap: '4px' }}>
      <Button
        size='small'
        variant='contained'
        onClick={openAll}
        disabled={!unreadShown.length}
        sx={{ textTransform: 'none' }}
      >
        Open {isFiltered ? 'shown' : 'all'} unread
      </Button>
      <Button
        size='small'
        variant='outlined'
        onClick={markAllRead}
        disabled={!unreadShown.length}
        sx={{ textTransform: 'none' }}
      >
        Mark {isFiltered ? 'shown' : 'all'} read
      </Button>
      <Button size='small' variant='outlined' onClick={clearRead} disabled={!readShown} sx={{ textTransform: 'none' }}>
        Clear read
      </Button>
      <Button
        size='small'
        variant='outlined'
        onClick={(e) => setSnoozeAnchor(e.currentTarget)}
        sx={{ textTransform: 'none' }}
      >
        Snooze
      </Button>
      {options.ai?.enabled && (
        <Button
          size='small'
          variant='outlined'
          color='secondary'
          onClick={runDigest}
          disabled={!unreadShown.length || digestLoading}
          sx={{ textTransform: 'none' }}
          startIcon={digestLoading ? <CircularProgress size={12} /> : undefined}
        >
          AI digest
        </Button>
      )}
      <Menu anchorEl={snoozeAnchor} open={!!snoozeAnchor} onClose={() => setSnoozeAnchor(null)}>
        {[
          { label: '1 hour', until: () => Date.now() + HOUR },
          { label: '4 hours', until: () => Date.now() + 4 * HOUR },
          { label: 'Until tomorrow 8:00', until: tomorrowMorning },
        ].map((o) => (
          <MenuItem
            key={o.label}
            dense
            onClick={() => {
              setSnooze(o.until());
              setSnoozeAnchor(null);
            }}
          >
            {o.label}
          </MenuItem>
        ))}
        {snoozed && (
          <MenuItem
            dense
            onClick={() => {
              setSnooze(0);
              setSnoozeAnchor(null);
            }}
          >
            Resume now
          </MenuItem>
        )}
      </Menu>
    </Stack>
  );

  if (notifyItems.length === 0) {
    return (
      <Box sx={{ p: '4px' }}>
        {statusBar}
        <Box
          sx={{
            width: '100%',
            height: '300px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <p>No updates</p>
          <Button size='small' variant='contained' onClick={() => setTabIdx(1)} sx={{ textTransform: 'none' }}>
            Go to Settings
          </Button>
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: '6px', mt: '4px', p: '2px' }}>
      {statusBar}
      {toolbar}

      <Stack direction='row' spacing={0.5}>
        <TextField
          size='small'
          placeholder='Search title, repo, reason…'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          sx={{ flex: 1, '& input': { fontSize: 12, py: '6px' } }}
        />
        {repos.length > 1 && (
          <Select
            size='small'
            displayEmpty
            value={repoFilter}
            onChange={(e) => setRepoFilter(e.target.value)}
            sx={{ fontSize: 12, maxWidth: 150, '& .MuiSelect-select': { py: '6px' } }}
          >
            <MenuItem value='' sx={{ fontSize: 12 }}>
              All repos
            </MenuItem>
            {repos.map((r) => (
              <MenuItem key={r} value={r} sx={{ fontSize: 12 }}>
                {r}
              </MenuItem>
            ))}
          </Select>
        )}
      </Stack>

      <Stack direction='row' alignItems='center' justifyContent='space-between'>
        <Typography sx={{ fontSize: 11, color: '#9f9f9f' }}>
          {unreadTotal} unread · {notifyItems.length - unreadTotal} read (kept 7 days)
        </Typography>
        <Chip
          size='small'
          label='Hide read'
          variant={hideRead ? 'filled' : 'outlined'}
          onClick={() => setHideRead((h) => !h)}
          sx={{ fontSize: 11, height: 22 }}
        />
      </Stack>

      {types.length > 1 && (
        <Stack direction='row' spacing={0.5} sx={{ flexWrap: 'wrap', rowGap: '4px' }}>
          {types.map((t) => {
            const on = typeFilter.includes(t);
            return (
              <Chip
                key={t}
                size='small'
                label={`${mapEventTypeToText[t] || t} ${notifyItems.filter((i) => i.eventType === t).length}`}
                variant={on ? 'filled' : 'outlined'}
                onClick={() => setTypeFilter((f) => (on ? f.filter((x) => x !== t) : [...f, t]))}
                sx={{ fontSize: 11, height: 22, color: mapEventTypeToColor[t], borderColor: mapEventTypeToColor[t] }}
              />
            );
          })}
        </Stack>
      )}

      {(digest || digestError) && (
        <Box sx={{ border: '1px solid #7e57c2', borderRadius: '4px', p: '8px', position: 'relative' }}>
          <Button
            size='small'
            onClick={() => {
              setDigest('');
              setDigestError('');
            }}
            sx={{ position: 'absolute', right: 2, top: 2, minWidth: 0, fontSize: 11, textTransform: 'none' }}
          >
            Close
          </Button>
          <Typography sx={{ fontSize: 11, color: '#b39ddb', mb: '4px' }}>
            AI digest · {unreadShown.length} unread items
          </Typography>
          {digestError ? <Alert severity='error'>{digestError}</Alert> : <MiniMarkdown text={digest} />}
        </Box>
      )}

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '380px', overflowY: 'auto' }}>
        {filtered.length === 0 && (
          <Typography sx={{ fontSize: 12, color: '#9f9f9f', textAlign: 'center', py: 3 }}>No matches</Typography>
        )}
        {filtered.map((item) => (
          <Box
            key={item.id}
            sx={{
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
              p: '8px',
              border: '1px solid #333',
              borderRadius: '4px',
              cursor: 'pointer',
              opacity: item.readAt ? 0.55 : 1,
              borderLeft: item.readAt ? '1px solid #333' : '3px solid #2196f3',
              ':hover': {
                backgroundColor: '#333',
              },
            }}
          >
            <Button
              size='small'
              variant='outlined'
              onClick={(e) => {
                setItemsRead([item.id], !item.readAt);
                e.stopPropagation();
              }}
              sx={{
                position: 'absolute',
                textTransform: 'none',
                fontSize: '0.7rem',
                right: '4px',
                top: '4px',
              }}
            >
              {item.readAt ? 'Mark unread' : 'Mark read'}
            </Button>

            <Tooltip
              title={item.readAt ? 'Open' : 'Open and mark as read'}
              arrow
              placement='top'
              PopperProps={{ disablePortal: true }}
              slotProps={{
                popper: {
                  modifiers: [
                    {
                      name: 'offset',
                      options: {
                        offset: [0, -18],
                      },
                    },
                  ],
                },
              }}
            >
              <Box
                onClick={async () => {
                  if (!item.readAt) await markItemRead(item.id);
                  openTab(item.link);
                }}
              >
                <Stack direction='row' spacing={1} alignItems='center'>
                  {/* A badge for event type */}
                  <Chip
                    label={mapEventTypeToText[item.eventType] || item.eventType}
                    sx={{
                      color: mapEventTypeToColor[item.eventType],
                      width: 'fit-content',
                      fontSize: 11,
                      height: 20,
                    }}
                    size='small'
                    variant='filled'
                  />
                  {/* Time */}
                  <Tooltip title={new Date(item.createdAt).toLocaleString()} placement='top'>
                    <Typography sx={{ fontSize: 11, color: '#9f9f9f' }}>{timeAgo(item.createdAt)}</Typography>
                  </Tooltip>
                  {item.readAt && (
                    <Typography sx={{ fontSize: 11, color: '#9f9f9f' }}>· read {timeAgo(item.readAt)}</Typography>
                  )}
                </Stack>

                {/* Repo name */}
                <Typography
                  sx={{
                    fontSize: 12,
                    textDecoration: 'underline',
                    display: 'inline',
                  }}
                >
                  {item.repoName}
                </Typography>

                {/* Issue title / number */}
                <Typography sx={{ fontSize: 12, fontStyle: 'italic' }}>
                  {item.issue.title}
                  <Typography component='span' sx={{ fontSize: 12, color: '#9f9f9f', display: 'inline' }}>
                    {' '}
                    <strong>
                      {item.commitSha ? item.commitSha.slice(0, 7) : item.issue.number ? `#${item.issue.number}` : ''}
                    </strong>
                  </Typography>
                </Typography>

                {/* Reason */}
                <Typography sx={{ fontSize: 12 }}>
                  <strong>{item.reason}</strong>
                </Typography>
              </Box>
            </Tooltip>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
