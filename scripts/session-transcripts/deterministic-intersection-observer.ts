/** Make visibility-driven hidden Electron fixtures deterministic. */
export function installImmediateIntersectionObserver(): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(window, 'IntersectionObserver');
  class ImmediateIntersectionObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = '0px';
    readonly thresholds = [0];
    constructor(private readonly callback: IntersectionObserverCallback) {}
    disconnect() {}
    observe(target: Element) {
      const bounds = target.getBoundingClientRect();
      this.callback([{
        boundingClientRect: bounds,
        intersectionRatio: 1,
        intersectionRect: bounds,
        isIntersecting: true,
        rootBounds: null,
        target,
        time: performance.now(),
      }], this);
    }
    takeRecords(): IntersectionObserverEntry[] { return []; }
    unobserve() {}
  }
  Object.defineProperty(window, 'IntersectionObserver', {
    configurable: true,
    writable: true,
    value: ImmediateIntersectionObserver,
  });
  return () => {
    if (descriptor) Object.defineProperty(window, 'IntersectionObserver', descriptor);
    else Reflect.deleteProperty(window, 'IntersectionObserver');
  };
}
