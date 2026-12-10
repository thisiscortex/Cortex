import type { Components } from 'streamdown';
import type { ChatMarkdownSlots } from './slots';
import MarkdownPre from './MarkdownPre';
import MarkdownTable from './MarkdownTable';

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
// Claude's codespan autolink shape: one absolute http(s) URL and nothing else.
const BARE_URL = /^https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+$/;

// Native semantic elements keep styling in our CSS module, independent of
// Streamdown's Tailwind defaults. No raw HTML is enabled.
export function createMarkdownComponents(slots?: ChatMarkdownSlots): Components {
  const renderFence = slots?.renderFence;
  const renderLink = slots?.renderLink;
  const renderVisualize = slots?.renderVisualize;
  return {
    ...{ 'cortex-visualize': (props: Record<string, unknown>) => {
      const text = typeof props.source === 'string' ? props.source : '';
      return renderVisualize?.({ source: text }) ?? <span>{text}</span>;
    } },
    h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6',
    p: 'p', ul: 'ul', ol: 'ol', li: 'li', blockquote: 'blockquote', hr: 'hr',
    strong: 'strong', em: 'em', del: 'del', thead: 'thead', tbody: 'tbody',
    // Native tables are the web counterpart of Claude's linearized
    // screen-reader tables: keep headers programmatically determinable.
    th: (props) => <th scope="col" style={props.style}>{props.children}</th>,
    tr: 'tr', td: 'td', sup: 'sup', sub: 'sub', section: 'section',
    a: (props) => {
      const url = typeof props.href === 'string' ? props.href : '';
      const custom = renderLink?.({ href: url, children: props.children });
      if (custom !== undefined) return custom;
      return SAFE_LINK.test(url) ? <a href={url} target="_blank" rel="noreferrer">{props.children}</a> : <>{props.children}</>;
    },
    img: (props) => {
      const url = typeof props.src === 'string' ? props.src : '';
      const custom = renderLink?.({ href: url, alt: props.alt, image: true });
      if (custom !== undefined) return custom;
      if (/^https?:\/\//i.test(url)) return <img src={url} alt={props.alt} />;
      // Claude keeps unrenderable images readable: alt/title text, else the bare URL.
      const fallback = [props.alt, props.title ? `"${props.title}"` : ''].filter(Boolean).join(' ');
      return <>{fallback ? `${fallback} (${url})` : url}</>;
    },
    code: (props) => {
      const custom = slots?.renderInlineCode?.({ children: props.children });
      if (custom !== undefined) return custom;
      // Claude hyperlinks a codespan that is entirely one http(s) URL; other code stays literal.
      if (typeof props.children === 'string' && BARE_URL.test(props.children)) {
        return <a href={props.children} target="_blank" rel="noreferrer"><code>{props.children}</code></a>;
      }
      return <code>{props.children}</code>;
    },
    pre: (props) => <MarkdownPre slots={slots}>{props.children}</MarkdownPre>,
    // A table ChatGPT drew inside a card is layout, not a data table to copy.
    table: (props) => {
      const classes = Array.isArray(props.className) ? props.className : String(props.className || '').split(/\s+/);
      if (classes.includes('cortex-gpt-table')) return <table className="cortex-gpt-table">{props.children}</table>;
      return <MarkdownTable slots={slots}>{props.children}</MarkdownTable>;
    },
    input: (props) => <input type="checkbox" checked={props.checked || false} disabled readOnly />,
  };
}

/** Default host-free mapping. Hosts with file targets or visualizers pass slots instead. */
export const defaultMarkdownComponents: Components = createMarkdownComponents();
