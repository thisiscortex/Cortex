/** Keep hidden Electron fixtures deterministic without changing production scheduling. */
export function installDeterministicAnimationFrame(): () => void {
  const requestDescriptor = Object.getOwnPropertyDescriptor(window, 'requestAnimationFrame');
  const cancelDescriptor = Object.getOwnPropertyDescriptor(window, 'cancelAnimationFrame');
  let pending = new Map<number, FrameRequestCallback>();
  let frameTimer: number | undefined;
  let frameId = 0;

  const scheduleFrame = () => {
    if (frameTimer !== undefined) return;
    frameTimer = window.setTimeout(() => {
      frameTimer = undefined;
      const callbacks = pending;
      pending = new Map();
      const timestamp = performance.now();
      for (const callback of callbacks.values()) callback(timestamp);
      if (pending.size > 0) scheduleFrame();
    }, 16);
  };
  const requestAnimationFrame = (callback: FrameRequestCallback) => {
    const id = ++frameId;
    pending.set(id, callback);
    scheduleFrame();
    return id;
  };
  const cancelAnimationFrame = (id: number) => {
    pending.delete(id);
  };

  try {
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: requestAnimationFrame,
    });
    Object.defineProperty(window, 'cancelAnimationFrame', {
      configurable: true,
      writable: true,
      value: cancelAnimationFrame,
    });
  } catch (error) {
    if (requestDescriptor) Object.defineProperty(window, 'requestAnimationFrame', requestDescriptor);
    else delete (window as Partial<Window>).requestAnimationFrame;
    if (cancelDescriptor) Object.defineProperty(window, 'cancelAnimationFrame', cancelDescriptor);
    else delete (window as Partial<Window>).cancelAnimationFrame;
    throw error;
  }

  return () => {
    if (frameTimer !== undefined) window.clearTimeout(frameTimer);
    frameTimer = undefined;
    pending.clear();
    if (requestDescriptor) Object.defineProperty(window, 'requestAnimationFrame', requestDescriptor);
    else delete (window as Partial<Window>).requestAnimationFrame;
    if (cancelDescriptor) Object.defineProperty(window, 'cancelAnimationFrame', cancelDescriptor);
    else delete (window as Partial<Window>).cancelAnimationFrame;
  };
}
