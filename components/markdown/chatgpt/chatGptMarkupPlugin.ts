import type { Root } from 'mdast';
import type { Processor } from 'unified';
import { parseChatGptMarkup, type MarkupElement, type MarkupNode } from '@/lib/chatgpt-markup/parse';
import { INLINE_TAGS } from '@/lib/chatgpt-markup/tags';
import { mdastFor } from './chatGptElements';

export type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName: string; hProperties?: Record<string, unknown> };
  position?: { start: { offset?: number }; end: { offset?: number } };
};

const SLOT = /\uE300(\d+)\uE301/g;

/** Markup is often indented to show nesting; Markdown would read that as code. */
function dedent(value: string): string {
  const lines = value.split('\n');
  const indents = lines.slice(1).filter(line => line.trim()).map(line => /^[ \t]*/.exec(line)![0].length);
  const common = indents.length ? Math.min(...indents) : 0;
  // The first line continues whatever preceded it, so its spacing is kept.
  return lines.map((line, index) => index ? line.slice(Math.min(common, /^[ \t]*/.exec(line)![0].length)) : line).join('\n');
}

export function plainText(nodes: MarkupNode[]): string {
  return nodes.map(node => typeof node === 'string' ? node : plainText(node.children)).join('');
}

function build(processor: Processor, nodes: MarkupNode[], definitions: string, nested: boolean): MdNode[] {
  const slots: MarkupElement[] = [];
  let source = '';
  let afterBlock = false;
  for (const node of nodes) {
    if (typeof node === 'string') {
      const value = nested ? dedent(node) : node;
      source += afterBlock || !source ? value.replace(/^[ \t]+/, '') : value;
      afterBlock = false;
      continue;
    }
    const slot = `\uE300${slots.push(node) - 1}\uE301`;
    afterBlock = !INLINE_TAGS.has(node.name);
    // Indentation before a tag would turn its slot into a code block.
    source = source.replace(/(^|\n)[ \t]+$/, '$1');
    source += afterBlock ? `\n\n${slot}\n\n` : slot;
  }
  const prefix = definitions ? definitions + '\n\n' : '';
  const parsed = (processor.parse(prefix + source) as unknown as MdNode).children!
    .filter(node => (node.position?.start.offset ?? 0) >= prefix.length);

  const element = (node: MarkupElement): MdNode | null => mdastFor(node, () => {
    const children = build(processor, node.children, definitions, true);
    return children.length === 1 && children[0].type === 'paragraph' ? children[0].children! : children;
  });

  const fill = (node: MdNode): MdNode[] => {
    if (node.type === 'text' && node.value?.includes('\uE300')) {
      const result: MdNode[] = [];
      node.value.split(SLOT).forEach((part, index) => {
        if (index % 2) {
          const built = element(slots[Number(part)]);
          if (built) result.push(built);
        } else if (part) result.push({ type: 'text', value: part });
      });
      return result;
    }
    // A slot alone on its line is the block itself, not a paragraph around it.
    const alone = node.type === 'paragraph' && node.children?.length === 1 && node.children[0].type === 'text'
      ? /^\uE300(\d+)\uE301$/.exec(node.children[0].value!.trim()) : null;
    if (alone && !INLINE_TAGS.has(slots[Number(alone[1])].name)) {
      const built = element(slots[Number(alone[1])]);
      return built ? [built] : [];
    }
    return [node.children ? { ...node, children: node.children.flatMap(fill) } : node];
  };
  return parsed.flatMap(fill);
}

function transform(processor: Processor, streaming: boolean) {
  return (tree: Root, file: { value: unknown }) => {
    const source = String(file.value);
    const nodes = parseChatGptMarkup(source, streaming);
    if (!nodes) return;
    const definitions = (tree.children as unknown as MdNode[])
      .filter(node => node.type === 'definition' || node.type === 'footnoteDefinition')
      .map(node => source.slice(node.position!.start.offset, node.position!.end.offset)).join('\n\n');
    tree.children = build(processor, nodes, definitions.length > 4096 ? '' : definitions, false) as unknown as Root['children'];
  };
}

export function chatGptMarkup(this: Processor) { return transform(this, false); }
export function chatGptStreamingMarkup(this: Processor) { return transform(this, true); }
