'use client';
import { createContext } from 'react';
export const VisualizeFollowUpContext = createContext<((prompt: string) => Promise<void>) | null>(null);
export const VisualizeSessionContext = createContext('');
