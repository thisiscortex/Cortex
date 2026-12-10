## Sensitive data

Treat these as secrets or private user data:

- provider OAuth tokens, ID tokens, cookies, refresh tokens, account IDs;
- Local LLM API keys;
- Meta Model API keys and loopback proxy capabilities;
- WhatsApp auth/session folders and QR codes;
- WhatsApp Accountant group IDs, employee phone numbers, receipt images, ledgers,
  reminders, and connected Google Drive/Sheets metadata;
- prompts, replies, attachments, transcripts, generated files, browser context;
- browser cookies/storage/history/network payloads;
- extension storage and wallet account/transaction details;
- account emails and Cortex Reflex payloads;
- repository diffs and terminal/computer-control logs; and
- installer/private-repository tokens.
- Comp AI CRM OAuth credentials, database password, internal bridge tokens,
  CRM records/activities, and provider-bound CRM prompt content.
- OpenBot `MANAGED_AGENT_TOKEN` plus coworker message/tool context and provider
  output; only the token is persisted in the owner-only OpenBot environment.

Rules:

- never commit them;
- never return them through a broader route than necessary;
- never include them in thrown errors or debug logs by default;
- redact URL credentials/query secrets and diagnostic headers;
- pass tokens through environment/stdin rather than process argv when possible;
- keep loopback services on `127.0.0.1`; and
- preserve context isolation and path containment.

