'use client';

import { createContext } from 'react';

export const ChangeReviewActionsContext = createContext({
  undoDisabled: false,
});
