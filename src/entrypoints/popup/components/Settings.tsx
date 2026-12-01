import { useCallback, useEffect, useState } from 'react';
// Named imports from the ESM entry: the default-import deep paths resolve to CJS
// modules that Vite bundles as `{ default }` objects, which crashes React (error #130).
import {
  CancelOutlined as CancelOutlinedIcon,
  ArrowForwardIosSharp as ArrowForwardIosSharpIcon,
  InfoOutlined as InfoOutlinedIcon,
} from '@mui/icons-material';
import MuiAccordion, { AccordionProps } from '@mui/material/Accordion';
import MuiAccordionSummary, { AccordionSummaryProps } from '@mui/material/AccordionSummary';
import MuiAccordionDetails from '@mui/material/AccordionDetails';
import { debounce } from '@mui/material/utils';
import Autocomplete from '@mui/material/Autocomplete';
import TextField from '@mui/material/TextField';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Snackbar from '@mui/material/Snackbar';
import Alert from '@mui/material/Alert';
import Tooltip from '@mui/material/Tooltip';
import Switch from '@mui/material/Switch';
import { Button, SxProps, styled } from '@mui/material';

import useSettings from '@/src/lib/hooks/useSettings';
import { RepoSettingV1 } from '@/src/lib/storage/customNotificationSettings';
import { fetchLabels, searchRepos, searchUsers } from '@/src/lib/services-github';

const Accordion = styled((props: AccordionProps) => (
  <MuiAccordion disableGutters elevation={0} square {...(props || {})} />
))(({ theme }) => ({
  border: `1px solid ${theme.palette.divider}`,
  '&:not(:last-child)': {
    borderBottom: 0,
  },
  '&::before': {
    display: 'none',
  },
}));

const AccordionSummary = styled((props: AccordionSummaryProps) => (
  <MuiAccordionSummary expandIcon={<ArrowForwardIosSharpIcon sx={{ fontSize: '0.9rem' }} />} {...(props || {})} />
))(({ theme }) => ({
  backgroundColor: 'rgba(255, 255, 255, .05)',
  flexDirection: 'row-reverse',
  '& .MuiAccordionSummary-expandIconWrapper.Mui-expanded': {
    transform: 'rotate(90deg)',
  },
  '& .MuiAccordionSummary-content': {
    marginLeft: theme.spacing(1),
  },
}));

const AccordionDetails = styled(MuiAccordionDetails)(({ theme }) => ({
  padding: theme.spacing(1),
  borderTop: '1px solid rgba(0, 0, 0, .125)',
}));

const CssTextField = styled(TextField)`
  label.Mui-focused {
    color: #a0aab4;
  }
  label.MuiInputLabel-root {
    font-size: 14px;
  }
  .MuiInput-underline:after {
    border-bottom-color: #b2bac2;
  }
  .MuiFilledInput-root {
    font-size: 12px;
  }
`;

