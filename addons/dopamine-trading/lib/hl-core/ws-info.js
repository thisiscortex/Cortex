const WebSocket = require('ws');

const MAINNET_WS_URL = 'wss://api.hyperliquid.xyz/ws';
const TESTNET_WS_URL = 'wss://api.hyperliquid-testnet.xyz/ws';

function wsUrl(testnet = false) {
  return testnet ? TESTNET_WS_URL : MAINNET_WS_URL;
}

function channelForSubscription(subscription = {}) {
  if (subscription.type === 'webData3') return 'webData3';
  return subscription.type;
}

function subscribeOnce(subscription, options = {}) {
  const timeoutMs = Number(options.timeoutMs || process.env.HL_WS_TIMEOUT_MS || 5000);
  const url = options.wsUrl || wsUrl(!!options.testnet);
  const expectedChannel = channelForSubscription(subscription);

  return new Promise((resolve, reject) => {
    let settled = false;
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      finish(new Error(`Hyperliquid WS timeout for ${subscription.type}`));
    }, timeoutMs);

    function finish(err, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) reject(err);
      else resolve(value);
    }

    ws.on('open', () => {
      ws.send(JSON.stringify({ method: 'subscribe', subscription }));
    });
    ws.on('error', (err) => finish(err));
    ws.on('message', (buf) => {
      let msg = null;
      try {
        msg = JSON.parse(String(buf));
      } catch {
        return;
      }
      if (msg.channel === 'subscriptionResponse') return;
      if (msg.channel !== expectedChannel) return;
      finish(null, msg.data);
    });
  });
}

async function wsAllMids(options = {}) {
  const data = await subscribeOnce({ type: 'allMids', ...(options.dex ? { dex: options.dex } : {}) }, options);
  return data?.mids || data || {};
}

async function wsL2Book(coin, options = {}) {
  return subscribeOnce({ type: 'l2Book', coin }, options);
}

async function wsClearinghouseState(user, options = {}) {
  return subscribeOnce({ type: 'clearinghouseState', user, ...(options.dex ? { dex: options.dex } : {}) }, options);
}

async function wsAllDexsClearinghouseState(user, options = {}) {
  return subscribeOnce({ type: 'allDexsClearinghouseState', user }, options);
}

async function wsSpotState(user, options = {}) {
  return subscribeOnce({
    type: 'spotState',
    user,
    ...(options.isPortfolioMargin == null ? {} : { isPortfolioMargin: !!options.isPortfolioMargin }),
  }, options);
}

async function wsOpenOrders(user, options = {}) {
  return subscribeOnce({ type: 'openOrders', user, ...(options.dex ? { dex: options.dex } : {}) }, options);
}

async function wsUserFills(user, options = {}) {
  return subscribeOnce({
    type: 'userFills',
    user,
    ...(options.aggregateByTime == null ? {} : { aggregateByTime: !!options.aggregateByTime }),
  }, options);
}

async function wsWebData3(user, options = {}) {
  return subscribeOnce({ type: 'webData3', user }, options);
}

module.exports = {
  MAINNET_WS_URL,
  TESTNET_WS_URL,
  wsUrl,
  subscribeOnce,
  wsAllMids,
  wsL2Book,
  wsClearinghouseState,
  wsAllDexsClearinghouseState,
  wsSpotState,
  wsOpenOrders,
  wsUserFills,
  wsWebData3,
};
