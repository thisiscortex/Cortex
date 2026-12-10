import assert from 'node:assert/strict';
import fs from 'node:fs';

import { handoffAppStoreCheckout } from '../lib/appstore-checkout-handoff';

// Exercise the helper below, and also guard its real coordinator wiring: an
// unused helper can pass every case while checkout still awaits remote loading.
const sessionsSource = fs.readFileSync(new URL('../components/SessionsApp.tsx', import.meta.url), 'utf8');
assert.match(sessionsSource, /onOpenAppStoreCheckout=\{\(url\) => handoffAppStoreCheckout\(\{/);

const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

{
  const navigation = deferred<void>();
  const events: string[] = [];
  const handoff = handoffAppStoreCheckout({
    url: 'https://checkout.example/session',
    browserWasOpen: false,
    navigate: async (url) => {
      events.push(`navigate:${url}`);
      await navigation.promise;
    },
    setBrowserOpen: (open) => events.push(`browser:${open}`),
    setAppStoreOpen: (open) => events.push(`store:${open}`),
    setCheckoutPending: (pending) => events.push(`pending:${pending}`),
  });

  assert.deepEqual(events, [
    'pending:true',
    'browser:true',
    'navigate:https://checkout.example/session',
    'browser:true',
    'store:false',
  ], 'the browser must open and the App Store must close as soon as navigation is dispatched');

  await handoff;
  assert.equal(events.includes('pending:false'), false, 'receipt tracking must stay armed while navigation remains healthy');

  navigation.resolve();
  await navigation.promise;
  await Promise.resolve();
  assert.equal(events.includes('pending:false'), false, 'receipt tracking must stay armed after handoff');
}

for (const browserWasOpen of [false, true]) {
  const expectedError = new Error('native navigation failed');
  const events: string[] = [];
  const navigation = deferred<void>();

  await handoffAppStoreCheckout({
    url: 'https://checkout.example/failure',
    browserWasOpen,
    navigate: async () => {
      events.push('navigate');
      await navigation.promise;
    },
    setBrowserOpen: (open) => events.push(`browser:${open}`),
    setAppStoreOpen: (open) => events.push(`store:${open}`),
    setCheckoutPending: (pending) => events.push(`pending:${pending}`),
  });

  assert.deepEqual(events.slice(-2), ['browser:true', 'store:false']);
  navigation.reject(expectedError);
  await navigation.promise.catch(() => {});
  await Promise.resolve();
  assert.equal(events.includes('pending:false'), false, 'a remote load failure must keep receipt tracking armed for Reload');
  assert.equal(events.includes(`browser:${browserWasOpen}`), browserWasOpen, 'a remote load failure must not restore a closed browser');
  assert.equal(events.filter((event) => event === 'store:false').length, 1, 'a remote load failure must not reopen the App Store');
}

{
  const expectedError = new Error('could not dispatch navigation');
  const events: string[] = [];

  await assert.rejects(
    () => handoffAppStoreCheckout({
      url: 'https://checkout.example/dispatch-failure',
      browserWasOpen: false,
      navigate: (() => {
        events.push('navigate');
        throw expectedError;
      }) as (url: string) => Promise<void>,
      setBrowserOpen: (open) => events.push(`browser:${open}`),
      setAppStoreOpen: (open) => events.push(`store:${open}`),
      setCheckoutPending: (pending) => events.push(`pending:${pending}`),
    }),
    (error) => error === expectedError,
  );

  assert.equal(events.includes('store:false'), false, 'a synchronous dispatch failure must keep the App Store open');
  assert.deepEqual(events.slice(-2), ['pending:false', 'browser:false']);
}

console.log('App Store checkout handoff verifier ok');
