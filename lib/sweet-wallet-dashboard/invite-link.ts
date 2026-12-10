// Shared by the Invite Friend dialog and the sweet_dashboard_referral_link MCP
// tool so both hand out the same deeplink.
const SWEET_INVITE_BASE_URL = 'https://sweetwallet.app/share';

export function sweetInviteLink(referralCode: string): string {
  const link = new URL(SWEET_INVITE_BASE_URL);
  link.searchParams.set('referralCode', referralCode);
  return link.toString();
}
