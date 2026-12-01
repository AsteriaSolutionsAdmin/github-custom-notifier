/**
 * Per-repo list of commit SHAs already seen, so each commit notifies once.
 *
 * Uses "seen SHAs" instead of a timestamp because a commit's date is when it was
 * authored, which can be long before it was pushed.
 */
export type CommitWatermarksV1 = Record<string, string[]>;

const commitWatermarks = storage.defineItem<CommitWatermarksV1>('local:commitWatermarks', {
  defaultValue: {},
});

export default commitWatermarks;