function CustomSearchInput({
  id,
  handleSelected,
  handleSingleChanged,
  repoName,
  value,
  part,
  sx,
  multiple = false,
  disabled = false,
  placeholder = 'Search',
}: {
  id: string;
  handleSelected?: (value: string[]) => void;
  handleSingleChanged?: (value: string) => void;
  repoName?: string;
  value?: string[];
  part: 'labeled' | 'mentioned' | 'customCommented' | 'name' | 'assigned' | 'reviewRequested' | 'stateChanges';
  multiple?: boolean;
  disabled?: boolean;
  placeholder?: string;
  sx?: SxProps;
}) {
  const [inputValue, setInputValue] = useState('');
  const [options, setOptions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const labelText = {
    labeled: 'Labeled',
    mentioned: 'Mentioned',
    customCommented: 'Commented',
    name: 'Search',
    assigned: 'Assignee',
    reviewRequested: 'Reviewer',
    stateChanges: 'State',
  }[part];

  const fetchOptions = useCallback(
    debounce(async (text: string) => {
      setLoading(true);
      setError('');
      try {
      if (part === 'name') {
        const data = await searchRepos(text);
        setOptions(data.items.map((repo) => repo.full_name));
      } else if (part === 'labeled') {
        const data = await fetchLabels(repoName || '');
        setOptions(data.map(({ name }) => name) || []);
      } else if (part === 'mentioned' || part === 'assigned' || part === 'reviewRequested') {
        // typed text first so `*` (anyone) or a known login can be added without search
        const data = text === '*' ? { items: [] } : await searchUsers(text);
        const logins = data.items.map((user: { login: string }) => user.login);
        setOptions(part === 'mentioned' ? logins : [text, ...logins.filter((l: string) => l !== text)]);
      } else if (part === 'customCommented') {
        setOptions([text]);
      }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    }, 400),
    []
  );

  useEffect(() => {
    if (part === 'stateChanges') {
      setOptions(['closed', 'reopened', 'merged']);
      return;
    }
    setOptions([]);

    if (!inputValue) {
      fetchOptions.clear();
      setLoading(false);
      return;
    }

    fetchOptions(inputValue);
  }, [inputValue]);

  return (
    <Autocomplete
      multiple={multiple}
      includeInputInList
      id={id}
      size='small'
      aria-placeholder={placeholder}
      disabled={disabled}
      sx={{
        ...sx,
      }}
      value={value}
      loading={loading}
      open={open}
      onOpen={() => {
        setOpen(true);
      }}
      onClose={() => {
        setOpen(false);
      }}
      onFocus={() => {
        setOpen(true);
      }}
      freeSolo={part === 'name'}
      noOptionsText={error || 'No Options'}
      // on user input change, search
      onInputChange={(event, newInputValue) => {
        setInputValue(newInputValue);
        // allow typing owner/repo directly, even if search returns nothing
        if (part === 'name' && handleSingleChanged) handleSingleChanged(newInputValue.trim());
      }}
      options={options}
      // on selected or value change
      onChange={(event, newValue, reason) => {
        if (!newValue) return;
        if (reason === 'selectOption') {
          // only call changed callbacks when selected
          if (multiple && handleSelected && Array.isArray(newValue)) {
            // multiple select
            handleSelected(newValue);
          } else if (handleSingleChanged && !Array.isArray(newValue)) {
            // single select
            handleSingleChanged(newValue);
          }
        } else if (reason === 'removeOption') {
          if (multiple && handleSelected && Array.isArray(newValue)) {
            handleSelected(newValue);
          } else if (handleSingleChanged) {
            handleSingleChanged('');
          }
        } else if (reason === 'clear') {
          if (multiple && handleSelected) {
            handleSelected([]);
          } else if (handleSingleChanged) {
            handleSingleChanged('');
          }
        }
      }}
      renderTags={(value: readonly string[], getTagProps) =>
        value.map((option: string, index: number) => (
          <Chip variant='outlined' size='small' label={option} {...getTagProps({ index })} />
        ))
      }
      renderInput={(params) => (
        <CssTextField
          {...params}
          size={params.size}
          variant='filled'
          label={labelText}
          placeholder={placeholder}
          error={!!error}
          helperText={error || undefined}
        />
      )}
    />
  );
}

const rowSx = { mt: '8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', rowGap: '4px' };

function RowTitle({ title, tip }: { title: string; tip?: string }) {
  return (
    <h5 style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
      {title}
      {tip && (
        <Tooltip title={tip} arrow placement='top'>
          <InfoOutlinedIcon sx={{ fontSize: '0.9rem' }} />
        </Tooltip>
      )}
    </h5>
  );
}

type ListPart = 'labeled' | 'mentioned' | 'customCommented' | 'assigned' | 'reviewRequested' | 'stateChanges';

const LIST_ROWS: { part: ListPart; title: string; tip?: string; placeholder: string }[] = [
  { part: 'labeled', title: 'Labeled', placeholder: 'e.g. good first issue, help wanted' },
  { part: 'mentioned', title: 'Mentioned', placeholder: 'e.g. qiweiii' },
  {
    part: 'customCommented',
    title: 'Commented',
    tip: 'Match text in new issue description and comments. Use * to match any text, or /regex/i for a case-insensitive regular expression',
    placeholder: 'e.g. urgent, /bug|crash/i',
  },
  {
    part: 'assigned',
    title: 'Assigned',
    tip: 'Notify when an issue/PR is assigned to one of these users. Use * for anyone',
    placeholder: 'e.g. your-username',
  },
  {
    part: 'reviewRequested',
    title: 'Review req.',
    tip: 'Notify when a PR review is requested from one of these users (or team slugs). Use * for anyone',
    placeholder: 'e.g. your-username',
  },
  {
    part: 'stateChanges',
    title: 'State',
    tip: 'Notify when an issue/PR is closed, reopened or merged',
    placeholder: 'closed, reopened, merged',
  },
];

const TOGGLE_ROWS: { key: 'commits' | 'releases'; title: string; tip: string }[] = [
  { key: 'commits', title: 'Commits', tip: 'Notify on every new commit pushed to the default branch' },
  { key: 'releases', title: 'Releases', tip: 'Notify when a new release or pre-release is published' },
];

function RepoItem({
  repoName,
  settings,
  deleteItem,
  handleChange,
}: {
  repoName: string;
  settings?: RepoSettingV1;
  deleteItem: (name: string) => void;
  handleChange: (settings: Partial<Omit<RepoSettingV1, 'createdAt'>>) => void;
}) {
  const activeCount =
    LIST_ROWS.reduce((n, r) => n + ((settings?.[r.part] as string[] | undefined)?.length ? 1 : 0), 0) +
    TOGGLE_ROWS.reduce((n, r) => n + (settings?.[r.key] ? 1 : 0), 0);

  return (
    <Accordion
      sx={{
        'h5,h6': {
          margin: 0,
        },
      }}
    >
      <AccordionSummary aria-controls={`${repoName}-content`} id={`${repoName}-header`}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: '6px', width: '100%' }}>
          <h5 style={{ opacity: settings?.muted ? 0.5 : 1 }}>{repoName}</h5>
          {settings?.muted ? (
            <Chip label='Paused' size='small' sx={{ height: 18, fontSize: 10 }} />
          ) : (
            <Chip label={`${activeCount} active`} size='small' variant='outlined' sx={{ height: 18, fontSize: 10 }} />
          )}
        </Box>
      </AccordionSummary>
      <AccordionDetails
        sx={{
          mb: '8px',
        }}
      >
        <CancelOutlinedIcon
          onClick={() => deleteItem(repoName)}
          sx={{ position: 'absolute', top: '12px', right: '12px', cursor: 'pointer' }}
        />
        {LIST_ROWS.map((row) => (
          <Box sx={rowSx} key={row.part}>
            <RowTitle title={row.title} tip={row.tip} />
            <CustomSearchInput
              repoName={repoName}
              id={`gh-custom-notifier-${row.part}-${repoName || ''}`}
              handleSelected={(value) => handleChange({ [row.part]: value })}
              value={(settings?.[row.part] as string[] | undefined) || []}
              multiple
              part={row.part}
              placeholder={row.placeholder}
              sx={{ ml: 2, width: '205px' }}
            />
          </Box>
        ))}
        {TOGGLE_ROWS.map((row) => (
          <Box sx={rowSx} key={row.key}>
            <RowTitle title={row.title} tip={row.tip} />
            <Switch
              size='small'
              checked={!!settings?.[row.key]}
              onChange={(e) => handleChange({ [row.key]: e.target.checked })}
            />
          </Box>
        ))}
        <Box sx={rowSx}>
          <RowTitle title='Pause repo' tip='Stop polling this repo without losing its settings' />
          <Switch size='small' checked={!!settings?.muted} onChange={(e) => handleChange({ muted: e.target.checked })} />
        </Box>
      </AccordionDetails>
    </Accordion>
  );
}

