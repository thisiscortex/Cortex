'use client';
import { useEffect, useState } from 'react';
import { reportClientError } from '@/lib/observability/client';

const copy = {
  en: {
    title: 'This page could not be displayed',
    detail: 'Try loading it again. Your conversations are stored separately.',
    retry: 'Try again',
  },
  vi: {
    title: 'Không thể hiển thị trang này',
    detail: 'Hãy thử tải lại. Các cuộc trò chuyện của bạn được lưu riêng.',
    retry: 'Thử lại',
  },
  fr: {
    title: 'Impossible d’afficher cette page',
    detail: 'Essayez de la recharger. Vos discussions sont enregistrées séparément.',
    retry: 'Réessayer',
  },
};

export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { reportClientError(error); }, [error]);
  // This boundary also replaces root layout; it cannot depend on its locale
  // provider, theme state or a successful settings request.
  const [locale] = useState<keyof typeof copy>(() => {
    const lang = typeof document === 'undefined' ? 'en' : document.documentElement.lang;
    return lang === 'fr' || lang === 'vi' ? lang : 'en';
  });
  const text = copy[locale];
  return <html lang={locale}><body>
    <main style={{ maxWidth: 560, margin: '15vh auto', padding: 24, fontFamily: 'system-ui' }}>
      <h1>{text.title}</h1>
      <p>{text.detail}</p>
      <button type="button" onClick={reset}>{text.retry}</button>
    </main>
  </body></html>;
}
