import AccountantApp from '@/components/accountant/AccountantApp';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';

export const dynamic = 'force-dynamic';

export default async function AccountantPage({ searchParams }: { searchParams: Promise<{ accountId?: string }> }) {
  const params = await searchParams;
  const accountId = params.accountId === 'legacy-default' || /^wa_[a-f0-9]{24}$/.test(params.accountId || '')
    ? params.accountId
    : 'legacy-default';
  return (
    <NativeViewOcclusionProvider>
      <AccountantApp initialAccountId={accountId} />
    </NativeViewOcclusionProvider>
  );
}
