import type { Feed } from '@/types/feed';

/** Broad interests a newcomer can choose from, and the feed categories behind them. */
export const TOPICS = {
  ai: ['AI & Machine Learning', 'Research & Academia'],
  code: [
    'Core Programming Languages',
    'Web Development & Programming',
    'TypeScript & JavaScript Ecosystem',
  ],
  cloud: ['Cloud Native, DevOps & SRE'],
  systems: ['Architecture & System Design', 'Engineering Blogs - Big Tech'],
  security: ['Cybersecurity & InfoSec'],
  tools: ['Official Documentation', 'Official Updates', 'Open Source & Developer Tools'],
  industry: [
    'Tech Strategy & Engineering Management',
    'Individual Engineers & Thought Leaders',
    'Platform Aggregators',
  ],
} as const satisfies Record<string, readonly string[]>;

export type Topic = keyof typeof TOPICS;
export const TOPIC_KEYS = Object.keys(TOPICS) as Topic[];

export function topicOf(category: string): Topic | undefined {
  return TOPIC_KEYS.find((topic) => (TOPICS[topic] as readonly string[]).includes(category));
}

/** Subscribed feeds that belong to none of the chosen topics. Unknown categories stay. */
export function feedsOutside(feeds: Feed[], chosen: Topic[]): Feed[] {
  return feeds.filter((feed) => {
    const topic = topicOf(feed.category);
    return feed.is_subscribed && !!topic && !chosen.includes(topic);
  });
}
