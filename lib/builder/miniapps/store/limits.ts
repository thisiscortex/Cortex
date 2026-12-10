// Listing field lengths of a mini app's App Store submission, shared by the
// server check (submission.ts) and the studio's form.

export const STORE_LIMITS = { tagline: 60, shortDescription: 48, description: 300, category: 30 } as const;
export const STORE_MIN_DESCRIPTION = 20;
