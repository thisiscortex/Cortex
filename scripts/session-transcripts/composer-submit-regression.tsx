import React from 'react';
import { createRoot } from 'react-dom/client';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import { ChatInput } from '@/components/chat/composer/ChatComposer';

const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

/** Real layout regression: the scroll fade used to overlap Send at CSS zoom > 1. */
export async function verifyComposerSubmit() {
  const previousFetch = window.fetch;
  const previousStyle = document.documentElement.getAttribute('style');
  const previousClass = document.documentElement.className;
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet'; sheet.href = 'globals.css';
  await new Promise<void>((resolve, reject) => { sheet.onload = () => resolve(); sheet.onerror = () => reject(new Error('Missing composer stylesheet')); document.head.append(sheet); });
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:24px;top:230px;max-width:calc(100% - 48px)';
  document.body.append(host);
  const root = createRoot(host);
  window.fetch = async () => Response.json({});
  let sent = 0;
  let stopped = 0;
  try {
    for (const light of [false, true]) for (const scale of [1, 1.08, 1.3]) for (const width of [360, 580]) {
      document.documentElement.classList.toggle('theme-light', light);
      document.documentElement.style.setProperty('--font-scale', String(scale));
      host.style.width = `${width}px`;
      const key = `${light}:${scale}:${width}`;
      root.render(<NativeViewOcclusionProvider><ChatInput key={key} conversationKey={key} onSend={async () => { sent++; }}
        composerActions={<>{Array.from({ length: 12 }, (_, index) => <button key={index} style={{ width: 42, height: 36 }}>T{index}</button>)}</>} /></NativeViewOcclusionProvider>);
      await wait();
      const toolbar = host.querySelector<HTMLElement>('.composer-toolbar')!;
      const submit = host.querySelector<HTMLElement>('.composer-toolbar-submit')!;
      const send = submit.querySelector<HTMLButtonElement>('.composer-send')!;
      check(send.disabled && !!send.querySelector('.lucide-arrow-up'), `empty send state: ${key}`);
      check(getComputedStyle(send).opacity === '1' && getComputedStyle(send).backgroundImage === 'none', `disabled send must be opaque and neutral: ${key}`);
      const disabledBackground = getComputedStyle(send).backgroundColor;
      const tb = toolbar.getBoundingClientRect();
      const zoom = tb.width / toolbar.offsetWidth;
      const fade = getComputedStyle(toolbar, '::after');
      const fadeRight = tb.left + (parseFloat(fade.left) + parseFloat(fade.width)) * zoom;
      check(toolbar.dataset.scrollEnd === 'true', `fixture did not overflow: ${key}`);
      check(fadeRight <= submit.getBoundingClientRect().left - 1, `scroll fade covers Send: ${key}`);
      check(Number(getComputedStyle(submit).zIndex) > Number(fade.zIndex), `Send paints below the fade: ${key}`);

      host.querySelector<HTMLButtonElement>('.composer-plus-btn')!.click(); await wait();
      const menu = host.querySelector<HTMLElement>('.plus-menu-root > [role="dialog"]')!;
      check(menu, 'attachment popover did not open');
      const bounds = host.querySelector<HTMLElement>('#chat-input')!.getBoundingClientRect();
      const menuBounds = menu.getBoundingClientRect();
      check(menuBounds.left >= bounds.left && menuBounds.right <= bounds.right, `zoomed menu outside composer: ${key}`);
      host.querySelector<HTMLButtonElement>('.composer-plus-btn')!.click(); await wait();

      const input = host.querySelector<HTMLTextAreaElement>('textarea')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Fixture message');
      input.dispatchEvent(new Event('input', { bubbles: true })); await wait();
      check(!send.disabled && getComputedStyle(send).backgroundColor !== disabledBackground, `ready send is indistinguishable: ${key}`);
      const before = sent; send.click(); await wait(100);
      check(sent === before + 1, `extracted send handler did not dispatch once: ${key}`);
    }
    root.render(<NativeViewOcclusionProvider><ChatInput key="stop" onSend={async () => { sent++; }} onStop={() => { stopped++; }} disabled /></NativeViewOcclusionProvider>);
    await wait();
    const stop = host.querySelector<HTMLButtonElement>('.composer-stop');
    check(stop && !stop.disabled && !!stop.querySelector('.lucide-square'), 'Stop must remain enabled and distinct');
    stop.click(); check(stopped === 1, 'Stop callback lost during extraction');
    root.render(<NativeViewOcclusionProvider><ChatInput key="steer" conversationKey="steer" initialText="Follow up" submitMode="steer" steeringState="submitting"
      onSend={async () => { sent++; }} onStop={() => { stopped++; }} /></NativeViewOcclusionProvider>);
    await wait();
    check(host.querySelector('.composer-steer[aria-busy="true"] .lucide-loader-circle'), 'Steering pending state lost its indicator');
    check(!host.querySelector<HTMLButtonElement>('.composer-stop')!.disabled, 'Steering blocks Stop');
  } finally {
    root.unmount(); host.remove(); sheet.remove(); window.fetch = previousFetch;
    document.documentElement.className = previousClass;
    if (previousStyle === null) document.documentElement.removeAttribute('style');
    else document.documentElement.setAttribute('style', previousStyle);
  }
}
