// Store copy for the products that ship inside Cortex. `lib/appstore.ts` merges
// each entry into its bundled product, so the card, the details popup and the
// category filter read the same wherever the remote catalog is unreachable.
// Remote-only products carry the same fields in the hosted listing instead
// (`shortDescription`, `details`, `category` in data/listings.json).

import type { StoreProductDetails } from '@/lib/appstore';

export interface StoreProductCopy {
  category: string;
  shortDescription: string;
  details: StoreProductDetails;
}

export const BUNDLED_PRODUCT_COPY: Readonly<Record<string, StoreProductCopy>> = {
  'cortex-builder': {
    category: 'Developer',
    shortDescription: 'Build and publish Cortex releases in one place.',
    details: {
      about:
        'Connect GitHub with Device Flow or a fine-grained token, push your Cortex source checkout to your own repository, build Apple Silicon and Intel releases and copy an install command. Any conversation can drive the same steps through the built-in Builder MCP, but only your click can publish a release.',
      highlights: [
        'GitHub Device Flow or fine-grained PAT',
        'Apple Silicon and Intel release builds',
        'Install command ready to copy',
        'Built-in Builder MCP for sessions',
        'Publishing always needs your click',
      ],
      notes: [
        'macOS only; 16 GB of RAM recommended.',
        'On Intel the Apple Silicon bundle receives static verification only.',
      ],
    },
  },
  'whatsapp-autoreply': {
    category: 'Accounting',
    shortDescription: 'Group accounting from your WhatsApp chats.',
    details: {
      about:
        'Link WhatsApp on this machine, map approved groups to isolated company workspaces and keep receipts, reminders and records in a dedicated Cortex Accountant window. It never starts a payment or moves money.',
      highlights: [
        'Local WhatsApp link, no cloud relay',
        'One isolated workspace per approved group',
        'Record receipts and send reminders',
        'Optional Google Sheets and Drive sync',
      ],
    },
  },
  'telegram-autoreply': {
    category: 'Communication',
    shortDescription: 'Let Claude or Codex answer your Telegram DMs.',
    details: {
      about:
        'Link your own Telegram account locally with a QR code, the same way you would link a desktop client, and let Claude, Codex or a local model reply to incoming direct messages. Group and channel messages are ignored.',
      highlights: [
        'QR-code link, credentials stay on this machine',
        'Works with Claude, Codex or a local model',
        'Direct messages only, never groups or channels',
      ],
      notes: [
        'Needs an api_id and api_hash from my.telegram.org.',
        'Telegram restricts accounts it considers automated, so use an account you can afford to lose access to.',
      ],
    },
  },
  'dopamine-hyperliquid': {
    category: 'Trading',
    shortDescription: 'TradingView MCP, strategies and a monitor.',
    details: {
      about:
        'Installs the Cortex-bundled trading project and configures its TradingView MCP plugin. The trading service, monitor and live execution stay stopped until you explicitly start them.',
      highlights: [
        'TradingView MCP',
        'Strategies and backtests',
        'Monitor window',
        'Nothing runs until you start it',
      ],
    },
  },
  postiz: {
    category: 'Communication',
    shortDescription: 'Self-hosted social scheduling for your agent.',
    details: {
      about:
        'Deploys Postiz, an open-source social-media scheduler, as a local Docker stack on your own machine. Once you save its Public API key, every session can list connected accounts and schedule posts through the built-in Postiz MCP.',
      highlights: [
        'No Postiz cloud and no fee',
        'Built-in Postiz MCP for every session',
        'Open the scheduler from the store',
      ],
      notes: [
        'Needs Docker.',
      ],
    },
  },
  crucix: {
    category: 'Research',
    shortDescription: 'Real-world events that trigger your skills.',
    details: {
      about:
        'Runs Crucix, an open-source intelligence engine sweeping 27 public OSINT, economic and market sources, locally. Subscribe a conversation to the signals you care about and Cortex delivers each one as a turn that runs a skill you wrote.',
      highlights: [
        '27 public OSINT, economic and market sources',
        'Signals become conversation turns',
        'Feed content is passed to your skill as untrusted data',
        'Dashboard in its own window',
      ],
      notes: [
        'Needs git and Node.js.',
      ],
    },
  },
  openbot: {
    category: 'Developer',
    shortDescription: 'A browser, files and logins for every bot.',
    details: {
      about:
        'Every bot gets its own Docker container with its own Chromium, browser profile and /workspace, so two bots never share a login or a file. A dashboard shows the live screen of any bot and lets you take the wheel mid-task.',
      highlights: [
        'Isolated container per bot',
        'Live screen with take-over',
        'Every action your policy allowed or refused is recorded',
        'Built-in OpenBot MCP for sessions',
      ],
      notes: [
        'Needs Docker.',
      ],
    },
  },
  'comp-crm': {
    category: 'Business',
    shortDescription: 'An agent-first CRM that runs locally.',
    details: {
      about:
        'Installs Comp AI CRM locally with a Cortex-managed native Postgres runtime, exposes its core records to every provider through MCP and runs its durable CRM agent through an authenticated Cortex Claude, Codex or Grok model.',
      highlights: [
        'Native Postgres, no Docker',
        'Records available to every provider over MCP',
        'Durable CRM agent on your own model',
      ],
      notes: [
        'Needs macOS, Git, Bun and Google or Microsoft OAuth credentials.',
      ],
    },
  },
  'call-assistant': {
    category: 'Communication',
    shortDescription: 'Real phone calls, drivers set up for you.',
    details: {
      about:
        'Sets up the Cortex call route on macOS or Windows. macOS installs missing pieces through Homebrew with administrator approval; Windows downloads only verified VB-Audio packages and runs their vendor-supported installers.',
      highlights: [
        'Audio drivers installed for you',
        'Downloads are verified before they run',
        'Every call still needs your authority',
      ],
      notes: [
        'Windows UAC prompts and a restart may be required.',
        'Unattended campaigns are never enabled.',
      ],
    },
  },
  'chrome-devtools-mcp': {
    category: 'Developer',
    shortDescription: 'Debug and profile pages with Chrome.',
    details: {
      about:
        'Installs Google\'s locked Chrome DevTools MCP and makes it available to every new local-provider session. It launches a separate headless Chrome with a fresh temporary profile and never receives your Cortex Browser or personal Chrome cookies.',
      highlights: [
        'Lighthouse, performance traces, console and network',
        'Telemetry, CrUX lookups and update checks disabled',
        'Sensitive network headers redacted',
      ],
      notes: [
        'Tools can still navigate sites and run page JavaScript, so use trusted sites and keep approvals on.',
        'Needs Node.js and Google Chrome.',
      ],
    },
  },
  'skool-social': {
    category: 'Business',
    shortDescription: 'Research communities, run capped outreach.',
    details: {
      about:
        'Export small, resumable member-roster snapshots from groups you joined, research published LinkedIn and Facebook links, understand community rules and discover free groups. Outreach starts off and must be enabled separately.',
      highlights: [
        'Resumable roster snapshots',
        'Community rules and chat-level gates',
        'Quiet hours, caps, no-repeat ledger and pause control',
      ],
    },
  },
  'ai-trader': {
    category: 'Trading',
    shortDescription: 'AI-assisted crypto trading, natively.',
    details: {
      about:
        'Connect a supported exchange in a dedicated desktop UI, then ask any session to select coins, inspect TradingView charts and place confirmation-gated trades using that session\'s model, with no separate AI-provider key.',
      highlights: [
        'Dedicated native app',
        'TradingView charts inside the session',
        'Trades are confirmation-gated',
        'Uses your session\'s model',
      ],
      notes: [
        'This app can place real orders.',
        'Credentials, settings and trading history are erased when you uninstall.',
      ],
    },
  },
};

/** Temporary store screenshots for products whose real artwork is still being
 *  produced. A listing's own `previews` take precedence over these. */
export const BUNDLED_PRODUCT_PREVIEWS: Readonly<Record<string, readonly string[]>> = {
  'cortex-builder': ['/appstore-previews/cortex-builder/01-connect-and-ready-source.jpg'],
  'whatsapp-autoreply': ['/appstore-previews/whatsapp-autoreply.png'],
  'report-web': ['/appstore-previews/report-web.png'],
  'w3i-one-tap-sell': ['/appstore-previews/w3i-one-tap-sell.png'],
  'vibe-trading': ['/appstore-previews/vibe-trading.png'],
  'w3i-autohedge': ['/appstore-previews/w3i-autohedge.png'],
  'w3i-auction': ['/appstore-previews/w3i-auction.png'],
  'fincept-terminal': ['/appstore-previews/fincept-terminal.png'],
};
