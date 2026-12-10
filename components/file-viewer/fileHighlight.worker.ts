import { highlightFilePage } from './fileHighlightTokens';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<{ text: string; language: string; prefix: string }>) => void) | null;
  postMessage: (value: unknown) => void;
};

scope.onmessage = ({ data }) => {
  try {
    if (typeof data.text !== 'string' || typeof data.language !== 'string' || typeof data.prefix !== 'string') {
      throw new Error('Invalid highlighting request.');
    }
    scope.postMessage({ tokens: highlightFilePage(data.text, data.language, data.prefix) });
  } catch {
    // Worker failures must not leak source text or compiler diagnostics.
    scope.postMessage({ error: 'Syntax highlighting failed for this preview.' });
  }
};
