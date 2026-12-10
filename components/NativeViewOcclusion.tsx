'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react';

interface NativeViewOcclusionContextValue {
  count: number;
  acquire: () => () => void;
}

const NativeViewOcclusionContext = createContext<NativeViewOcclusionContextValue | null>(null);

export function NativeViewOcclusionProvider({ children }: { children: ReactNode }) {
  const [tokens, setTokens] = useState<Set<symbol>>(() => new Set());

  const acquire = useCallback(() => {
    const token = Symbol('native-view-occlusion');
    let released = false;

    setTokens((current) => {
      if (current.has(token)) return current;
      const next = new Set(current);
      next.add(token);
      return next;
    });

    return () => {
      if (released) return;
      released = true;
      setTokens((current) => {
        if (!current.has(token)) return current;
        const next = new Set(current);
        next.delete(token);
        return next;
      });
    };
  }, []);

  const value = useMemo(
    () => ({
      count: tokens.size,
      acquire,
    }),
    [acquire, tokens.size],
  );

  return (
    <NativeViewOcclusionContext.Provider value={value}>
      {children}
    </NativeViewOcclusionContext.Provider>
  );
}

function useNativeViewOcclusionContext() {
  const context = useContext(NativeViewOcclusionContext);
  if (!context) {
    throw new Error('Native view occlusion hooks must be used inside NativeViewOcclusionProvider');
  }
  return context;
}

export function useNativeViewOcclusion(open: boolean) {
  const { acquire } = useNativeViewOcclusionContext();
  const releaseRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!open) {
      releaseRef.current?.();
      releaseRef.current = null;
      return;
    }

    releaseRef.current ??= acquire();
    return () => {
      releaseRef.current?.();
      releaseRef.current = null;
    };
  }, [acquire, open]);
}

export function useNativeViewOcclusionCount() {
  return useNativeViewOcclusionContext().count;
}

type AppOverlayProps = ComponentPropsWithoutRef<'div'> & {
  occludesNativeView?: boolean;
};

export function AppOverlay({
  occludesNativeView = true,
  children,
  ...props
}: AppOverlayProps) {
  useNativeViewOcclusion(occludesNativeView);

  return <div {...props}>{children}</div>;
}
