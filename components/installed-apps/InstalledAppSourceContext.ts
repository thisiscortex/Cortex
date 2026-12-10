'use client';

import { createContext } from 'react';
import type { InstalledAppSourceContextValue } from './types';

export const InstalledAppSourceContext = createContext<InstalledAppSourceContextValue | null>(null);
