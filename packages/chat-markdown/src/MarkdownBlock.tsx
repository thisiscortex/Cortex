import { memo } from 'react';
import { Block, type BlockProps } from 'streamdown';
import { markdownPlugins, userMarkdownPlugins } from './markdownPlugins';

/** A slash command is highlighted only at the beginning of the message. */
const MarkdownBlock = memo(function MarkdownBlock(props: BlockProps) {
  return <Block {...props} remarkPlugins={props.index > 0 && props.remarkPlugins?.includes(userMarkdownPlugins[2]) ? markdownPlugins : props.remarkPlugins} />;
});
export default MarkdownBlock;
