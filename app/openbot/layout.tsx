/*
 * The dashboard's own stylesheet.
 *
 * Built separately by the Tailwind CLI (`npm run build:openbot-css`) and
 * imported only here, so Cortex's PostCSS pipeline — and the 20k lines of
 * app/globals.css that depend on it — are untouched. styles/openbot.css says
 * why in full.
 */
'use client';

import { useEffect } from 'react';
import '../openbot.generated.css';

/**
 * Marks `<html>` for the duration of a dashboard route.
 *
 * Upstream's root font size is 15px and every Tailwind size is in rem, so the
 * only way to match their spacing is to match their root — but `html` belongs
 * to all of Cortex. The class is the seam: styles/openbot.css keys the 15px off
 * it, this adds it on mount and takes it away on unmount, and the effect of a
 * stylesheet Next never unloads stops at the route that asked for it.
 *
 * A layout effect is deliberately NOT used. This changes nothing about layout
 * on any screen a person is looking at — the dashboard window opens on this
 * route — and `useEffect` keeps it off the server, where `document` is absent.
 */
export default function OpenbotLayout({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    document.documentElement.classList.add('openbot-surface');
    return () => document.documentElement.classList.remove('openbot-surface');
  }, []);
  return children;
}
