import CallAssistantSettings from '@/components/local-concierge/settings/CallAssistantSettings';
import styles from '@/components/local-concierge/settings/call-assistant-settings.module.css';

export const dynamic = 'force-dynamic';

export default function CallAssistantPage() {
  return (
    <main className={styles.page}>
      <CallAssistantSettings />
    </main>
  );
}
