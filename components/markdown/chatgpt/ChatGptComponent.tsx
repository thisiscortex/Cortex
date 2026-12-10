'use client';

import type { ReactNode } from 'react';
import { ChatGptFileCite, ChatGptFiles, ChatGptSourceList } from './ChatGptFiles';
import ChatGptControl from './ChatGptControl';
import ChatGptChart from './ChatGptChart';
import ChatGptMath from './ChatGptMath';
import ChatGptGraph from './ChatGptGraph';
import ChatGptIcon from './ChatGptIcon';
import ChatGptImage, { ChatGptImageGroup } from './ChatGptImage';
import { ChatGptLinkCard, ChatGptProductCard, ChatGptRating } from './ChatGptCards';
import ChatGptMap from './ChatGptMap';
import ChatGptProgram from './ChatGptProgram';
import ChatGptSources from './ChatGptSources';
import ChatGptSvg from './ChatGptSvg';
import ChatGptAppBlock from './ChatGptAppBlock';
import ChatGptUnsupported, { ChatGptInteractive } from './ChatGptUnsupported';
import ChatGptVideo from './ChatGptVideo';
import ChatGptWriting from './ChatGptWriting';

/** The parts of a ChatGPT reply that need more than plain elements. */
export default function ChatGptComponent({ kind, payload, children }: Record<string, unknown> & { children?: ReactNode }) {
  let attrs: Record<string, unknown> = {};
  try { attrs = JSON.parse(String(payload)); } catch { return null; }
  const resolved = attrs.resolved;
  switch (kind) {
    case 'writing': return <ChatGptWriting title={attrs.subject ?? attrs.title} body={attrs.body}>{children}</ChatGptWriting>;
    case 'svg': return <ChatGptSvg attrs={attrs.attrs} body={attrs.body} />;
    case 'icon': return <ChatGptIcon name={attrs.name} size={attrs.size} color={attrs.color} />;
    case 'CortexProgram': return <ChatGptProgram code={attrs.code} />;
    case 'control': return <ChatGptControl attrs={attrs}>{children}</ChatGptControl>;
    case 'CortexInteractive': return <ChatGptInteractive />;
    case 'appblock': return <ChatGptAppBlock title={attrs.title} id={attrs.id} html={attrs.html} />;
    case 'other': return <ChatGptUnsupported name={attrs.name} value={attrs.value} data={attrs.data} />;
    case 'AsyncImage': return <ChatGptImage attrs={attrs} />;
    case 'AsyncImageGroup': return <ChatGptImageGroup resolved={resolved} layout={attrs.layout} />;
    case 'Cite': return <ChatGptSources sources={attrs.sources} />;
    case 'MapWidgetV3':
    case 'MapWidgetV2': return <ChatGptMap data={attrs.data ?? attrs} />;
    case 'LinkCard': return <ChatGptLinkCard attrs={attrs} />;
    case 'ProductCard': return <ChatGptProductCard resolved={resolved} />;
    case 'Rating': return <ChatGptRating resolved={resolved} />;
    case 'FileCite': return <ChatGptFileCite resolved={resolved} />;
    case 'CortexFiles': return <ChatGptFiles files={attrs.data} />;
    case 'CortexSources': return <ChatGptSourceList sources={attrs.data} />;
    case 'Chart': return <ChatGptChart content={attrs.content ?? attrs} />;
    case 'math': return <ChatGptMath value={attrs.value} display={attrs.display === true} />;
    case 'CortexGraph': return <ChatGptGraph data={attrs.data} />;
    default: return <ChatGptVideo videoId={attrs.video_id ?? attrs.videoId} title={attrs.title} />;
  }
}
