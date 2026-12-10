import { Children, isValidElement, type ReactNode } from 'react';
import type { ChatMarkdownSlots } from './slots';
import CodeBlock from './CodeBlock';

export default function MarkdownPre({ children, slots }: { children?: ReactNode; slots?: ChatMarkdownSlots }) {
  const child = Children.toArray(children).find(isValidElement);
  if (!isValidElement<{ children?: ReactNode; className?: string }>(child)) return <pre>{children}</pre>;
  const code = String(child.props.children ?? '').replace(/\n$/, '');
  const language = /(?:^|\s)language-([^\s]+)/.exec(child.props.className || '')?.[1] || '';
  const custom = slots?.renderFence?.({ code, language });
  if (custom !== undefined) return <>{custom}</>;
  return <CodeBlock code={code} language={language} slots={slots} />;
}
