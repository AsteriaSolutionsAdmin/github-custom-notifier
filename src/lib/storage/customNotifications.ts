/**
 * Store info related to notification list in popup.
 *
 * Only matched events will be stored in this storage.
 * Opening an item or marking it read sets `readAt`; the item stays in the list (shown dimmed)
 * until the user clears read items or READ_RETENTION_MS passes.
 */

import { renderCount } from '../services-ext';
import { logger } from '../util';

/**
 * @deprecated - event based notification item is btter
 */
type IssueOrPrV1 = {
  number: number;
  isPr: boolean;
  title: string;
  body?: string;
  assignees?: {
    name: string;
    avatar_url: string;
  }[];
  labels?: {
    name: string;
  }[];
  comments?: {
    [id: string]: {
      body: string;
    };
  };
  review_comments?: {
    [id: string]: {
      body: string;
    };
  };
  status: string;
  // notification management fields👇
  read: {
    value: boolean;
    updatedAt: string;
  };
  muted: {
    value: boolean;
    updatedAt: string;
  };
};

/**
 * Event based nofitication item
 */
export type NotifyItemV1 = {
  id: string;
  /**
   * See GitHub issue event types: <https://docs.github.com/en/rest/using-the-rest-api/issue-event-types?apiVersion=2022-11-28>
   */
  eventType: string;
  /**
   * reason of notification to be displayed
   */
  reason: string;
  /**
   * The real created/updated time based on Github event
   */
  createdAt: number;
  /**
   * Repo full name
   */
  repoName: string;
  /**
   * link to comment, label, mention etc
   */
  link: string;
  issue: {
    number: number;
    /**
     * Note that this could be empty string ''
     */
    title: string;
  };
  /**
   * Set for commit notifications (eventType `commit`), shown instead of the issue number
   */
  commitSha?: string;
  /** When the user read it (opened or marked read); unset means unread */
  readAt?: number;
};

/** Read items are kept this long, then dropped automatically */
export const READ_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

/** Drop read items older than the retention window (mutates `data`). */
const pruneRead = (data: CustomNotificationsV1['data'], now = Date.now()) => {
  for (const repoName in data) {
    data[repoName].notifyItems = data[repoName].notifyItems.filter(
      (item) => !item.readAt || item.readAt > now - READ_RETENTION_MS
    );
  }
};

export type CustomNotificationsV1 = {
  lastFetched: number;
  readItemIn24Hrs:
    | {
        id: string;
        readAt: number;
      }[]
    | undefined;
  data: {
    [repoName: string]: {
      notifyItems: NotifyItemV1[];
    };
  };
};

const customNotifications = storage.defineItem<CustomNotificationsV1>('local:customNotifications', {
  defaultValue: {
    lastFetched: 0,
    readItemIn24Hrs: [],
    data: {},
  },
});

/**
 * Save notification item by repo.
 * Deduplication is handled in this functions, if item already exists then it will be replaced.
 */
export const saveNotifyItemByRepo = async (repoName: string, notifyItem: NotifyItemV1) => {
  const { data, lastFetched, readItemIn24Hrs } = await customNotifications.getValue();
  if (!data[repoName]) {
    data[repoName] = {
      notifyItems: [],
    };
  }

  // items cleared from the list in the last 24 hours should not come back
  if (readItemIn24Hrs?.some((item) => item.id === notifyItem.id)) {
    return;
  }

  // Deduplication (a re-detected item keeps its read state)
  const notifyItems = data[repoName].notifyItems;
  const index = notifyItems.findIndex((item) => item.id === notifyItem.id);
  if (index !== -1) {
    notifyItems[index] = { ...notifyItem, readAt: notifyItems[index].readAt };
  } else {
    notifyItems.push(notifyItem);
  }

  pruneRead(data);
  logger.info({ data }, `[storage:customNotifications] Saved notification item by repo: ${repoName}`);

  // Finally save
  await customNotifications.setValue({ data, lastFetched, readItemIn24Hrs });
};

/**
 * Set or clear `readAt` on items. Read items stay in the list (shown dimmed in the popup).
 */
export const setItemsRead = async (ids: string[], read: boolean) => {
  if (!ids.length) return;
  const idSet = new Set(ids);
  const value = await customNotifications.getValue();
  const now = Date.now();
  for (const repoName in value.data) {
    for (const item of value.data[repoName].notifyItems) {
      if (!idSet.has(item.id)) continue;
      if (read) item.readAt = item.readAt || now;
      else delete item.readAt;
    }
  }
  pruneRead(value.data, now);
  await customNotifications.setValue(value);
  // side effect to update unread count on extension badge
  const { unReadCount } = await getUnreadInfo();
  renderCount(unReadCount);
};

export const markItemRead = (id: string) => setItemsRead([id], true);

/**
 * Get unread info from storage.
 */
export const getUnreadInfo = async () => {
  const { lastFetched, data } = await customNotifications.getValue();
  let unReadCount = 0;
  let hasUpdatesAfterLastFetchedTime = false;
  /** unread items only */
  const items: NotifyItemV1[] = [];
  /** unread and read */
  const allItems: NotifyItemV1[] = [];
  for (const repoName in data) {
    const repoData = data[repoName];
    const notifyItems = repoData.notifyItems;
    for (const item of notifyItems) {
      allItems.push(item);
      if (item.readAt) continue;
      unReadCount++;
      items.push(item);
      if (item.createdAt > lastFetched) {
        hasUpdatesAfterLastFetchedTime = true;
      }
    }
  }
  logger.info(
    {
      unReadCount,
      hasUpdatesAfterLastFetchedTime,
      items,
    },
    '[storage:customNotifications] Get unread info'
  );
  return { unReadCount, hasUpdatesAfterLastFetchedTime, items, allItems };
};

export default customNotifications;

/**
 * Remove items from the list for good (used by "Clear read"). They are remembered for 24 hours
 * so a poll that sees the same event again does not bring them back.
 */
export const removeNotifyItemsByIds = async (ids: string[]) => {
  if (!ids.length) return;
  const idSet = new Set(ids);
  const { data, readItemIn24Hrs, lastFetched } = await customNotifications.getValue();
  for (const repoName in data) {
    data[repoName].notifyItems = data[repoName].notifyItems.filter((item) => !idSet.has(item.id));
  }
  const now = Date.now();
  const updatedReadArray = (readItemIn24Hrs || []).filter((item) => item.readAt > now - DAY);
  for (const id of ids) updatedReadArray.push({ id, readAt: now });

  await customNotifications.setValue({ data, lastFetched, readItemIn24Hrs: updatedReadArray });
  const { unReadCount } = await getUnreadInfo();
  renderCount(unReadCount);
};
