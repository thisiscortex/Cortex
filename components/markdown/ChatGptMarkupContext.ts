import { createContext } from 'react';

/** True inside a ChatGPT web transcript, whose replies carry ChatGPT markup. */
export const ChatGptMarkupContext = createContext(false);
