import messages from '../../messages/en.json';

// Keep translations real while isolating the fixture from Next's router context.
export function useTranslations(scope: keyof typeof messages) {
  return (key: string, values: Record<string, string> = {}) => {
    const section = messages[scope] as Record<string, unknown>;
    const value = section[key];
    return typeof value === 'string'
      ? value.replace(/\{(\w+)\}/g, (_, name) => values[name] || name) : key;
  };
}
