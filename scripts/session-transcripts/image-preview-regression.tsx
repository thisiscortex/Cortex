import React from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { MessageImageView } from '@/components/chat/composites/TurnActivityDisclosure';
import { ImageResultGallery } from '@/components/chat/composites/ImageResultGallery';
import { localPreviewMessage, retainLatestSubmittedImages, sentAttachmentMessage } from '@/components/chat/sentAttachments';
import { NativeViewOcclusionProvider, useNativeViewOcclusionCount } from '@/components/NativeViewOcclusion';
import en from '@/messages/en.json';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function OcclusionProbe() {
  const count = useNativeViewOcclusionCount();
  return <output data-image-preview-occlusion={count} />;
}

function occlusionCount(host: HTMLElement): number {
  const value = host.querySelector('output[data-image-preview-occlusion]')?.getAttribute('data-image-preview-occlusion');
  return value === undefined || value === null ? Number.NaN : Number(value);
}

function closePreview(dialog: HTMLElement): void {
  const close = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close preview"]');
  if (!close) throw new Error('image lightbox has no accessible close action');
  close.click();
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

function mockZoomViewport(dialog: HTMLElement) {
  const body = dialog.querySelector<HTMLElement>('.media-preview-body');
  const image = dialog.querySelector<HTMLImageElement>('.media-preview-image');
  if (!body || !image) throw new Error('image lightbox lost its zoom viewport');
  let scrollLeft = 0;
  let scrollTop = 0;
  const capturedPointers = new Set<number>();
  const width = () => Number.parseFloat(image.style.width) || 400;
  const height = () => Number.parseFloat(image.style.height) || 300;
  Object.defineProperties(body, {
    clientWidth: { configurable: true, get: () => 400 },
    clientHeight: { configurable: true, get: () => 300 },
    scrollWidth: { configurable: true, get: () => Math.max(400, width()) },
    scrollHeight: { configurable: true, get: () => Math.max(300, height()) },
    scrollLeft: {
      configurable: true,
      get: () => scrollLeft,
      set: (value: number) => { scrollLeft = Math.max(0, Math.min(value, width() - 400)); },
    },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => { scrollTop = Math.max(0, Math.min(value, height() - 300)); },
    },
  });
  body.setPointerCapture = (pointerId: number) => { capturedPointers.add(pointerId); };
  body.hasPointerCapture = (pointerId: number) => capturedPointers.has(pointerId);
  body.releasePointerCapture = (pointerId: number) => { capturedPointers.delete(pointerId); };
  body.getBoundingClientRect = () => rect(0, 0, 400, 300);
  image.getBoundingClientRect = () => rect(-scrollLeft, -scrollTop, width(), height());
  return {
    body,
    image,
    dimensions: () => ({ width: width(), height: height() }),
    scroll: () => ({ left: scrollLeft, top: scrollTop }),
  };
}

function assertZoomState(dialog: HTMLElement, percent: number, message: string): void {
  const image = dialog.querySelector<HTMLImageElement>('.media-preview-image');
  const value = dialog.querySelector<HTMLButtonElement>('.media-preview-zoom-value');
  if (image?.getAttribute('data-zoom') !== String(percent)
    || value?.textContent !== `${percent}%`) {
    throw new Error(message);
  }
}

function zoomPercent(dialog: HTMLElement): number {
  return Number(dialog.querySelector<HTMLImageElement>('.media-preview-image')?.getAttribute('data-zoom'));
}

function dragState(body: HTMLElement): string | null {
  return body.getAttribute('data-dragging');
}

function pannableState(body: HTMLElement): string | null {
  return body.getAttribute('data-pannable');
}

function assertDimensions(
  actual: { width: number; height: number },
  expected: { width: number; height: number },
  message: string,
): void {
  if (Math.abs(actual.width - expected.width) > 0.5 || Math.abs(actual.height - expected.height) > 0.5) {
    throw new Error(`${message} (${actual.width}x${actual.height})`);
  }
}

