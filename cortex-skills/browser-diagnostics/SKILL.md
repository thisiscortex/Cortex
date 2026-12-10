---
name: browser-diagnostics
description: Live native webview network, console, and diagnostics inspection for the internal browser.
requires: internal-browser
---

## Always

For network/console/browser-error questions, use these live diagnostic actions first. If you fall back to source code or external fetches instead, say explicitly that it wasn't live browser evidence.

## Details

For live native webview diagnostics, call `mcp__cortex__browser_command` with `network-summary`, `network-body`, `console-summary`, `diagnostics-summary`, `clear-network`, `clear-console`, or `clear-diagnostics`. Never use curl. Network logs are captured from the Electron webview itself and include redacted request/response/failure events, methods, URLs, statuses, resource types, headers, request body previews, and bounded response body previews for normal fetch/XHR/text/JSON responses when Chromium exposes the body. Console logs include browser console messages and page errors.

The response body previews in `network-summary` are capped at 2000 characters, which identifies a request but will not carry a large JSON payload. When you need the whole response, find the request in `network-summary` and then call `network-body` with its `requestId` (optionally `maxBytes`). It re-reads that one response from Chromium and returns it close to verbatim so it stays parseable, with credential-shaped values masked. Use it deliberately for a specific request you have already located; it is not a way to bulk-dump traffic. Chromium discards bodies as its buffer rolls over, so read a body soon after the request; if it is gone you get the stored preview back with `truncated: true`, or HTTP 409 when nothing was captured. Reading a body is passive observation of a response the page already received. Never replay a captured request, and never reuse captured cookies, CSRF tokens, or authorization headers.

Network and console diagnostic memory persists across navigations. Do not assume logs disappeared after navigation; inspect them with network-summary, console-summary, or diagnostics-summary. Only clear them when the user asks or when you intentionally need a fresh capture.
