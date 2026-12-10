### Meta setup regression checks

For changes to Meta onboarding, run `verify:cli-updates`,
`verify:muse-code-subscription`, typecheck, and a production build. Verify both
product profiles in the UI. A fresh isolated HOME must expose **Install Muse
Code**, run the real official installer, and transition to sign-in without a
terminal or restart. Keep the existing user's CLI/auth state intact. The Muse
subscription verifier covers a tool that starts before the answer but completes
after it (including object arguments); also run a real Meta tool turn, reopen
its transcript, and inspect the collapsed/expanded work disclosure.

The About CLI list must also survive its empty → checked transition: translation
hooks stay at component scope, not inside the per-provider summary helper.