export default function Settings() {
  const [repoNameInput, setRepoNameInput] = useState('');
  const [openAlert, setOpenAlert] = useState(false);
  const [settings, setSettings] = useSettings({ onSave: () => setOpenAlert(true) });

  const valdiateRepoName = (name: string) => {
    if (name.includes('/')) {
      return true;
    }
    return false;
  };

  const addItem = (name: string) => {
    if (!settings) return;
    // if exists, do nothing
    if (Object.keys(settings.repos).includes(name)) return;

    setSettings((settings) => ({
      repos: {
        ...settings?.repos,
        [name]: {
          labeled: [],
          mentioned: [],
          customCommented: [],
          createdAt: Date.now(),
        },
      },
    }));
  };

  const deleteItem = (name: string) => {
    if (!settings) return;
    setSettings((settings) => {
      const newRepos = { ...settings?.repos };
      delete newRepos[name];
      return {
        repos: newRepos,
      };
    });
  };

  return (
    <div>
      <Box
        sx={{
          my: '8px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Snackbar
          anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
          open={openAlert}
          onClose={() => setOpenAlert(false)}
          autoHideDuration={3000}
        >
          <Alert onClose={() => setOpenAlert(false)} severity='success' variant='filled' sx={{ width: '80%' }}>
            Saved! 🎉 (Applies to Future Updates)
          </Alert>
        </Snackbar>

        <CustomSearchInput
          id={`gh-custom-notifier-repo-name`}
          handleSingleChanged={(name) => setRepoNameInput(name)}
          part='name'
          placeholder='e.g. qiweiii/github-custom-notifier'
          sx={{
            width: '200px',
            mr: '10px',
          }}
        />
        <Button
          onClick={() => addItem(repoNameInput)}
          disabled={!valdiateRepoName(repoNameInput)}
          variant='outlined'
          sx={{ textTransform: 'none', padding: '8px', fontSize: 14 }}
        >
          Add Repository
        </Button>
      </Box>

      {Object.entries(settings?.repos || {})
        .sort((a, b) => a[1].createdAt - b[1].createdAt)
        .map(([repoName, settings]) => (
          <RepoItem
            key={repoName}
            repoName={repoName}
            settings={settings}
            deleteItem={deleteItem}
            handleChange={(settings) => {
              setSettings((prevState) => {
                if (!prevState) return prevState;
                return {
                  ...prevState,
                  repos: {
                    ...prevState.repos,
                    [repoName]: {
                      ...prevState.repos[repoName],
                      ...settings,
                    },
                  },
                };
              });
            }}
          />
        ))}
    </div>
  );
}
