import { NextResponse } from 'next/server';
import {
  WHATSAPP_AUTOREPLY_PRODUCT_ID,
  TELEGRAM_AUTOREPLY_PRODUCT_ID,
  CALLBOT_PRODUCT_ID,
  OPENMONTAGE_PRODUCT_ID,
  AI_TRADER_PRODUCT_ID,
} from '@/lib/appstore';

// Local stand-in for thisiscortex.com/api/listings, for testing the App Store UI
// without touching the real remote catalog. Point APP_STORE_LISTINGS_URL_OVERRIDE
// at this route's URL to use it. Never serves in production unless explicitly
// allowed, so it can't be mistaken for or leak into the real catalog.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MOCK_LISTINGS = [
  {
    id: WHATSAPP_AUTOREPLY_PRODUCT_ID,
    name: 'WhatsApp Autoreply',
    kind: 'addon',
    status: 'available',
    tagline: '[TEST DATA] Auto-respond to WhatsApp messages',
    description: '[TEST DATA] Placeholder listing for local App Store testing.',
  },
  {
    id: TELEGRAM_AUTOREPLY_PRODUCT_ID,
    name: 'Telegram Autoreply',
    kind: 'addon',
    status: 'available',
    tagline: '[TEST DATA] Auto-respond to Telegram messages',
    description: '[TEST DATA] Placeholder listing for local App Store testing.',
  },
  {
    id: CALLBOT_PRODUCT_ID,
    name: 'Callbot',
    kind: 'app',
    status: 'available',
    installer: 'script',
    tagline: '[TEST DATA] Voice call bot for WhatsApp',
    description: '[TEST DATA] Placeholder listing for local App Store testing.',
  },
  {
    id: AI_TRADER_PRODUCT_ID,
    name: 'AI Trader',
    kind: 'app',
    status: 'available',
    installer: 'native-app',
    tagline: '[TEST DATA] AI-assisted crypto trading in a native Cortex app',
    description:
      '[TEST DATA] Native app plugin controlled by the active Cortex model without a separate AI-provider key.',
  },
  {
    id: OPENMONTAGE_PRODUCT_ID,
    name: 'OpenMontage',
    kind: 'addon',
    status: 'available',
    installer: 'script',
    tagline: '[TEST DATA] Open-source video montage toolkit for AI coding assistants',
    description:
      '[TEST DATA] Installs OpenMontage (AGPLv3), an open-source agentic video production toolkit you drive from an AI coding assistant such as Claude Code. Cortex clones the public GitHub repo into ~/.cortex-ai-sessions/openmontage and runs its setup automatically. Requires git, make, Python 3.10+ and Node 18+ on this Mac. Uninstalling removes that checkout.',
  },
];

export async function GET() {
  const allowed = process.env.NODE_ENV !== 'production' || process.env.ALLOW_APPSTORE_MOCK === '1';
  if (!allowed) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return NextResponse.json({ listings: MOCK_LISTINGS });
}
