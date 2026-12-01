export type RepoSettingV1 = {
  /**
   * Notify when someone labeled [good-first-issue, help-wanted, etc]
   */
  labeled: string[];
  /**
   * Notify when someone mentioned [username, xyz, etc], usernames without `@`
   */
  mentioned: string[]; // @username, @xyz
  /**
   * Notify when someone commented with [urgent, qiwei-yang, etc]
   * Here, 'custom' means it it not GitHub's default event `commented` event type.
   */
  customCommented: string[]; // text to match in comment body: XXComponent, urgent, etc
  /**
   * Notify on every new commit pushed to the default branch
   */
  commits?: boolean;
  /**
   * Notify when an issue/PR is assigned to [username, ...]
   */
  assigned?: string[];
  /**
   * Notify when a review is requested from [username, ...] on a PR
   */
  reviewRequested?: string[];
  /**
   * Notify on issue/PR state changes: closed, reopened, merged
   */
  stateChanges?: string[];
  /**
   * Notify on every new published release
   */
  releases?: boolean;
  /**
   * Paused repos are skipped during polling, settings are kept
   */
  muted?: boolean;
  /**
   * Timestamp when this setting was created by user
   */
  createdAt: number;
};

export type CustomNotificationSettingsV1 = {
  /**
   * { repoFullName: RepoSetting, ... }
   */
  repos: Record<string, RepoSettingV1>;
};

const customNotificationSettings = storage.defineItem<CustomNotificationSettingsV1>(
  'local:customNotificationSettings',
  {
    defaultValue: {
      repos: {},
    },
  }
);

export default customNotificationSettings;
