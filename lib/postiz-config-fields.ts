/**
 * Curated Postiz credential groups. Client + server safe (no node imports).
 *
 * `label`/`blurb` stay English as the fallback; `labelKey`/`blurbKey` point at
 * the `appstore` message namespace so the config modal renders them through
 * next-intl (`t(labelKey)`). Server code keeps using `key` only.
 */

export type PostizFieldType = 'secret' | 'text';

export interface PostizField {
  key: string;
  label: string;
  /** next-intl key in the `appstore` namespace (optional; falls back to `label`). */
  labelKey?: string;
  type: PostizFieldType;
  help?: string;
}

export interface PostizFieldGroup {
  id: string;
  title: string;
  blurb: string;
  /** next-intl key in the `appstore` namespace (optional; falls back to `blurb`). */
  blurbKey?: string;
  footer?: string;
  docSlug: string;
  /** Verified provider setup guide in the official Postiz documentation, if published. */
  docsUrl?: string;
  /** Whether Cortex exposes native provider-console capture for this group. */
  capture?: boolean;
  fields: PostizField[];
}

export const POSTIZ_FIELD_GROUPS: PostizFieldGroup[] = [
  {
    id: 'facebook', title: 'Facebook Page', blurb: 'Create an app at developers.facebook.com/apps (add the Facebook Login product).', blurbKey: 'postizBlurb_facebook', footer: 'Platform integ. guide', docSlug: 'facebook', docsUrl: 'https://docs.postiz.com/providers/facebook', capture: true,
    fields: [
      { key: 'FACEBOOK_APP_ID', label: 'App ID', labelKey: 'postizLabel_appId', type: 'text' },
      { key: 'FACEBOOK_APP_SECRET', label: 'App Secret', labelKey: 'postizLabel_appSecret', type: 'secret' },
    ],
  },
  {
    id: 'instagram', title: 'Instagram Business', blurb: 'Shares the Facebook App ID and Secret; Cortex verifies the Instagram permissions on that Meta app.', blurbKey: 'postizBlurb_instagram', docSlug: 'instagram', docsUrl: 'https://docs.postiz.com/providers/instagram', capture: true,
    fields: [
      { key: 'FACEBOOK_APP_ID', label: 'Shared Facebook App ID', labelKey: 'postizLabel_sharedFbAppId', type: 'text' },
      { key: 'FACEBOOK_APP_SECRET', label: 'Shared Facebook App Secret', labelKey: 'postizLabel_sharedFbAppSecret', type: 'secret' },
    ],
  },
  {
    id: 'instagram-standalone', title: 'Instagram (Facebook Business)', blurb: "For Postiz's direct Instagram Business Login flow; uses the Instagram App ID and Secret from Meta's Instagram API setup.", blurbKey: 'postizBlurb_instagram_standalone', docSlug: 'instagram', docsUrl: 'https://docs.postiz.com/providers/instagram', capture: false,
    fields: [
      { key: 'INSTAGRAM_APP_ID', label: 'Instagram App ID', labelKey: 'postizLabel_igAppId', type: 'text' },
      { key: 'INSTAGRAM_APP_SECRET', label: 'Instagram App Secret', labelKey: 'postizLabel_igAppSecret', type: 'secret' },
    ],
  },
  {
    id: 'x', title: 'X (Twitter)', blurb: 'Create a project/app at developer.x.com and use its API key & secret.', blurbKey: 'postizBlurb_x', docSlug: 'x', docsUrl: 'https://docs.postiz.com/providers/x-twitter', capture: true,
    fields: [
      { key: 'X_API_KEY', label: 'API Key', labelKey: 'postizLabel_apiKey', type: 'text' },
      { key: 'X_API_SECRET', label: 'API Secret', labelKey: 'postizLabel_apiSecret', type: 'secret' },
    ],
  },
  {
    id: 'linkedin', title: 'LinkedIn', blurb: 'Create an app at linkedin.com/developers/apps.', blurbKey: 'postizBlurb_linkedin', docSlug: 'linkedin', docsUrl: 'https://docs.postiz.com/providers/linkedin', capture: true,
    fields: [
      { key: 'LINKEDIN_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'LINKEDIN_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'youtube', title: 'YouTube', blurb: 'Create OAuth credentials at console.cloud.google.com/apis/credentials.', blurbKey: 'postizBlurb_youtube', docSlug: 'youtube', docsUrl: 'https://docs.postiz.com/providers/youtube', capture: true,
    fields: [
      { key: 'YOUTUBE_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'YOUTUBE_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'tiktok', title: 'TikTok', blurb: 'Create an app at developers.tiktok.com.', blurbKey: 'postizBlurb_tiktok', docSlug: 'tiktok', docsUrl: 'https://docs.postiz.com/providers/tiktok', capture: true,
    fields: [
      { key: 'TIKTOK_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'TIKTOK_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'threads', title: 'Threads', blurb: 'Uses a Meta app with the Threads API enabled.', blurbKey: 'postizBlurb_threads', docSlug: 'threads', docsUrl: 'https://docs.postiz.com/providers/threads',
    fields: [
      { key: 'THREADS_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'THREADS_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'reddit', title: 'Reddit', blurb: 'Create an app at reddit.com/prefs/apps (type: web app).', blurbKey: 'postizBlurb_reddit', docSlug: 'reddit', docsUrl: 'https://docs.postiz.com/providers/reddit',
    fields: [
      { key: 'REDDIT_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'REDDIT_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'pinterest', title: 'Pinterest', blurb: 'Create an app at developers.pinterest.com.', blurbKey: 'postizBlurb_pinterest', docSlug: 'pinterest', docsUrl: 'https://docs.postiz.com/providers/pinterest',
    fields: [
      { key: 'PINTEREST_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'PINTEREST_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'discord', title: 'Discord Channel', blurb: 'Create an app at discord.com/developers/applications.', blurbKey: 'postizBlurb_discord', docSlug: 'discord', docsUrl: 'https://docs.postiz.com/providers/discord',
    fields: [
      { key: 'DISCORD_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'DISCORD_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'telegram', title: 'Telegram', blurb: 'Create a bot with @BotFather and paste its token.', blurbKey: 'postizBlurb_telegram', docSlug: 'telegram', docsUrl: 'https://docs.postiz.com/providers/telegram',
    fields: [
      { key: 'NOT Gromov Mikhail (Independent) NOT_A_SECRET', label: 'Bot Token', labelKey: 'postizLabel_botToken', type: 'secret' },
    ],
  },
  {
    id: 'mastodon', title: 'Mastodon', blurb: 'Register an application on your Mastodon instance (Preferences → Development).', blurbKey: 'postizBlurb_mastodon', docSlug: 'mastodon', docsUrl: 'https://docs.postiz.com/providers/mastodon',
    fields: [
      { key: 'MASTODON_INSTANCE_URL', label: 'Instance URL', labelKey: 'postizLabel_instanceUrl', type: 'text', help: 'e.g. https://mastodon.social' },
      { key: 'MASTODON_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'MASTODON_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'linkedin-page', title: 'LinkedIn Page', blurb: 'Uses the same LinkedIn developer app credentials as LinkedIn.', blurbKey: 'postizBlurb_linkedin_page', docSlug: 'linkedin-page', docsUrl: 'https://docs.postiz.com/providers/linkedin',
    fields: [
      { key: 'LINKEDIN_CLIENT_ID', label: 'Shared Client ID', labelKey: 'postizLabel_sharedClientId', type: 'text' },
      { key: 'LINKEDIN_CLIENT_SECRET', label: 'Shared Client Secret', labelKey: 'postizLabel_sharedClientSecret', type: 'secret' },
    ],
  },
  {
    id: 'google-my-business', title: 'Google My Business', blurb: 'Create OAuth credentials in Google Cloud; YouTube credentials are used as a fallback.', blurbKey: 'postizBlurb_google_my_business', docSlug: 'google-my-business', docsUrl: 'https://docs.postiz.com/providers/google-my-business',
    fields: [
      { key: 'YOUTUBE_CLIENT_ID', label: 'Google Client ID', labelKey: 'postizLabel_googleClientId', type: 'text' },
      { key: 'YOUTUBE_CLIENT_SECRET', label: 'Google Client Secret', labelKey: 'postizLabel_googleClientSecret', type: 'secret' },
    ],
  },
  {
    id: 'dribbble', title: 'Dribbble', blurb: 'Create an OAuth app at Dribbble.', blurbKey: 'postizBlurb_dribbble', docSlug: 'dribbble', docsUrl: 'https://docs.postiz.com/providers/dribbble',
    fields: [
      { key: 'DRIBBBLE_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'DRIBBBLE_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'slack', title: 'Slack', blurb: 'Create a Slack app with OAuth and signing credentials.', blurbKey: 'postizBlurb_slack', docSlug: 'slack', docsUrl: 'https://docs.postiz.com/providers/slack',
    fields: [
      { key: 'SLACK_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'SLACK_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
      { key: 'SLACK_SIGNING_SECRET', label: 'Signing Secret', labelKey: 'postizLabel_signingSecret', type: 'secret' },
    ],
  },
  {
    id: 'kick', title: 'Kick', blurb: 'Create a Kick application and supply its OAuth credentials.', blurbKey: 'postizBlurb_kick', docSlug: 'kick',
    fields: [
      { key: 'KICK_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'KICK_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'twitch', title: 'Twitch', blurb: 'Create a Twitch developer application.', blurbKey: 'postizBlurb_twitch', docSlug: 'twitch',
    fields: [
      { key: 'TWITCH_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'TWITCH_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'vk', title: 'VK', blurb: 'Create a VK application and enter its application ID.', blurbKey: 'postizBlurb_vk', docSlug: 'vk',
    fields: [
      { key: 'VK_APPLICATION_ID', label: 'Application ID', labelKey: 'postizLabel_applicationId', type: 'text' },
      { key: 'VK_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'mewe', title: 'MeWe', blurb: 'Create a MeWe app and supply its app ID and API key.', blurbKey: 'postizBlurb_mewe', docSlug: 'mewe', docsUrl: 'https://docs.postiz.com/providers/mewe',
    fields: [
      { key: 'MEWE_APPLICATION_ID', label: 'Application ID', labelKey: 'postizLabel_applicationId', type: 'text' },
      { key: 'MEWE_API_KEY', label: 'API Key', labelKey: 'postizLabel_apiKey', type: 'secret' },
    ],
  },
  {
    id: 'whop', title: 'Whop', blurb: 'Create a Whop developer app and enter its client ID.', blurbKey: 'postizBlurb_whop', docSlug: 'whop', docsUrl: 'https://docs.postiz.com/providers/whop', capture: true,
    fields: [
      { key: 'WHOP_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'WHOP_API_KEY', label: 'API Key', labelKey: 'postizLabel_apiKey', type: 'secret' },
      { key: 'WHOP_API_HOST', label: 'API Host (optional)', labelKey: 'postizLabel_apiHostOpt', type: 'text' },
    ],
  },
  {
    id: 'tumblr', title: 'Tumblr', blurb: 'Create a Tumblr OAuth application and enter its credentials.', blurbKey: 'postizBlurb_tumblr', docSlug: 'tumblr',
    fields: [
      { key: 'TUMBLR_CLIENT_ID', label: 'Client ID', labelKey: 'postizLabel_clientId', type: 'text' },
      { key: 'TUMBLR_CLIENT_SECRET', label: 'Client Secret', labelKey: 'postizLabel_clientSecret', type: 'secret' },
    ],
  },
  {
    id: 'bluesky', title: 'Bluesky', blurb: 'Connect directly in Postiz using your Bluesky account or app password.', blurbKey: 'postizBlurb_bluesky', docSlug: 'bluesky', docsUrl: 'https://docs.postiz.com/providers/bluesky',
    fields: [],
  },
  {
    id: 'lemmy', title: 'Lemmy', blurb: 'Connect your Lemmy instance directly in Postiz.', blurbKey: 'postizBlurb_lemmy', docSlug: 'lemmy',
    fields: [],
  },
  {
    id: 'farcaster', title: 'Farcaster', blurb: 'Create Neynar credentials for the Farcaster integration.', blurbKey: 'postizBlurb_farcaster', docSlug: 'farcaster', docsUrl: 'https://docs.postiz.com/providers/farcaster',
    fields: [
      { key: 'FARCASTER_NEYNAR_CLIENT_ID', label: 'Neynar Client ID', labelKey: 'postizLabel_neynarClientId', type: 'text' },
      { key: 'FARCASTER_NEYNAR_API_KEY', label: 'Neynar API Key', labelKey: 'postizLabel_neynarApiKey', type: 'secret' },
    ],
  },
  {
    id: 'nostr', title: 'Nostr', blurb: 'Connect a Nostr account directly in Postiz.', blurbKey: 'postizBlurb_nostr', docSlug: 'nostr',
    fields: [],
  },
  {
    id: 'medium', title: 'Medium', blurb: 'Connect your Medium account directly in Postiz.', blurbKey: 'postizBlurb_medium', docSlug: 'medium',
    fields: [],
  },
  {
    id: 'devto', title: 'Dev.to', blurb: 'Connect your Dev.to account directly in Postiz.', blurbKey: 'postizBlurb_devto', docSlug: 'devto',
    fields: [],
  },
  {
    id: 'hashnode', title: 'Hashnode', blurb: 'Connect your Hashnode account directly in Postiz.', blurbKey: 'postizBlurb_hashnode', docSlug: 'hashnode',
    fields: [],
  },
  {
    id: 'wordpress', title: 'WordPress', blurb: 'Connect your WordPress site, username, and application password in Postiz.', blurbKey: 'postizBlurb_wordpress', docSlug: 'wordpress',
    fields: [],
  },
  {
    id: 'listmonk', title: 'ListMonk', blurb: 'Connect your ListMonk server directly in Postiz.', blurbKey: 'postizBlurb_listmonk', docSlug: 'listmonk',
    fields: [],
  },
  {
    id: 'moltbook', title: 'Moltbook', blurb: 'Register or connect your Moltbook account directly in Postiz.', blurbKey: 'postizBlurb_moltbook', docSlug: 'moltbook',
    fields: [],
  },
  {
    id: 'skool', title: 'Skool', blurb: 'Connect your Skool account directly in Postiz.', blurbKey: 'postizBlurb_skool', docSlug: 'skool', docsUrl: 'https://docs.postiz.com/providers/skool',
    fields: [],
  },
];

export const POSTIZ_SECRET_KEYS = new Set(
  POSTIZ_FIELD_GROUPS.flatMap((group) => group.fields).filter((field) => field.type === 'secret').map((field) => field.key),
);

export const POSTIZ_CURATED_KEYS = new Set(
  POSTIZ_FIELD_GROUPS.flatMap((group) => group.fields).map((field) => field.key),
);

export function findPostizField(key: string): PostizField | undefined {
  for (const group of POSTIZ_FIELD_GROUPS) {
    const field = group.fields.find((candidate) => candidate.key === key);
    if (field) return field;
  }
  return undefined;
}
