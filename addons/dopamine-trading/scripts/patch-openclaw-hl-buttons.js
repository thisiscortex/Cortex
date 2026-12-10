#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const MARKER = 'dopamine_hl_buttons_patch_v4';
const skillDir = process.env.DOPAMINE_HL_SKILL_DIR || '/data/.openclaw/workspace/skills/dopamine-general-trading-skill';
const actionFile = path.join(skillDir, 'run/telegram-actions.jsonl');
const inputFile = path.join(skillDir, 'run/telegram-inputs.json');

function existingRoots() {
  return [
    '/usr/local/lib/node_modules/openclaw',
    '/app/node_modules/openclaw',
    '/opt/openclaw',
    '/app/openclaw',
    '/home/node/openclaw',
  ].filter((p) => fs.existsSync(path.join(p, 'dist')));
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.isFile() && p.endsWith('.js')) out.push(p);
  }
  return out;
}

function patchFile(file) {
  const src = fs.readFileSync(file, 'utf8');
  if (src.includes(MARKER)) return false;
  if (!src.includes('callback_query')) return false;
  const anchors = [
    'bot.on("callback_query", async (ctx, next) => {',
    "bot.on('callback_query', async (ctx, next) => {",
    'bot.on("callback_query", async (ctx) => {',
    "bot.on('callback_query', async (ctx) => {",
  ];
  let idx = -1;
  for (const a of anchors) {
    idx = src.indexOf(a);
    if (idx >= 0) break;
  }
  if (idx < 0) return false;

  const injection = `
// ${MARKER}
function dopamineHlActionMessage(data) {
  const parts = String(data || "").split(":");
  const action = parts[1] || "";
  const id = parts[2] || "";
  const rest = parts.slice(3);
  const marketLabels = { perp: "perp markets", spot: "spot markets", outcome: "outcome markets", hip4: "outcome markets", "hip-4": "outcome markets" };
  if (action === "menu" && id === "markets") return "📊 Opening market menu.";
  if (action === "markets") return "📊 Loading " + (marketLabels[id] || "markets") + ".";
  if (action === "account") return "💼 Loading Hyperliquid account state.";
  if (action === "oq") return "❓ Loading question details and answer prices.";
  if (action === "oqo") return "📌 Loading outcome market details.";
  if (action === "oa") return rest[0] === "0" || rest[0] === "1"
    ? "🎯 Loading selected answer prices and trade actions."
    : "✅ Loading answer prices and trade actions.";
  if (action === "ot") {
    const tradeSide = String(rest[1] || "").toLowerCase();
    return "💵 Preparing amount choices for " + (tradeSide === "sell" ? "sell" : "buy") + " order.";
  }
  if (action === "amt") {
    const tradeSide = String(rest[2] || "").toLowerCase();
    const usd = rest[3] || "";
    return "🧾 Building " + (usd ? "$" + usd + " " : "") + (tradeSide === "sell" ? "sell" : "buy") + " confirmation ticket.";
  }
  if (action === "custom") return "✍️ Opening custom amount input.";
  if (action === "confirm") return "✅ Submitting confirmed Hyperliquid order.";
  if (action === "cancel") return "✖️ Cancelling confirmation ticket.";
  return "⚙️ Processing Hyperliquid action.";
}

bot.on("message:text", async (ctx, next) => {
  const msg = ctx && ctx.message ? ctx.message : null;
  const text = String(msg && msg.text ? msg.text : "").trim();
  const chatId = msg && msg.chat ? msg.chat.id : null;
  const fromId = msg && msg.from ? msg.from.id : null;
  if (!text || text.startsWith("/") || chatId == null || fromId == null) {
    if (typeof next === "function") return next();
    return;
  }
  let hasPendingHyperliquidInput = false;
  try {
    const fsPromises = await import("node:fs/promises");
    const raw = await fsPromises.readFile(${JSON.stringify(inputFile)}, "utf8").catch(() => "");
    const doc = raw ? JSON.parse(raw) : {};
    const pending = doc && doc.inputs ? doc.inputs[String(chatId) + ":" + String(fromId)] : null;
    hasPendingHyperliquidInput = !!pending && pending.status === "pending" && Number(pending.expiresAt || 0) > Date.now();
  } catch {}
  if (!hasPendingHyperliquidInput) {
    if (typeof next === "function") return next();
    return;
  }
  try {
    const fsPromises = await import("node:fs/promises");
    await fsPromises.mkdir(${JSON.stringify(path.dirname(actionFile))}, { recursive: true });
    try { await fsPromises.chmod(${JSON.stringify(path.dirname(actionFile))}, 0o775); } catch {}
    await fsPromises.appendFile(${JSON.stringify(actionFile)}, JSON.stringify({
      ts: Date.now(),
      data: "hl:text",
      text,
      fromId,
      chatId,
      messageId: msg ? msg.message_id : null
    }) + "\\n", "utf8");
    try { await fsPromises.chmod(${JSON.stringify(actionFile)}, 0o664); } catch {}
  } catch (err) {
    try { await ctx.reply("Hyperliquid text queue failed: " + String(err && err.message ? err.message : err)); } catch {}
    return;
  }
});

bot.on("callback_query", async (ctx, next) => {
  const callback = ctx && ctx.update ? ctx.update.callback_query : null;
  const data = String(callback && callback.data ? callback.data : "").trim();
  if (!data.startsWith("hl:")) {
    if (typeof next === "function") return next();
    return;
  }
  const actionMessage = dopamineHlActionMessage(data);
  try { await ctx.answerCbQuery(actionMessage); } catch {}
  try {
    const fsPromises = await import("node:fs/promises");
    await fsPromises.mkdir(${JSON.stringify(path.dirname(actionFile))}, { recursive: true });
    try { await fsPromises.chmod(${JSON.stringify(path.dirname(actionFile))}, 0o775); } catch {}
    await fsPromises.appendFile(${JSON.stringify(actionFile)}, JSON.stringify({
      ts: Date.now(),
      data,
      fromId: callback && callback.from ? callback.from.id : null,
      chatId: callback && callback.message && callback.message.chat ? callback.message.chat.id : null,
      messageId: callback && callback.message ? callback.message.message_id : null
    }) + "\\n", "utf8");
    try { await fsPromises.chmod(${JSON.stringify(actionFile)}, 0o664); } catch {}
  } catch (err) {
    try { await ctx.reply("Hyperliquid action queue failed: " + String(err && err.message ? err.message : err)); } catch {}
    return;
  }
  try { await ctx.reply(actionMessage + " I’ll send the result here shortly."); } catch {}
});

`;
  fs.writeFileSync(`${file}.bak_hl_buttons`, src, 'utf8');
  fs.writeFileSync(file, src.slice(0, idx) + injection + src.slice(idx), 'utf8');
  return true;
}

const roots = existingRoots();
if (!roots.length) {
  console.error('OpenClaw runtime root not found.');
  process.exit(1);
}

let patched = 0;
for (const root of roots) {
  for (const file of walk(path.join(root, 'dist'))) {
    if (patchFile(file)) {
      patched += 1;
      console.log(`patched ${file}`);
    }
  }
}

console.log(patched ? `patched ${patched} file(s)` : 'patch already present or callback handler not found');
