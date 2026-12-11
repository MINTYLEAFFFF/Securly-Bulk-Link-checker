import type { LinkBucket } from '../types';

export interface LinkCategoryDefinition {
  id: LinkBucket;
  label: string;
  shortLabel: string;
}

export const LINK_CATEGORIES: ReadonlyArray<LinkCategoryDefinition> = [
  { id: 'game', label: 'Game', shortLabel: 'Games' },
  { id: 'proxy', label: 'Proxy', shortLabel: 'Proxies' },
  { id: 'movie', label: 'Movie & Video', shortLabel: 'Movies' },
  { id: 'ai', label: 'AI', shortLabel: 'AI' },
  { id: 'social', label: 'Social & Chat', shortLabel: 'Social' },
  { id: 'music', label: 'Music & Audio', shortLabel: 'Music' },
  { id: 'education', label: 'Education', shortLabel: 'Education' },
  { id: 'coding', label: 'Coding & Dev', shortLabel: 'Coding' },
  { id: 'shopping', label: 'Shopping', shortLabel: 'Shopping' },
  { id: 'news', label: 'News & Media', shortLabel: 'News' },
  { id: 'sports', label: 'Sports', shortLabel: 'Sports' },
  { id: 'finance', label: 'Finance & Crypto', shortLabel: 'Finance' },
  { id: 'cloud', label: 'Cloud & Storage', shortLabel: 'Cloud' },
  { id: 'reading', label: 'Books & Comics', shortLabel: 'Reading' },
  { id: 'adult', label: 'Adult & Gambling', shortLabel: 'Adult' },
  { id: 'other', label: 'Other', shortLabel: 'Other' },
];

export const CORE_QUICK_BUCKETS: ReadonlyArray<LinkBucket> = [
  'game',
  'proxy',
  'movie',
  'ai',
];

export const LINK_CATEGORY_LABELS = Object.fromEntries(
  LINK_CATEGORIES.map((c) => [c.id, c.label]),
) as Record<LinkBucket, string>;
