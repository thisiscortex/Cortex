import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import type { Root } from 'mdast';
import { parseVisualizeDirective } from '@/lib/visualize/parse';

/**
 * Claude linkifies `owner/repo#123` against the session remote. The
 * host-free pipeline has no remote, so it targets github.com; hosts with
 * non-GitHub remotes should note the base in their own adapter docs.
 */
const ISSUE_REF = /(^|[^\w./-])([A-Za-z0-9][\w-]*\/[A-Za-z0-9][\w.-]*)#(\d+)\b/g;
const ISSUE_BASE_URL = 'https://github.com';

function issueLinks() {
  // Fresh regex per call: matchAll clones lastIndex, so a shared global
  // would skip the first match after any earlier partial use.
  const linkify = (value: string): Array<{ type: 'text'; value: string } | { type: 'link'; url: string; children: [{ type: 'text'; value: string }] }> | null => {
    const pattern = new RegExp(ISSUE_REF);
    const out: Exclude<ReturnType<typeof linkify>, null> = [];
    let offset = 0;
    let matched = false;
    for (const match of value.matchAll(pattern)) {
      matched = true;
      const index = match.index ?? 0;
      if (index > offset) out.push({ type: 'text', value: value.slice(offset, index) });
      const [full, prefix, repo, num] = match;
      if (prefix) out.push({ type: 'text', value: prefix });
      const ref = `${repo}#${num}`;
      out.push({ type: 'link', url: `${ISSUE_BASE_URL}/${repo}/issues/${num}`, children: [{ type: 'text', value: ref }] });
      offset = index + full.length;
    }
    if (!matched) return null;
    if (offset < value.length) out.push({ type: 'text', value: value.slice(offset) });
    return out;
  };
  const walk = (node: { type: string; children?: Array<{ type: string }> }, inLink: boolean): void => {
    const children = (node as { children?: unknown[] }).children;
    if (!Array.isArray(children)) return;
    const nestedInLink = inLink || node.type === 'link' || node.type === 'linkReference' || node.type === 'image' || node.type === 'imageReference' || node.type === 'definition';
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as { type: string; value?: string };
      if (child.type === 'text' && !nestedInLink && typeof child.value === 'string') {
        const parts = linkify(child.value);
        if (!parts) continue;
        children.splice(i, 1, ...parts as unknown[]);
        // Skip past the inserted nodes; they need no further walk.
        i += parts.length - 1;
        continue;
      }
      walk(child as { type: string; children?: Array<{ type: string }> }, nestedInLink);
    }
  };
  return (tree: Root) => { walk(tree, false); };
}

function slashCommand() {
  return (tree: Root) => {
    const paragraph = tree.children[0];
    if (paragraph?.type !== 'paragraph' || paragraph.position?.start.offset !== 0) return;
    const first = paragraph.children[0];
    if (first?.type !== 'text') return;
    const match = /^(\/[a-zA-Z0-9-]+)(?=\s|$)/.exec(first.value);
    if (!match) return;
    paragraph.children.splice(0, 1,
      { type: 'emphasis', children: [{ type: 'text', value: match[1] }], data: { hName: 'span', hProperties: { className: ['slash-command'] } } },
      { type: 'text', value: first.value.slice(match[1].length) });
  };
}

export function visualizeDirective() {
  return (tree: Root) => {
    for (const paragraph of tree.children) {
      if (paragraph.type !== 'paragraph' || paragraph.children.length !== 1 || paragraph.children[0].type !== 'text') continue;
      const source = paragraph.children[0].value;
      const parsed = parseVisualizeDirective(source);
      if (!parsed) continue;
      paragraph.data = { hName: 'cortex-visualize', hProperties: { source } };
      paragraph.children = [];
    }
  };
}
/**
 * Streamdown caches one unified processor per plugin list, keyed by each
 * plugin's `Function.name`. A production build minifies these names away, so
 * the user list (`slashCommand`) and the assistant list (`visualizeDirective`)
 * collided and assistant replies were parsed without the visualize plugin.
 * Pin names the minifier cannot touch.
 */
function pinName<T extends (...args: never[]) => unknown>(plugin: T, name: string): T {
  Object.defineProperty(plugin, 'name', { value: name });
  return plugin;
}
pinName(slashCommand, 'cortexSlashCommand');
pinName(visualizeDirective, 'cortexVisualizeDirective');
pinName(issueLinks, 'cortexIssueLinks');
export const markdownPlugins = [remarkGfm, remarkBreaks, issueLinks];
export const assistantMarkdownPlugins = [...markdownPlugins, visualizeDirective];
export const userMarkdownPlugins = [...markdownPlugins, slashCommand];

/** Plugin list type shared with message renderers. */
export type MarkdownPluginList = import('unified').PluggableList;
// Explicitly disable Streamdown's raw-HTML pipeline. Raw nodes become text.
export const markdownRehypePlugins: [] = [];
export const markdownRemend = { linkMode: 'text-only' as const, htmlTags: false, comparisonOperators: false };

/** Custom components own the protocol policy, including Cortex artifact URLs. */
export function markdownUrlTransform(url: string): string {
  return /[\u0000-\u0020\u007f]/.test(url) ? '' : url;
}
