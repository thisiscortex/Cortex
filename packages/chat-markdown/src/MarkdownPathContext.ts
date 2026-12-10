'use client';

import { createContext } from 'react';

/** The conversation's verified project directory, when this surface has one. */
export const MarkdownPathContext = createContext<string | undefined>(undefined);

/**
 * Stable project root while a Markdown document temporarily replaces
 * MarkdownPathContext with its own directory for ordinary relative links.
 */
export const MarkdownProjectPathContext = createContext<string | undefined>(undefined);
