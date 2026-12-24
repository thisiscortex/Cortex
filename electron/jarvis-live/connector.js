'use strict';

// The account connector that lets the voice backend reach the tunnel.
// The app id is stored before linking, so an interrupted create can be undone.
const crypto = require('crypto');
const { API_BASE } = require('./api');

const CONNECTOR_NAME = 'cortex-jarvis-live';
const GONE = new Set([200, 204, 404]);
const OURS = new RegExp(`^${CONNECTOR_NAME}(-[0-9a-f]{6})?$`);

function createConnector({ api, store }) {
  // Deleting a connector takes ChatGPT many seconds: that work runs after a call has
  // what it needs, one piece at a time.
  let tidying = Promise.resolve();
  const tidy = (work) => { tidying = tidying.then(work).catch(() => {}); };

  const linkUrl = (link) => `${API_BASE}aip/connectors/links/${encodeURIComponent(link)}`;
  const appUrl = (app) => `${API_BASE}aip/connectors/${encodeURIComponent(app)}`;

  async function remove() {
    const { connector } = store.read();
    if (!connector) return;
    const paths = [
      connector.link && `aip/connectors/links/${encodeURIComponent(connector.link)}`,
      connector.app && `aip/connectors/${encodeURIComponent(connector.app)}`,
    ].filter(Boolean);
    for (const suffix of paths) {
      const { status } = await api.request('DELETE', `${API_BASE}${suffix}`);
      // Keep the ids when the server did not confirm, so removal can be retried.
      if (!GONE.has(status)) throw new Error(`Removing the connector failed (HTTP ${status})`);
    }
    store.update({ connector: undefined });
  }

  /**
   * ChatGPT offers the model every connector of the account, and a call to
   * another Jarvis one reaches nobody. So only this install's is kept; another
   * computer creates its own again the next time it starts a call.
   */
  async function removeOthers(keep) {
    try {
      const { status, data } = await api.request('GET', `${API_BASE}ps/plugins/installed`);
      if (status !== 200) return;
      for (const plugin of data.plugins || []) {
        const app = plugin.canonical_app_id;
        if (app && app !== keep && OURS.test(plugin.release?.display_name || '')) {
          await api.request('DELETE', `${API_BASE}aip/connectors/${encodeURIComponent(app)}`);
        }
      }
    } catch {
      // Tidying up never stops a call.
    }
  }

  /** The user's choice to have ChatGPT use the tools without asking first. */
  async function allowAll(connector) {
    await api.need('Allowing all tools', 'PATCH', `${API_BASE}aip/connectors/links/${encodeURIComponent(connector.link)}`, {
      body: { apps_privacy_control: 'full_access' },
    });
    const next = { ...connector, autoApproved: true };
    store.update({ connector: next });
    return next;
  }

  /**
   * Creating a connector makes ChatGPT call the MCP server straight away (424
   * otherwise), so `whileServing` must poll the tunnel around the work.
   */
  async function ensure(tunnelId, { whileServing = (work) => work(), tools = '', autoApprove = false } = {}) {
    const { connector } = store.read();
    // A link already at full access is kept when the user withdraws the choice:
    // every call without it refuses the tools itself (service.js).
    if (connector?.app && connector.link && connector.tunnelId === tunnelId && connector.tools === tools) {
      const { status } = await api.request('GET', `${API_BASE}aip/connectors/${encodeURIComponent(connector.app)}`);
      if (status === 200) {
        tidy(() => removeOthers(connector.app));
        return autoApprove && !connector.autoApproved ? allowAll(connector) : connector;
      }
      if (status !== 404) throw new Error(`Checking the connector failed (HTTP ${status})`);
    }
    // A replacement does not wait for the old one to be gone. Its link goes first, so
    // the call is never offered two sets of tools; the slow part follows.
    await tidying;
    const old = store.read().connector;
    if (old?.link) await api.request('DELETE', linkUrl(old.link));
    store.update({ connector: undefined });
    let created;
    try {
      created = await whileServing(() => create(tunnelId, tools));
    } finally {
      // Should this fail, the next tidy-up of the account finds it by name.
      if (old?.app) tidy(() => api.request('DELETE', appUrl(old.app)));
    }
    tidy(() => removeOthers(created.app));
    return autoApprove ? allowAll(created) : created;
  }

  async function create(tunnelId, tools) {
    // Names are unique per account: another computer or profile has its own connector (HTTP 409 otherwise).
    const name = `${CONNECTOR_NAME}-${crypto.randomBytes(3).toString('hex')}`;
    const created = await api.need('Creating the connector', 'POST', `${API_BASE}aip/connectors/mcp`, {
      body: {
        name,
        description: 'See the shared screen video and control this computer\'s mouse and keyboard.',
        tunnel_id: tunnelId,
        auth_request: { supported_auth: [{ type: 'NONE' }] },
      },
    });
    const app = created.data.connector.id;
    store.update({ connector: { app, tunnelId, tools } });
    const info = await api.need('Reading the connector', 'GET', `${API_BASE}aip/connectors/${encodeURIComponent(app)}`);
    const linked = await api.need('Linking the connector', 'POST', `${API_BASE}aip/connectors/links/noauth`, {
      body: { connector_id: app, name, action_names: (info.data.actions || []).map((action) => action.name) },
    });
    const next = { app, tunnelId, tools, link: linked.data.id || linked.data.link.id };
    store.update({ connector: next });
    return next;
  }

  /** Undo a create that never finished. */
  async function recover() {
    const { connector } = store.read();
    if (connector && !connector.link) await remove();
  }

  return { ensure, remove, recover, settled: () => tidying };
}

module.exports = { createConnector, CONNECTOR_NAME };
