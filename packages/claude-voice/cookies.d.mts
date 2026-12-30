export declare function claudeCookieStore(home?: string): string;
export declare function decryptCookie(encrypted: Buffer, password: string, host: string): string;
export declare function readClaudeCookies(options?: { store?: string }): Promise<Record<string, string>>;