/** A canonical remote row must keep the already visible local image while its URL stalls. */
export async function verifyImagePreviewTransition(): Promise<void> {
  const globalStyles = document.createElement('link');
  globalStyles.rel = 'stylesheet';
  globalStyles.href = 'globals.css';
  const stylesLoaded = new Promise<void>((resolve, reject) => {
    globalStyles.addEventListener('load', () => resolve(), { once: true });
    globalStyles.addEventListener('error', () => reject(new Error('Could not load production global styles.')), { once: true });
  });
  document.head.append(globalStyles);
  await stylesLoaded;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (image: React.ReactNode) => root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <NativeViewOcclusionProvider>
        <OcclusionProbe />
        {image}
      </NativeViewOcclusionProvider>
    </NextIntlClientProvider>,
  );
  try {
    const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/NioAAAAASUVORK5CYII=';
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const wideImage = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320"><rect width="640" height="320" fill="#315ea8"/></svg>')}`;
    host.style.width = '320px';
    render(
      <div className="msg user">
        <div className="avatar" />
        <div className="msg-inner">
          <div className="bubble">
            <div className="msg-images">
              <MessageImageView img={{ name: 'wide.png', url: wideImage }} />
            </div>
          </div>
        </div>
      </div>,
    );
    await wait(100);
    const narrowBubble = host.querySelector<HTMLElement>('.msg.user .bubble');
    const narrowPreview = host.querySelector<HTMLElement>('.msg.user .msg-image-preview');
    const narrowImage = host.querySelector<HTMLImageElement>('.msg.user .msg-image');
    if (!narrowBubble || !narrowPreview || !narrowImage) throw new Error('narrow image bubble fixture did not render');
    const bubbleBounds = narrowBubble.getBoundingClientRect();
    const previewBounds = narrowPreview.getBoundingClientRect();
    const imageBounds = narrowImage.getBoundingClientRect();
    if (previewBounds.right > bubbleBounds.right + 0.5
      || imageBounds.right > bubbleBounds.right + 0.5) {
      throw new Error(`inline image escaped the narrow user bubble (bubble ${bubbleBounds.left}-${bubbleBounds.right}, preview ${previewBounds.left}-${previewBounds.right}, image ${imageBounds.left}-${imageBounds.right})`);
    }

    host.style.width = '';
    const local = localPreviewMessage('', [new File([bytes], 'image.png', { type: 'image/png' })]);
    render(<MessageImageView img={local.images![0]} />);
    await wait(100);
    if (occlusionCount(host) !== 0) throw new Error('closed image preview claimed native-view occlusion');
    const first = host.querySelector('img');
    if (!first?.src.startsWith('blob:') || first.naturalWidth === 0) {
      throw new Error('local image was not visible before upload');
    }
    const previewButton = host.querySelector<HTMLButtonElement>('.msg-image-preview');
    if (!previewButton || previewButton.getAttribute('aria-label') !== 'Preview image.png') {
      throw new Error('local image has no accessible preview action');
    }
    previewButton.click(); await wait(30);
    let dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Preview image.png"]');
    if (occlusionCount(host) !== 1) throw new Error('open image preview did not occlude the native browser view');
    if (!dialog?.querySelector<HTMLImageElement>('img')?.src.startsWith('blob:')) {
      throw new Error('local image preview did not open the full blob');
    }
    if (dialog.querySelector('.media-preview-hint') || dialog.querySelector<HTMLImageElement>('img')?.style.display !== 'block') {
      throw new Error('cached local image preview remained stuck in loading state');
    }
    const zoom = mockZoomViewport(dialog);
    assertZoomState(dialog, 100, 'image lightbox did not start at 100% zoom');
    if (zoom.image.draggable || pannableState(zoom.body) !== 'false' || dragState(zoom.body) !== 'false') {
      throw new Error('100% image preview exposed drag-to-pan behavior');
    }
    const pointer = (type: string, clientX: number, clientY: number, pointerId = 7) => {
      zoom.body.dispatchEvent(new PointerEvent(type, {
        bubbles: true,
        button: 0,
        buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
        clientX,
        clientY,
        isPrimary: true,
        pointerId,
        pointerType: 'mouse',
      }));
    };
    pointer('pointerdown', 200, 150);
    pointer('pointermove', 260, 210);
    pointer('pointerup', 260, 210);
    await wait(30);
    if (zoom.scroll().left !== 0 || zoom.scroll().top !== 0 || dragState(zoom.body) !== 'false') {
      throw new Error('pointer drag panned the image at 100%');
    }
    const ordinaryWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ctrlKey: false,
      clientX: 300,
      clientY: 225,
      deltaY: -40,
    });
    zoom.body.dispatchEvent(ordinaryWheel); await wait(30);
    assertZoomState(dialog, 100, 'ordinary wheel input changed image zoom');
    if (ordinaryWheel.defaultPrevented) throw new Error('ordinary wheel input was incorrectly captured as pinch zoom');

    const pinch = (deltaY: number) => {
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        clientX: 300,
        clientY: 225,
        deltaY,
      });
      zoom.body.dispatchEvent(event);
      return event;
    };
    const firstPinch = pinch(-40); await wait(50);
    const firstPinchZoom = zoomPercent(dialog);
    if (!firstPinch.defaultPrevented || firstPinchZoom <= 100 || firstPinchZoom >= 300) {
      throw new Error(`ctrl+wheel pinch did not apply a bounded zoom increment (${firstPinchZoom}%)`);
    }
    const firstPinchDimensions = zoom.dimensions();
    if (firstPinchDimensions.width <= 400 || firstPinchDimensions.height <= 300
      || Math.abs(firstPinchDimensions.width / firstPinchDimensions.height - 4 / 3) > 0.01) {
      throw new Error(`pinch zoom did not resize the fitted visual image stage (${firstPinchDimensions.width}x${firstPinchDimensions.height})`);
    }
    let imageRect = zoom.image.getBoundingClientRect();
    const anchoredX = (300 - imageRect.left) / imageRect.width;
    const anchoredY = (225 - imageRect.top) / imageRect.height;
    if (Math.abs(anchoredX - 0.75) > 0.01 || Math.abs(anchoredY - 0.75) > 0.01) {
      throw new Error(`pinch zoom did not keep the image point under the gesture cursor (${anchoredX}, ${anchoredY})`);
    }
    pinch(-40); await wait(50);
    const secondPinchZoom = zoomPercent(dialog);
    if (secondPinchZoom <= firstPinchZoom || secondPinchZoom > 300) {
      throw new Error(`successive pinch zoom did not increase continuously (${firstPinchZoom}% -> ${secondPinchZoom}%)`);
    }
    for (let attempt = 0; attempt < 8 && zoomPercent(dialog) < 300; attempt += 1) {
      pinch(-10_000); await wait(30);
    }
    assertZoomState(dialog, 300, 'pinch zoom did not clamp at 300%');
    assertDimensions(zoom.dimensions(), { width: 1200, height: 900 }, 'maximum pinch zoom lost its visual dimensions');
    imageRect = zoom.image.getBoundingClientRect();
    const maximumAnchoredX = (300 - imageRect.left) / imageRect.width;
    const maximumAnchoredY = (225 - imageRect.top) / imageRect.height;
    if (Math.abs(maximumAnchoredX - 0.75) > 0.01 || Math.abs(maximumAnchoredY - 0.75) > 0.01) {
      throw new Error(`maximum pinch zoom lost its gesture anchor (${maximumAnchoredX}, ${maximumAnchoredY})`);
    }
    for (let attempt = 0; attempt < 12 && zoomPercent(dialog) > 50; attempt += 1) {
      pinch(10_000); await wait(30);
    }
    assertZoomState(dialog, 50, 'pinch zoom did not clamp at 50%');
    assertDimensions(zoom.dimensions(), { width: 200, height: 150 }, 'minimum pinch zoom lost its visual dimensions');
    if (zoom.image.getAttribute('aria-label') !== 'Double-click to zoom in'
      || zoom.image.getAttribute('data-zoomed') !== 'false'
      || pannableState(zoom.body) !== 'false') {
      throw new Error('sub-100% zoom exposed the wrong double-click or drag affordance');
    }
    dialog.querySelector<HTMLButtonElement>('.media-preview-zoom-value')?.click(); await wait(30);
    assertZoomState(dialog, 100, 'zoom reset did not restore 100% after pinch gestures');
    assertDimensions(zoom.dimensions(), { width: 400, height: 300 }, 'zoom reset did not restore fitted image dimensions');

    zoom.image.dispatchEvent(new MouseEvent('dblclick', {
      bubbles: true,
      clientX: 300,
      clientY: 225,
    }));
    await wait(50);
    assertZoomState(dialog, 200, 'double-click did not zoom the image from 100% to 200%');
    assertDimensions(zoom.dimensions(), { width: 800, height: 600 }, 'double-click zoom lost its 200% visual dimensions');
    if (zoom.scroll().left !== 400 || zoom.scroll().top !== 300) {
      throw new Error(`double-click zoom did not center its image point in the viewport (${zoom.scroll().left}, ${zoom.scroll().top})`);
    }
    if (pannableState(zoom.body) !== 'true' || dragState(zoom.body) !== 'false') {
      throw new Error('zoomed image preview did not expose idle drag-to-pan state');
    }
    zoom.body.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      button: 2,
      buttons: 2,
      clientX: 200,
      clientY: 150,
      isPrimary: true,
      pointerId: 5,
      pointerType: 'mouse',
    }));
    pointer('pointermove', 100, 50, 5);
    zoom.body.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      button: 0,
      buttons: 1,
      clientX: 200,
      clientY: 150,
      isPrimary: false,
      pointerId: 6,
      pointerType: 'mouse',
    }));
    pointer('pointermove', 100, 50, 6); await wait(30);
    if (zoom.scroll().left !== 400 || zoom.scroll().top !== 300 || dragState(zoom.body) !== 'false') {
      throw new Error('non-primary or non-left pointer started image panning');
    }
    pointer('pointerdown', 200, 150); await wait(30);
    pointer('pointermove', 202, 152); await wait(20);
    if (dragState(zoom.body) !== 'false' || zoom.scroll().left !== 400 || zoom.scroll().top !== 300) {
      throw new Error('sub-threshold pointer movement started image panning');
    }
    pointer('pointermove', 260, 210); await wait(30);
    if (dragState(zoom.body) !== 'true') throw new Error('primary pointer did not start image panning');
    if (zoom.scroll().left !== 340 || zoom.scroll().top !== 240) {
      throw new Error(`image drag did not apply its pointer delta (${zoom.scroll().left}, ${zoom.scroll().top})`);
    }
    pointer('pointermove', -1_000, -1_000); await wait(30);
    if (zoom.scroll().left !== 400 || zoom.scroll().top !== 300) {
      throw new Error('image drag did not clamp at the maximum scroll bounds');
    }
    pointer('pointermove', 2_000, 2_000); await wait(30);
    if (zoom.scroll().left !== 0 || zoom.scroll().top !== 0) {
      throw new Error('image drag did not clamp at the minimum scroll bounds');
    }
    pointer('pointerup', 2_000, 2_000); await wait(30);
    if (dragState(zoom.body) !== 'false') throw new Error('pointerup did not end image panning');
    pointer('pointermove', 1_900, 1_900); await wait(30);
    if (zoom.scroll().left !== 0 || zoom.scroll().top !== 0) throw new Error('image kept panning after pointerup');

    pointer('pointerdown', 200, 150, 8);
    pointer('pointermove', 150, 100, 8);
    pointer('pointercancel', 150, 100, 8); await wait(30);
    const afterCancel = zoom.scroll();
    pointer('pointermove', 100, 50, 8); await wait(30);
    if (zoom.scroll().left !== afterCancel.left || zoom.scroll().top !== afterCancel.top
      || dragState(zoom.body) !== 'false') {
      throw new Error('pointercancel did not end image panning');
    }

    pointer('pointerdown', 200, 150, 9);
    zoom.body.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 9 }));
    await wait(30);
    if (dragState(zoom.body) !== 'false') throw new Error('lostpointercapture did not end image panning');

    pointer('pointerdown', 200, 150, 10); await wait(30);
    window.dispatchEvent(new Event('blur')); await wait(30);
    const afterBlur = zoom.scroll();
    pointer('pointermove', 100, 50, 10); await wait(30);
    if (zoom.scroll().left !== afterBlur.left || zoom.scroll().top !== afterBlur.top
      || dragState(zoom.body) !== 'false') {
      throw new Error('window blur did not end image panning');
    }
    zoom.image.dispatchEvent(new MouseEvent('click', { bubbles: true })); await wait(20);
    assertZoomState(dialog, 200, 'click after image drag changed zoom or dismissed the preview');
    await wait(420);
    zoom.image.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 200, clientY: 150 }));
    await wait(30);
    assertZoomState(dialog, 100, 'second double-click did not reset the image to 100%');
    if (zoom.scroll().left !== 0 || zoom.scroll().top !== 0) {
      throw new Error('resetting image zoom did not restore the viewport origin');
    }
    assertDimensions(zoom.dimensions(), { width: 400, height: 300 }, 'double-click reset lost the fitted visual dimensions');
    zoom.image.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 300, clientY: 225 }));
    await wait(50);
    assertZoomState(dialog, 200, 'image did not return to 200% before close-reset check');
    closePreview(dialog); await wait(30);
    if (document.querySelector('[role="dialog"][aria-label="Preview image.png"]')) {
      throw new Error('local image preview did not close');
    }
    if (occlusionCount(host) !== 0) throw new Error('closing image preview did not release native-view occlusion');

    const uploaded = sentAttachmentMessage('', [{ name: 'image.png', imageUrl: '/uploaded-preview.png' }], String(local.timestamp));
    retainLatestSubmittedImages([local], [uploaded]);
    render(<MessageImageView key="uploaded" img={uploaded.images![0]} />);
    await wait(100);
    const uploadPreview = host.querySelector('img');
    if (!uploadPreview?.src.startsWith('blob:') || uploadPreview.naturalWidth === 0) {
      throw new Error('uploaded row blanked the local image before remote load');
    }

    // The first readback after reasoning may contain the user row without images.
    const incomplete = retainLatestSubmittedImages([uploaded], [{ role: 'user', text: '', timestamp: local.timestamp }]);
    if (incomplete[0].images?.[0]?.url !== uploaded.images![0].url) {
      throw new Error('partial canonical row dropped the submitted image');
    }
    render(<MessageImageView key="incomplete" img={incomplete[0].images![0]} />);
    await wait(100);
    const partialPreview = host.querySelector('img');
    if (!partialPreview?.src.startsWith('blob:') || partialPreview.naturalWidth === 0) {
      throw new Error('partial canonical row blanked the local image');
    }

    const missingRow = retainLatestSubmittedImages(incomplete, []);
    if (missingRow[0]?.images?.[0]?.url !== uploaded.images![0].url) {
      throw new Error('partial canonical read dropped the entire submitted row');
    }

    // Provider readback can change both the URL and the display name after reasoning.
    const canonical = sentAttachmentMessage('', [{ name: 'image', imageUrl: '/canonical-preview.png' }], String(local.timestamp));
    retainLatestSubmittedImages(missingRow, [canonical]);
    render(<MessageImageView key="canonical" img={canonical.images![0]} />);
    await wait(100);
    const replacement = host.querySelector('img');
    if (!replacement?.src.startsWith('blob:') || replacement.naturalWidth === 0) {
      throw new Error('canonical row blanked the local image before remote load');
    }
    host.querySelector<HTMLButtonElement>('.msg-image-preview')?.click(); await wait(30);
    dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Preview image"]');
    if (dialog) assertZoomState(dialog, 100, 'image zoom did not reset after close and item replacement');
    if (!dialog?.querySelector<HTMLImageElement>('img')?.src.startsWith('blob:')) {
      throw new Error('placeholder-backed remote image did not open its visible local preview');
    }
    closePreview(dialog); await wait(30);

    // /remote.png does not exist in the harness and would fail (and swap the button
    // for the fallback link) at an unpredictable moment. Serve the fixture for that
    // exact <img src> only; the lightbox's `?variant=preview` URL is left untouched.
    const fixture = `data:image/png;base64,${base64}`;
    const srcDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
    const setAttribute = Element.prototype.setAttribute;
    const serve = (value: string) => value === '/remote.png' ? fixture : value;
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...srcDescriptor,
      set(this: HTMLImageElement, value: string) { srcDescriptor.set!.call(this, serve(value)); },
    });
    Element.prototype.setAttribute = function patched(this: Element, name: string, value: string) {
      return setAttribute.call(this, name, this instanceof HTMLImageElement && name === 'src' ? serve(value) : value);
    };
    try {
      render(<MessageImageView key="remote" img={{ name: 'remote.png', url: '/remote.png' }} />);
      await wait(100);
      const remoteButton = host.querySelector<HTMLButtonElement>('.msg-image-preview');
      if (remoteButton?.getAttribute('aria-label') !== 'Preview remote.png') {
        throw new Error('remote image has no accessible preview action');
      }
      remoteButton.click(); await wait(30);
      dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Preview remote.png"]');
      if (!dialog?.querySelector<HTMLImageElement>('img')?.src.endsWith('/remote.png?variant=preview')) {
        throw new Error('remote image did not open the preview endpoint in the lightbox');
      }
      closePreview(dialog); await wait(30);
    } finally {
      Element.prototype.setAttribute = setAttribute;
      Object.defineProperty(HTMLImageElement.prototype, 'src', srcDescriptor);
    }

    // A remote image that cannot load keeps the original new-tab fallback link.
    render(<MessageImageView key="remote-missing" img={{ name: 'missing.png', url: '/missing.png' }} />);
    await wait(30);
    host.querySelector<HTMLImageElement>('img')?.dispatchEvent(new Event('error'));
    await wait(30);
    host.querySelector<HTMLImageElement>('img')?.dispatchEvent(new Event('error'));
    await wait(30);
    const fallback = host.querySelector<HTMLAnchorElement>('a.msg-image-fallback');
    if (!fallback?.getAttribute('href')?.endsWith('/missing.png?variant=preview') || fallback.target !== '_blank') {
      throw new Error('a remote image that fails to load lost its fallback link');
    }

    render(<MessageImageView key="data" img={{ name: 'tool-capture.png', url: `data:image/png;base64,${base64}` }} />);
    await wait(100);
    host.querySelector<HTMLButtonElement>('.msg-image-preview')?.click(); await wait(30);
    dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Preview tool-capture.png"]');
    if (!dialog?.querySelector<HTMLImageElement>('img')?.src.startsWith('data:image/png')) {
      throw new Error('tool image data URL did not open in the full preview');
    }
    if (dialog.querySelector('.media-preview-hint') || dialog.querySelector<HTMLImageElement>('img')?.style.display !== 'block') {
      throw new Error('tool image data URL preview remained stuck in loading state');
    }
    closePreview(dialog); await wait(30);

    // Escape closes the lightbox from the keyboard (capture listener on window).
    render(<MessageImageView key="escape" img={{ name: 'escape.png', url: `data:image/png;base64,${base64}` }} />);
    await wait(100);
    host.querySelector<HTMLButtonElement>('.msg-image-preview')?.click(); await wait(30);
    if (!document.querySelector('[role="dialog"][aria-label="Preview escape.png"]')) throw new Error('escape fixture did not open');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(30);
    if (document.querySelector('[role="dialog"][aria-label="Preview escape.png"]')) {
      throw new Error('Escape did not close the image lightbox');
    }
    if (occlusionCount(host) !== 0) throw new Error('Escape did not release image-preview native occlusion');

    render(<ImageResultGallery images={[{ name: 'gallery.png', url: `data:image/png;base64,${base64}` }]} />);
    await wait(100);
    const galleryButton = host.querySelector<HTMLButtonElement>('button[aria-label="Preview gallery.png"]');
    if (!galleryButton) throw new Error('result gallery image has no accessible preview action');
    galleryButton.click(); await wait(30);
    dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Preview gallery.png"]');
    if (!dialog?.querySelector<HTMLImageElement>('img')?.src.startsWith('data:image/png')) {
      throw new Error('result gallery image did not open in the lightbox');
    }
  } finally {
    root.unmount();
    host.remove();
    globalStyles.remove();
  }
}
