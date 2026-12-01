/**
 * Per-repo list of release IDs already seen, so each release notifies once.
 * Same approach as `commitWatermarks`: the first check only records, it never floods.
 */
export type ReleaseWatermarksV1 = Record<string, number[]>;

const releaseWatermarks = storage.defineItem<ReleaseWatermarksV1>('local:releaseWatermarks', {
  defaultValue: {},
});

export default releaseWatermarks;
