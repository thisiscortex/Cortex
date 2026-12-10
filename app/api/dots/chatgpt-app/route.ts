import { NextResponse } from 'next/server';
import { openChatGptApp } from '@/lib/dots/chatgpt-app';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Opens the ChatGPT desktop app on its Dots screen, where a dot's reminders run. */
export async function POST() {
  const opened = await openChatGptApp();
  return NextResponse.json({ opened }, { status: opened ? 200 : 409, headers: { 'Cache-Control': 'no-store' } });
}
