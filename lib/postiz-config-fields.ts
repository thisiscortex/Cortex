// Curated Postiz social-provider credentials, exposed as a sectioned form and
// written to the user-owned `postiz.local.env` (never clobbered by Repair).
// The exact keys mirror what the Postiz image reads (process.env.*). Each
// Most providers need their own developer app; Postiz's Facebook Business
// Instagram flow deliberately shares the Facebook Meta app. OAuth redirects are
//   http://localhost:<port>/integrations/social/<platform>
//
// No node imports — safe to import from client components as well as server code.

export type PostizFieldType = 'text' | 'secret';

export interface PostizField {
  key: string;
  label: string;
  type: PostizFieldType;
  help?: string;
}

export interface PostizFieldGroup {
  id: string;
  title: string;
  /** One-line description (where to create the app). */
  blurb?: string;
  /** Verified provider setup guide in the official Postiz documentation, if published. */
  docsUrl?: string;
  /** Whether Cortex exposes native provider-console capture for this group. */
  capture?: boolean;
  fields: PostizField[];
}

export const POSTIZ_FIELD_GROUPS: PostizFieldGroup[] = [
  {
    id: 'facebook',
    title: 'Facebook Page',
    blurb: 'Create an app at developers.facebook.com/apps (add the Facebook Login product).',
    docsUrl: 'https://docs.postiz.com/providers/facebook',
    capture: true,
    fields: [
      { key: 'FACEBOOK_APP_ID', label: 'App ID', type: 'text' },
      { key: 'FACEBOOK_APP_SECRET', label: 'App Secret', type: 'secret' },
    ],
  },
  {
    id: 'instagram',
    title: 'Instagram (Facebook Business)',
    blurb: 'Shares the Facebook App ID and Secret; Cortex verifies the Instagram permissions on that Meta app.',
    docsUrl: 'https://docs.postiz.com/providers/instagram',
    capture: true,
    fields: [
      { key: 'FACEBOOK_APP_ID', label: 'Shared Facebook App ID', type: 'text' },
      { key: 'FACEBOOK_APP_SECRET', label: 'Shared Facebook App Secret', type: 'secret' },
    ],
  },
  {
    id: 'instagram-standalone',
    title: 'Instagram (Standalone)',
    blurb: 'For Postiz’s direct Instagram Business Login flow; uses the Instagram App ID and Secret from Meta’s Instagram API setup.',
    docsUrl: 'https://docs.postiz.com/providers/instagram',
    capture: false,
    fields: [
      { key: 'INSTAGRAM_APP_ID', label: 'Instagram App ID', type: 'text' },
      { key: 'INSTAGRAM_APP_SECRET', label: 'Instagram App Secret', type: 'secret' },
    ],
  },
  {
    id: 'x',
    title: 'X (Twitter)',
    blurb: 'Create a project/app at developer.x.com and use its API key & secret.',
    docsUrl: 'https://docs.postiz.com/providers/x-twitter',
    capture: true,
    fields: [
      { key: 'X_API_KEY', label: 'API Key', type: 'secret' },
      { key: 'X_API_SECRET', label: 'API Secret', type: 'secret' },
    ],
  },
  {
    id: 'linkedin',
    title: 'LinkedIn',
    blurb: 'Create an app at linkedin.com/developers/apps.',
    docsUrl: 'https://docs.postiz.com/providers/linkedin',
    capture: true,
    fields: [
      { key: 'LINKEDIN_CLIENT_ID', label: 'Client ID', type: 'text' },
      { key: 'LINKEDIN_CLIENT_SECRET', label: 'Client Secret', type: 'secret' },
    ],
  },
  {
    id: 'youtube',
    title: 'YouTube (Google)',
    blurb: 'Create OAuth credentials at console.cloud.google.com/apis/credentials.',
    docsUrl: 'https://docs.postiz.com/providers/youtube',
    capture: true,
    fields: [
      { key: 'YOUTUBE_CLIENT_ID', label: 'Client ID', type: 'text' },
      { key: 'YOUTUBE_CLIENT_SECRET', label: 'Client Secret', type: 'secret' },
    ],
  },
  {
    id: 'tiktok',
    title: 'TikTok',
    blurb: 'Create an app at developers.tiktok.com.',
    docsUrl: 'https://docs.postiz.com/providers/tiktok',
    capture: true,
    fields: [
      { key: 'TIKTOK_CLIENT_ID', label: 'Client Key', type: 'text' },
      { key: 'TIKTOK_CLIENT_SECRET', label: 'Client Secret', type: 'secret' },
    ],
  },
  {
    id: 'threads',
    title: 'Threads',
    blurb: 'Uses a Meta app with the Threads API enabled.',
    docsUrl: 'https://docs.postiz.com/providers/threads',
    fields: [
      { key: 'THREADS_APP_ID', label: 'App ID', type: 'text' },
      { key: 'THREADS_APP_SECRET', label: 'App Secret', type: 'secret' },
    ],
  },
  {
    id: 'reddit',
    title: 'Reddit',
    blurb: 'Create an app at reddit.com/prefs/apps (type: web app).',
    docsUrl: 'https://docs.postiz.com/providers/reddit',
    fields: [
      { key: 'REDDIT_CLIENT_ID', label: 'Client ID', type: 'text' },
      { key: 'REDDIT_CLIENT_SECRET', label: 'Client Secret', type: 'secret' },
    ],
  },
  {
    id: 'pinterest',
    title: 'Pinterest',
    blurb: 'Create an app at developers.pinterest.com.',
    docsUrl: 'https://docs.postiz.com/providers/pinterest',
    fields: [
      { key: 'PINTEREST_CLIENT_ID', label: 'App ID', type: 'text' },
      { key: 'PINTEREST_CLIENT_SECRET', label: 'App Secret', type: 'secret' },
    ],
  },
  {
    id: 'discord',
    title: 'Discord',
    blurb: 'Create an app at discord.com/developers/applications.',
    docsUrl: 'https://docs.postiz.com/providers/discord',
    fields: [
      { key: 'DISCORD_CLIENT_ID', label: 'Client ID', type: 'text' },
      { key: 'DISCORD_CLIENT_SECRET', label: 'Client Secret', type: 'secret' },
      { key: 'DISCORD_BOT_TOKEN_ID', label: 'Bot Token', type: 'secret' },
    ],
  },
  {
    id: 'telegram',
    title: 'Telegram',
    blurb: 'Create a bot with @BotFather and paste its token.',
    docsUrl: 'https://docs.postiz.com/providers/telegram',
    fields: [
      { key: 'TELEGRAM_TOKEN', label: 'Bot Token', type: 'secret' },
    ],
  },
  {
    id: 'mastodon',
    title: 'Mastodon',
    blurb: 'Register an application on your Mastodon instance (Preferences → Development).',
    docsUrl: 'https://docs.postiz.com/providers/mastodon',
    fields: [
      { key: 'MASTODON_URL', label: 'Instance URL', type: 'text', help: 'e.g. https://mastodon.social' },
      { key: 'MASTODON_CLIENT_ID', label: 'Client Key', type: 'text' },
      { key: 'MASTODON_CLIENT_SECRET', label: 'Client Secret', type: 'secret' },
    ],
  },
  {
    id: 'linkedin-page',
    title: 'LinkedIn Page',
    blurb: 'Uses the same LinkedIn developer app credentials as LinkedIn.',
    docsUrl: 'https://docs.postiz.com/providers/linkedin',
    fields: [
      { key: 'LINKEDIN_CLIENT_ID', label: 'Shared Client ID', type: 'text' },
      { key: 'LINKEDIN_CLIENT_SECRET', label: 'Shared Client Secret', type: 'secret' },
    ],
  },
  {
    id: 'google-my-business',
    title: 'Google My Business',
    blurb: 'Create OAuth credentials in Google Cloud; YouTube credentials are used as a fallback.',
    docsUrl: 'https://docs.postiz.com/providers/google-my-business',
    fields: [
      { key: 'GOOGLE_GMB_CLIENT_ID', label: 'Google Client ID', type: 'text' },
      { key: 'GOOGLE_GMB_CLIENT_SECRET', label: 'Google Client Secret', type: 'secret' },
    ],
  },
  {
    id: 'dribbble', title: 'Dribbble', blurb: 'Create an OAuth app at Dribbble.', docsUrl: 'https://docs.postiz.com/providers/dribbble',
    fields: [{ key: 'DRIBBBLE_CLIENT_ID', label: 'Client ID', type: 'text' }, { key: 'DRIBBBLE_CLIENT_SECRET', label: 'Client Secret', type: 'secret' }],
  },
  {
    id: 'slack', title: 'Slack', blurb: 'Create a Slack app with OAuth and signing credentials.', docsUrl: 'https://docs.postiz.com/providers/slack',
    fields: [{ key: 'SLACK_ID', label: 'Client ID', type: 'text' }, { key: 'SLACK_SECRET', label: 'Client Secret', type: 'secret' }, { key: 'SLACK_SIGNING_SECRET', label: 'Signing Secret', type: 'secret' }],
  },
  {
    id: 'kick', title: 'Kick', blurb: 'Create a Kick application and supply its OAuth credentials.',
    fields: [{ key: 'KICK_CLIENT_ID', label: 'Client ID', type: 'text' }, { key: 'KICK_SECRET', label: 'Client Secret', type: 'secret' }],
  },
  {
    id: 'twitch', title: 'Twitch', blurb: 'Create a Twitch developer application.',
    fields: [{ key: 'TWITCH_CLIENT_ID', label: 'Client ID', type: 'text' }, { key: 'TWITCH_CLIENT_SECRET', label: 'Client Secret', type: 'secret' }],
  },
  {
    id: 'vk', title: 'VK', blurb: 'Create a VK application and enter its application ID.',
    fields: [{ key: 'VK_ID', label: 'Application ID', type: 'text' }],
  },
  {
    id: 'mewe', title: 'MeWe', blurb: 'Create a MeWe app and supply its app ID and API key.', docsUrl: 'https://docs.postiz.com/providers/mewe',
    fields: [{ key: 'MEWE_APP_ID', label: 'App ID', type: 'text' }, { key: 'MEWE_API_KEY', label: 'API Key', type: 'secret' }, { key: 'MEWE_HOST', label: 'API Host (optional)', type: 'text' }],
  },
  {
    id: 'whop', title: 'Whop', blurb: 'Create a Whop developer app and enter its client ID.', docsUrl: 'https://docs.postiz.com/providers/whop', capture: true,
    fields: [{ key: 'WHOP_CLIENT_ID', label: 'Client ID', type: 'text' }],
  },
  {
    id: 'tumblr', title: 'Tumblr', blurb: 'Create a Tumblr OAuth application and enter its credentials.',
    fields: [{ key: 'TUMBLR_CLIENT_ID', label: 'Client ID', type: 'text' }, { key: 'TUMBLR_CLIENT_SECRET', label: 'Client Secret', type: 'secret' }],
  },
  {
    id: 'bluesky', title: 'Bluesky', blurb: 'Connect directly in Postiz using your Bluesky account or app password.', docsUrl: 'https://docs.postiz.com/providers/bluesky', fields: [],
  },
  {
    id: 'lemmy', title: 'Lemmy', blurb: 'Connect your Lemmy instance directly in Postiz.', fields: [],
  },
  {
    id: 'farcaster', title: 'Farcaster', blurb: 'Create Neynar credentials for the Farcaster integration.', docsUrl: 'https://docs.postiz.com/providers/farcaster',
    fields: [{ key: 'NEYNAR_CLIENT_ID', label: 'Neynar Client ID', type: 'text' }, { key: 'NEYNAR_SECRET_KEY', label: 'Neynar API Key', type: 'secret' }],
  },
  {
    id: 'nostr', title: 'Nostr', blurb: 'Connect a Nostr account directly in Postiz.', fields: [],
  },
  {
    id: 'medium', title: 'Medium', blurb: 'Connect your Medium account directly in Postiz.', fields: [],
  },
  {
    id: 'devto', title: 'Dev.to', blurb: 'Connect your Dev.to account directly in Postiz.', fields: [],
  },
  {
    id: 'hashnode', title: 'Hashnode', blurb: 'Connect your Hashnode account directly in Postiz.', fields: [],
  },
  {
    id: 'wordpress', title: 'WordPress', blurb: 'Connect your WordPress site, username, and application password in Postiz.', fields: [],
  },
  {
    id: 'listmonk', title: 'ListMonk', blurb: 'Connect your ListMonk server directly in Postiz.', fields: [],
  },
  {
    id: 'moltbook', title: 'Moltbook', blurb: 'Register or connect your Moltbook account directly in Postiz.', fields: [],
  },
  {
    id: 'skool', title: 'Skool', blurb: 'Connect your Skool account directly in Postiz.', docsUrl: 'https://docs.postiz.com/providers/skool', fields: [],
  },
];

export const POSTIZ_SECRET_KEYS = new Set(
  POSTIZ_FIELD_GROUPS.flatMap((group) =>
    group.fields.filter((field) => field.type === 'secret').map((field) => field.key),
  ),
);

export const POSTIZ_CURATED_KEYS = new Set(
  POSTIZ_FIELD_GROUPS.flatMap((group) => group.fields.map((field) => field.key)),
);

export function findPostizField(key: string): PostizField | undefined {
  for (const group of POSTIZ_FIELD_GROUPS) {
    const field = group.fields.find((f) => f.key === key);
    if (field) return field;
  }
  return undefined;
}
