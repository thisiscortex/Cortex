import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import {
  assistantMarkdownPlugins,
  markdownPlugins,
  markdownRehypePlugins,
  markdownRemend,
  markdownUrlTransform,
  userMarkdownPlugins,
  visualizeDirective,
  type MarkdownPluginList,
} from '@cortex/chat-markdown';
import { chatGptMarkup, chatGptStreamingMarkup } from './chatgpt/chatGptMarkupPlugin';

/**
 * Host-side remark lists. Base lists live in `@cortex/chat-markdown`
 * (host-free); only the ChatGPT reply markup plugins stay here because
 * they project server-enriched ChatGPT transcript data.
 */
function pinName<T extends (...args: never[]) => unknown>(plugin: T, name: string): T {
  Object.defineProperty(plugin, 'name', { value: name });
  return plugin;
}
pinName(chatGptMarkup, 'cortexChatGptMarkup');
pinName(chatGptStreamingMarkup, 'cortexChatGptStreamingMarkup');

/** ChatGPT reply markup over the shared base pipeline. */
export const chatGptMarkdownPlugins = [remarkGfm, chatGptMarkup, remarkBreaks, visualizeDirective];
export const chatGptStreamingMarkdownPlugins = [remarkGfm, chatGptStreamingMarkup, remarkBreaks, visualizeDirective];

export {
  assistantMarkdownPlugins,
  markdownPlugins,
  markdownRehypePlugins,
  markdownRemend,
  markdownUrlTransform,
  userMarkdownPlugins,
  type MarkdownPluginList,
};
