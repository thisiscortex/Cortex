import React from 'react';
import { createRoot } from 'react-dom/client';
import AboutPage from '../../components/AboutPage';
import { AutoUpdater } from '../../components/updater/AutoUpdater';
import {
  NativeViewOcclusionProvider,
  useNativeViewOcclusionCount,
} from '../../components/NativeViewOcclusion';

declare global {
  interface Window {
    updaterClock: Map<number, { callback: () => void; delay: number }>;
    unmountUpdater: () => void;
  }
}

// Advance the production one-minute interval without waiting wall-clock minutes.
let nextTimer = 1;
window.updaterClock = new Map();
window.setInterval = ((callback: () => void, delay: number) => {
  const id = nextTimer++;
  window.updaterClock.set(id, { callback, delay });
  return id;
}) as typeof window.setInterval;
window.clearInterval = (id) => { if (typeof id === 'number') window.updaterClock.delete(id); };

function WorkspaceFixture() {
  const nativeViewOcclusionCount = useNativeViewOcclusionCount();

  return (
    <>
      <div
        data-native-view-host=""
        aria-hidden="true"
        style={{ position: 'fixed', inset: '0 0 0 auto', width: 360 }}
      />
      <output
        hidden
        data-native-view-occlusion-count={nativeViewOcclusionCount}
      >
        {nativeViewOcclusionCount}
      </output>
      <AutoUpdater enabled />
    </>
  );
}

const root = createRoot(document.getElementById('root')!);
window.unmountUpdater = () => root.unmount();
root.render(location.pathname === '/about'
  ? <AboutPage />
  : <NativeViewOcclusionProvider><WorkspaceFixture /></NativeViewOcclusionProvider>);
