import assert from 'node:assert/strict';
import {
  hasInternalBrowserActionIntent,
  inferInternalBrowserNavigationTarget,
  isMultiSourceBrowserRequest,
  normalizeSpokenUrlText,
} from '../lib/internal-browser-intent';

/**
 * Verifies internal-browser navigation-intent detection for typed and spoken
 * turns.
 *
 * The regression this locks in: detection required the literal word
 * "browser"/"webview" plus a dotted hostname. Live-voice transcripts have
 * neither ("open YouTube", "go to you tube dot com"), so voice turns never
 * pre-navigated. The browser therefore stayed closed, the model read
 * running:false from the snapshot, and answered "the browser is not open"
 * instead of opening it — while the same request typed worked fine.
 *
 * Run: bun scripts/verify-internal-browser-intent.ts
 */

const spoken = { spoken: true } as const;

// ---------------------------------------------------------------------------
// Typed behavior must not drift: the browser still has to be named.
// ---------------------------------------------------------------------------
{
  assert.equal(
    inferInternalBrowserNavigationTarget('open the browser and go to example.com'),
    'example.com',
  );
  assert.equal(
    inferInternalBrowserNavigationTarget('open the internal browser at https://foo.dev/app'),
    'https://foo.dev/app',
  );
  assert.equal(
    inferInternalBrowserNavigationTarget('open the browser and search google'),
    'https://www.google.com',
  );
  // Trailing sentence punctuation is not part of the URL.
  assert.equal(
    inferInternalBrowserNavigationTarget('navigate the webview to example.com.'),
    'example.com',
  );
  // No browser keyword typed → not a browser navigation. A coding chat says
  // "open config.ts" constantly and must not launch a browser.
  assert.equal(inferInternalBrowserNavigationTarget('open config.ts'), null);
  assert.equal(inferInternalBrowserNavigationTarget('go to line 40'), null);
  // Naming the browser without a navigate verb is not navigation either.
  assert.equal(inferInternalBrowserNavigationTarget('what does the browser show?'), null);
  // Bare stopwords never become hosts.
  assert.equal(inferInternalBrowserNavigationTarget('open the browser'), null);
}

// ---------------------------------------------------------------------------
// Spoken turns: the reported failure. No "browser" keyword, no dotted host.
// ---------------------------------------------------------------------------
{
  assert.equal(
    inferInternalBrowserNavigationTarget('open YouTube', spoken),
    'https://www.youtube.com',
  );
  // Speech recognition splits compound site names.
  assert.equal(
    inferInternalBrowserNavigationTarget('go to you tube', spoken),
    'https://www.youtube.com',
  );
  assert.equal(
    inferInternalBrowserNavigationTarget('pull up git hub', spoken),
    'https://github.com',
  );
  // Dictated hostnames.
  assert.equal(
    inferInternalBrowserNavigationTarget('navigate to example dot com', spoken),
    'example.com',
  );
  assert.equal(
    inferInternalBrowserNavigationTarget('open anthropic dot com slash news', spoken),
    'anthropic.com',
  );
  // A real URL still wins over an alias.
  assert.equal(
    inferInternalBrowserNavigationTarget('open https://example.org/page', spoken),
    'https://example.org/page',
  );
}

// ---------------------------------------------------------------------------
// Spoken turns must not over-trigger. Without the browser keyword only explicit
// URLs and known sites count — the loose single-word fallback stays gated, or
// "open the file" would navigate to `file`.
// ---------------------------------------------------------------------------
{
  assert.equal(inferInternalBrowserNavigationTarget('open the file', spoken), null);
  assert.equal(inferInternalBrowserNavigationTarget('open the terminal', spoken), null);
  assert.equal(inferInternalBrowserNavigationTarget('go to the next step', spoken), null);
  assert.equal(inferInternalBrowserNavigationTarget('what is on my screen', spoken), null);
  // Keyword present → the fallback is available again, spoken or not.
  assert.equal(
    inferInternalBrowserNavigationTarget('open the browser and go to figma', spoken),
    'figma',
  );
}

// ---------------------------------------------------------------------------
// Spoken URL normalization.
// ---------------------------------------------------------------------------
{
  assert.equal(normalizeSpokenUrlText('example dot com'), 'example.com');
  assert.equal(normalizeSpokenUrlText('example dot co dot uk'), 'example.co.uk');
  assert.equal(normalizeSpokenUrlText('double u double u double u dot example dot com'), 'www.example.com');
  // Non-URL text passes through untouched apart from whitespace collapsing.
  assert.equal(normalizeSpokenUrlText('open   the  browser'), 'open the browser');
}

// ---------------------------------------------------------------------------
// Action intent — used to keep voice turns on a capable model.
// ---------------------------------------------------------------------------
{
  assert.equal(hasInternalBrowserActionIntent('open YouTube', spoken), true);
  assert.equal(hasInternalBrowserActionIntent('click the login button in the browser', spoken), true);
  assert.equal(hasInternalBrowserActionIntent('check the browser console for errors', spoken), true);
  assert.equal(hasInternalBrowserActionIntent('Please check the extension again', spoken), true);
  assert.equal(hasInternalBrowserActionIntent('remove this extension from the Cortex browser', spoken), true);
  assert.equal(hasInternalBrowserActionIntent('see the error that the Cortex browser reports', spoken), true);
  assert.equal(hasInternalBrowserActionIntent('what is the weather today', spoken), false);
  assert.equal(hasInternalBrowserActionIntent('summarize this function', spoken), false);
  assert.equal(isMultiSourceBrowserRequest(
    'Research X, Reuters, and CoinMarketCap for current crypto news',
    spoken,
  ), true);
  assert.equal(isMultiSourceBrowserRequest(
    'Open CoinMarketCap and check the current BTC price',
    spoken,
  ), false);
  assert.equal(isMultiSourceBrowserRequest(
    'Open both X and Reuters sources to compile the news',
    spoken,
  ), true);
}

console.log('internal-browser intent detection: OK');
