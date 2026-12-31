# Cortex Pass and Builder Pass

Cortex access uses two hosted membership products. Cortex Pass unlocks the app;
Builder Pass includes Cortex access and separately gates App Store install/open
and Builder publish operations. The non-dismissible access gate renders the two
plans, live prices and plan-specific restore actions. Service unavailability
fails open so an outage cannot lock the local workspace.

The Builder Pass is sold monthly or yearly. The gate card and the upgrade dialog
(`BuilderUpgradeDialog`, used by the App Store paywall and the Builder Pass offer)
default to yearly, and offer it only when hosted pricing reports
`builderYearly`; a service that does not know yearly plans would otherwise open
the monthly checkout. The yearly offer also shows the certification exam
bonus (`CertificationBonus`), in both products; the bonus box is hidden while
Monthly is selected.

The App Store's "Builder Pass · Active" pill adds "until <date>" when the
service reports `periodEndsAt`. That field is for display only; Whop records no
period end for some memberships (seen on fully discounted ones), and the pill
then shows no date.

Checkout and restore run through the shared internal-browser dialog and
receipt/host capture paths; no license value is logged or exposed to provider
prompts. A successful Builder Pass may schedule cancellation of the Mac's
Cortex Pass renewal, but cancellation failure never invalidates the purchase.
Server-side publish/install gates recheck membership independently of UI state.

Owners: `lib/appstore-subscription.ts`, `lib/builder/builder-pass.ts`, App Store
subscription/pricing and Builder pass routes, `CortexAccessGate`, `BuilderGateCard`,
`BuilderUpgradeDialog`, pass dialogs,
pricing/restore hooks and product-profile identifiers.

Verify: App Store purchase/restore/license routes, Builder pass checks, both
product profiles, focus/periodic refresh and real hosted receipt redemption.
