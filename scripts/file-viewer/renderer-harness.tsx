import React from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../messages/en.json';
import { NativeViewOcclusionProvider } from '../../components/NativeViewOcclusion';
import { FileViewerHost } from '../../components/file-viewer/FileViewerHost';
import { FileTarget } from '../../components/file-viewer/FileTarget';
import { MarkdownPathContext } from '../../components/markdown/MarkdownPathContext';
import MarkdownMessage from '../../components/markdown/MarkdownMessage';

const fixtures = (window as unknown as { proof: { root: string } }).proof.root;
const names = ['sample.cpp', 'sample.tsx', 'sample.py', 'sample.go', 'sample.rs', 'sample.txt', 'sample.md', 'sample.html', 'example.svg', 'example.pdf', 'binary.bin', 'missing.txt', 'slow.txt', 'large.cpp'];
const root = document.createElement('main');
document.body.append(root);
createRoot(root).render(<NextIntlClientProvider locale="en" messages={messages}>
  <NativeViewOcclusionProvider>
    <h1>File viewer runtime verification</h1>
    <textarea aria-label="Preserved chat draft" defaultValue="Draft must survive file preview." />
    <nav aria-label="Fixture files">{names.map(name => <FileTarget key={name} target={{ path: `${fixtures}/${name}`, projectRoot: fixtures, line: name === 'sample.cpp' ? 2 : undefined }}>{name}</FileTarget>)}</nav>
    <MarkdownPathContext.Provider value={fixtures}>
      <MarkdownMessage text={'[Open relative source](sample.cpp:2)\n\n`sample.tsx`\n\n`SessionsApp.tsx:2`\n\n[HTML mockup](sample.html)\n\n[Image](example.svg)'} />
    </MarkdownPathContext.Provider>
    <FileViewerHost />
  </NativeViewOcclusionProvider>
</NextIntlClientProvider>);
