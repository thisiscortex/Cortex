"""HTML web dashboard served via aiohttp – accessible at the Railway URL."""
from __future__ import annotations

import time
import aiohttp
import asyncio
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Optional

if TYPE_CHECKING:
    from bot.state import AppState
    from bot.config import Config

_TREND_DOT = {"bullish": "🟢", "bearish": "🔴", "neutral": "⚪"}

_ACTION_META = {
    "open":         ("✅ ENTRY",       "profit"),
    "filtered":     ("🔕 FILTERED",    "dim"),
    "trend_block":  ("📈 TREND BLOCK", "loss"),
    "dedup":        ("🔁 DEDUP",       "dim"),
    "trend_update": ("📡 TREND",       "accent"),
    "unsupported":  ("❌ UNSUPPORTED", "loss"),
    "unknown":      ("❓ UNKNOWN",     "neutral"),
}

_EVENT_ICONS = {
    "open_success": "✅", "close_success": "✅", "position_filled": "✅",
    "rule_trigger": "🛡️", "open_attempt": "⏳", "close_attempt": "⏳",
    "signal_received": "📡", "signal_filtered": "🔕", "trend_mismatch": "📈",
    "open_error": "⚠️", "close_error": "⚠️", "unknown_signal": "❓",
    "pending_timeout_cancel": "⏱️", "monitor_snapshot": "📊",
    "diagnostic_snapshot": "📊", "conflict_block": "🔒", "service_start": "🚀",
}


def _pnl_class(v: float) -> str:
    return "profit" if v > 0 else "loss" if v < 0 else "neutral"

def _fmt_pct(v: float) -> str:
    sign = "+" if v >= 0 else ""
    cls = _pnl_class(v)
    return f'<span class="{cls}">{sign}{v:.2f}%</span>'

def _fmt_usd(v: float) -> str:
    sign = "+" if v > 0 else ""
    cls = _pnl_class(v)
    return f'<span class="{cls}">{sign}${v:,.2f}</span>'

def _age(ms: float) -> str:
    sec = (time.time() * 1000 - ms) / 1000
    if sec < 60:
        return f"{int(sec)}s ago"
    if sec < 3600:
        return f"{int(sec/60)}m ago"
    return f"{int(sec/3600)}h ago"

def _ts(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%H:%M:%S")


def _render_settings(cfg: "Config") -> str:
    def row(label: str, value: str, cls: str = "accent") -> str:
        return f'<tr><td class="dim">{label}</td><td class="{cls} bold">{value}</td></tr>'

    def yn(val: bool) -> tuple[str, str]:
        return ("YES", "profit") if val else ("NO", "loss")

    dry_v, dry_c   = yn(cfg.dry_run)
    inv_v, inv_c   = ("⚡ ON", "loss") if cfg.inverse_mode else ("OFF", "dim")
    tp_v,  tp_c    = yn(cfg.initial_tp_enabled)
    wh_v,  wh_c    = yn(cfg.webhook_enabled)

    resolutions = ", ".join(cfg.allowed_resolutions) if cfg.allowed_resolutions else "all"
    pairs       = ", ".join(cfg.allowed_pairs[:6])    if cfg.allowed_pairs       else "all"
    if cfg.allowed_pairs and len(cfg.allowed_pairs) > 6:
        pairs += f" +{len(cfg.allowed_pairs)-6}"
    excluded    = ", ".join(cfg.excluded_pairs[:6])   if cfg.excluded_pairs      else "none"
    if cfg.excluded_pairs and len(cfg.excluded_pairs) > 6:
        excluded += f" +{len(cfg.excluded_pairs)-6}"
    flip_min    = int(cfg.flip_cooldown_ms / 60000)
    dedup_sec   = int(cfg.signal_dedup_ttl_ms / 1000)
    dedup_str   = f"{dedup_sec}s" if dedup_sec < 120 else f"{dedup_sec//60}m"

    return f"""
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 24px;padding:6px 12px 10px">
      <table class="kv-table">
        <tr><td colspan="2" style="color:var(--green2);font-size:10px;letter-spacing:1px;padding-bottom:4px">EXECUTION</td></tr>
        {row("Dry Run",     dry_v,                  dry_c)}
        {row("Inverse",     inv_v,                  inv_c)}
        {row("Entry Mode",  cfg.entry_mode.upper())}
        {row("Leverage",    f"{cfg.max_leverage}x")}
        {row("Min Order",   f"${cfg.min_order_usd}")}
        {row("Default Amt", f"${cfg.default_amount_usd}")}
        {row("Allocation",  f"{cfg.allocation_pct}%")}
        {row("Initial SL",  f"{cfg.default_initial_sl_pnl}% ROE (default)", "loss")}

        {row("Take Profit", tp_v, tp_c)}
        {row("Webhook",       wh_v,                   wh_c)}
        {row("Direction",   cfg.signal_direction.upper())}
        {row("Timeframes",  resolutions)}
        {row("Pairs",       pairs)}
        {row("Excluded",    excluded, "loss" if cfg.excluded_pairs else "dim")}
      </table>
      <table class="kv-table">
        <tr><td colspan="2" style="color:var(--green2);font-size:10px;letter-spacing:1px;padding-bottom:4px">FILTERS</td></tr>
        {row("Dedup TTL",       dedup_str)}
        {row("Flip Cooldown",   f"{flip_min}m")}
        {row("Lev Mode",        cfg.leverage_mode.upper())}
        {row("Rules",           f"{len(cfg.rules)} trailing SL rules")}
      </table>
    </div>
    <div style="padding:0 12px 10px">
      <div style="color:var(--green2);font-size:10px;letter-spacing:1px;padding-bottom:6px">TRAILING SL LADDER</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px">
        {''.join(
            f'<span style="background:#0a1a0a;border:1px solid var(--border);border-radius:4px;padding:2px 8px;font-size:11px">'
            f'<span class="dim">PnL≥</span><span class="profit"> +{int(r["doWhen"]["pnl"])}%</span>'
            f'<span class="dim"> → </span><span class="accent">+{r["action"]["value"]}%</span>'
            f'</span>'
            for r in cfg.rules
            if r.get("doWhen") and r.get("action")
        )}
      </div>
    </div>"""


def _render_coin_stats(state: "AppState") -> str:
    coin_stats = getattr(state, "coin_stats_alltime", None)
    if callable(coin_stats):
        coin_stats = coin_stats()
    if not coin_stats:
        return '<tr><td colspan="6" class="empty">No data yet…</td></tr>'

    rows = ""
    for s in coin_stats:
        coin   = str(s.get("coin", "?"))
        wins   = int(s.get("wins") or 0)
        losses = int(s.get("losses") or 0)
        total  = int(s.get("trades") or 0)
        pnl    = float(s.get("total_pnl") or 0)
        wr     = wins / total * 100 if total else 0
        pnl_cls = "profit" if pnl >= 0 else "loss"
        wr_cls  = "profit" if wr >= 50 else "loss"
        bar_w   = int(wr)
        rows += f"""
        <tr>
          <td class="coin">{coin}-PERP</td>
          <td class="accent">{total}</td>
          <td class="{wr_cls}">{wr:.0f}%
            <div style="background:#0a1a0a;border-radius:2px;height:4px;margin-top:2px;width:80px">
              <div style="background:{'var(--green)' if wr>=50 else 'var(--red)'};height:4px;border-radius:2px;width:{bar_w}%"></div>
            </div>
          </td>
          <td class="profit">{wins}</td>
          <td class="loss">{losses}</td>
          <td class="{pnl_cls}">{pnl:+.4f} USDC</td>
        </tr>"""
    return rows


def _render_liq_heatmap_panel() -> str:
    symbols = [
        ("BTCUSDT", "BTC"),
        ("ETHUSDT", "ETH"),
        ("SOLUSDT", "SOL"),
        ("HYPEUSDT", "HYPE"),
        ("BNBUSDT", "BNB"),
        ("XRPUSDT", "XRP"),
        ("DOGEUSDT", "DOGE"),
        ("ADAUSDT", "ADA"),
        ("SUIUSDT", "SUI"),
        ("LINKUSDT", "LINK"),
    ]
    exchanges = [
      ("combined", "Binance + Bybit"),
        ("binance", "Binance"),
        ("bybit", "Bybit"),
    ]
    tfs = ["1h", "4h", "12h", "24h", "7d"]

    symbol_buttons = "".join(
        f'<button class="hm-btn" data-symbol="{sym}">{label}</button>'
        for sym, label in symbols
    )
    exchange_buttons = "".join(
        f'<button class="hm-btn hm-ex" data-exchange="{ex}">{label}</button>'
        for ex, label in exchanges
    )
    tf_buttons = "".join(
        f'<button class="hm-btn hm-tf" data-tf="{tf}">{tf}</button>'
        for tf in tfs
    )

    return f"""
    <div class="panel" style="margin-bottom:12px">
      <div class="panel-title">📡 EXCHANGE MAGNET MONITOR (LIVE INTEL)</div>
      <div style="padding:10px 12px 4px">
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">{symbol_buttons}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">{exchange_buttons}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">{tf_buttons}</div>

        <div class="dim" style="font-size:11px;margin-bottom:12px; display:flex; justify-content:space-between;">
          <span>Symbol: <span id="hm-symbol" class="accent">BTCUSDT</span> | Source: <span id="hm-exchange" class="accent">Binance + Bybit</span></span>
          <span style="color:var(--green)">● COMBINED DIRECT EXCHANGE API</span>
        </div>

        <div style="display:grid;grid-template-columns:repeat(6, 1fr);gap:10px;margin-bottom:12px">
            <div class="hm-stat" style="text-align:center; padding: 10px;">
                <div class="dim" style="font-size:9px; letter-spacing:1px;">MARKET PRICE</div>
                <div id="liq-price" style="font-size:18px; font-weight:bold; color:var(--text); margin-top:4px;">-</div>
            </div>
            <div class="hm-stat" style="text-align:center; padding: 10px;">
                <div class="dim" style="font-size:9px; letter-spacing:1px;">24H CHANGE</div>
                <div id="liq-change" style="font-size:18px; font-weight:bold; color:var(--text); margin-top:4px;">-</div>
            </div>
            <div class="hm-stat" style="text-align:center; padding: 10px;">
                <div class="dim" style="font-size:9px; letter-spacing:1px;">FUNDING RATE</div>
                <div id="liq-funding" style="font-size:18px; font-weight:bold; color:var(--cyan); margin-top:4px;">-</div>
            </div>
            <div class="hm-stat" style="text-align:center; padding: 10px;">
                <div class="dim" style="font-size:9px; letter-spacing:1px;">OPEN INTEREST</div>
                <div id="liq-oi" style="font-size:18px; font-weight:bold; color:var(--cyan); margin-top:4px;">-</div>
            </div>
            <div class="hm-stat" style="text-align:center; padding: 10px;">
                <div class="dim" style="font-size:9px; letter-spacing:1px;">L/S RATIO</div>
                <div id="liq-ls" style="font-size:18px; font-weight:bold; color:var(--text); margin-top:4px;">-</div>
            </div>
            <div class="hm-stat" style="text-align:center; padding: 10px;">
                <div class="dim" style="font-size:9px; letter-spacing:1px;">AVG BIAS</div>
                <div id="liq-bias" style="font-size:18px; font-weight:bold; color:var(--yellow); margin-top:4px;">-</div>
            </div>
        </div>

            <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(150px, 1fr));gap:10px;margin-bottom:12px">
              <div class="hm-stat" style="text-align:center; padding: 10px;">
                <div class="dim" style="font-size:9px; letter-spacing:1px;">NEXT LIQ DOWN</div>
                <div id="liq-next-down" class="loss" style="font-size:16px; font-weight:bold; margin-top:4px;">-</div>
              </div>
              <div class="hm-stat" style="text-align:center; padding: 10px;">
                <div class="dim" style="font-size:9px; letter-spacing:1px;">NEXT LIQ UP</div>
                <div id="liq-next-up" class="profit" style="font-size:16px; font-weight:bold; margin-top:4px;">-</div>
              </div>
              <div class="hm-stat" style="text-align:center; padding: 10px;">
                <div class="dim" style="font-size:9px; letter-spacing:1px;">MAGNET TARGET</div>
                <div id="liq-route-target" style="font-size:16px; font-weight:bold; margin-top:4px;">-</div>
              </div>
              <div class="hm-stat" style="text-align:center; padding: 10px;">
                <div class="dim" style="font-size:9px; letter-spacing:1px;">REVERSAL WATCH</div>
                <div id="liq-reversal" style="font-size:16px; font-weight:bold; margin-top:4px;">-</div>
              </div>
            </div>

        <div class="hm-stat" style="margin-bottom:12px; background: rgba(255,209,102,0.04); border: 1px solid var(--border); border-radius: 8px; padding: 12px;">
          <div class="dim" style="font-size:11px;margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span>MM REVERSAL MAP</span>
            <span class="dim">Sweep -> Reclaim/Rejection -> Invalidation</span>
          </div>
          <div id="liq-reversal-plan" class="grid-2" style="gap:10px;">
            <div class="empty">Waiting for reversal zones...</div>
          </div>
        </div>

        <div class="hm-stat" style="margin-bottom:12px; background: rgba(71,201,255,0.035); border: 1px solid var(--border); border-radius: 8px; padding: 12px;">
          <div class="dim" style="font-size:11px;margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span>REVERSAL FIB LEVELS</span>
            <span class="dim">0.618 · 0.786 · 0.882 · 0.941</span>
          </div>
          <div id="liq-fib-levels" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;">
            <div class="empty">Waiting for Fib levels...</div>
          </div>
        </div>

        <div class="hm-stat" style="margin-bottom:12px; background: rgba(255,255,255,0.025); border: 1px solid var(--border); border-radius: 8px; padding: 12px;">
          <div class="dim" style="font-size:11px;margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span>PRO TRADE DECISION MATRIX</span>
            <span class="dim">Quick bias · Entry · Trigger · SL · TP · RR · Fib confluence</span>
          </div>
          <div id="liq-decision-matrix" class="grid-2" style="gap:10px;margin-bottom:0;">
            <div class="empty">Waiting for decision model...</div>
          </div>
        </div>

        <div class="hm-stat" style="margin-bottom:12px; background: rgba(0,255,65,0.03); border: 1px solid var(--border); border-radius: 8px; padding: 12px;">
          <div class="dim" style="font-size:11px;margin-bottom:10px; display:flex; justify-content:space-between; align-items:center;">
            <span>LIQUIDATION CLUSTER PROBABILITIES (ESTIMATED)</span>
            <button id="liq-calc" type="button" class="hm-btn" style="background:var(--green); color:#000; font-weight:bold;">RESCAN EXCHANGE DATA</button>
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:13px; text-align:left;">
            <thead>
              <tr style="border-bottom: 1px solid var(--border);">
                <th style="padding:8px; color:var(--dim); font-weight:normal;">TF</th>
                <th style="padding:8px; color:var(--dim); font-weight:normal;">Magnet Prob (%)</th>
                <th style="padding:8px; color:var(--dim); font-weight:normal; text-align:center;">Trend</th>
                <th style="padding:8px; color:var(--dim); font-weight:normal;">Force</th>
                <th style="padding:8px; color:var(--dim); font-weight:normal; text-align:right;">Target</th>
              </tr>
            </thead>
            <tbody id="liq-tf-rows">
              <tr><td colspan="5" class="empty" style="padding:30px; text-align:center;">Klicke auf Rescan um Exchange Daten zu laden</td></tr>
            </tbody>
          </table>
        </div>

        <div class="liq-visual-grid">
            <div class="hm-stat liq-heatmap-panel">
            <div class="dim" style="font-size:10px; padding:4px 4px 8px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <span>LIQUIDATION HEATMAP (VERTICAL PRICE LADDER)</span>
              <span style="display:flex;align-items:center;gap:8px;">
                <span>FULL WIDTH · RANGE AUTO · MIN ±8%</span>
                <button id="liq-fullscreen" type="button" class="hm-btn" style="font-size:10px;padding:4px 8px;">FULLSCREEN</button>
              </span>
            </div>
            <div id="liq-heatmap-canvas" class="liq-heatmap-canvas">
              <div class="empty" style="padding-top:28vh">Calculating zones...</div>
                </div>
            </div>
            <div class="hm-stat">
            <div class="dim" style="font-size:10px; padding:4px 4px 8px; display:flex; justify-content:space-between; gap:8px;">
              <span>LIQ CLUSTERS: BIG / MID / SMALL · WIDE RANGE</span>
              <span id="liq-summary" style="color:var(--cyan);">LIQS: - · VALUE: -</span>
            </div>
            <div id="liq-recent-list" style="max-height:260px; overflow-y:auto; font-size:12px;">
                    <div class="empty">Scanning exchange...</div>
                </div>
            </div>
        </div>

          <div class="hm-stat" style="margin-bottom:12px; background:rgba(0,212,255,0.035); border-color:rgba(0,212,255,0.18);">
            <div class="dim" style="font-size:10px; padding:4px 4px 8px; display:flex; justify-content:space-between; gap:8px;">
              <span>WICHTIGE HINWEISE ZUR NUTZUNG</span>
              <span>PERP LIQUIDATIONS · MAGNET / RISK / REVERSAL</span>
            </div>
            <div class="grid-3" style="gap:8px; font-size:12px; line-height:1.35;">
              <div style="background:rgba(0,0,0,0.22); border:1px solid var(--border); border-radius:6px; padding:10px;">
                <div class="accent" style="font-size:11px; font-weight:bold; margin-bottom:5px;">1. LIQUIDITAET ALS MAGNET</div>
                <div>Grosse Cluster markieren Pain-Zonen, die der Preis haeufig anlaufen kann. Nutze Magnet Target, Next Up/Down und TF-Probabilities als Zielbereiche.</div>
              </div>
              <div style="background:rgba(0,0,0,0.22); border:1px solid var(--border); border-radius:6px; padding:10px;">
                <div class="neutral" style="font-size:11px; font-weight:bold; margin-bottom:5px;">2. STOP-HUNTING / SL</div>
                <div>Stops nicht direkt in offensichtliche Liq-Cluster legen. Besser mit Sweep, Reclaim/Rejection und Invalidation arbeiten, wie in Long/Short Decision angezeigt.</div>
              </div>
              <div style="background:rgba(0,0,0,0.22); border:1px solid var(--border); border-radius:6px; padding:10px;">
                <div class="profit" style="font-size:11px; font-weight:bold; margin-bottom:5px;">3. REVERSAL NACH SWEEP</div>
                <div>Nach grossen Liquidationen erst auf Reclaim oder Rejection warten. Reversal Map zeigt Entry, Trigger, SL, TP, RR und Fib-Confluence.</div>
              </div>
            </div>
          </div>

          <div class="grid-2" style="margin-bottom:12px; gap:10px;">
            <div class="hm-stat">
              <div class="dim" style="font-size:10px; padding:4px 4px 8px;">LONG VIEW: TAKE PROFIT / RISK</div>
              <div id="liq-long-plan" style="font-size:12px; min-height:92px;">
                <div class="empty">Waiting for clusters...</div>
              </div>
            </div>
            <div class="hm-stat">
              <div class="dim" style="font-size:10px; padding:4px 4px 8px;">SHORT VIEW: TAKE PROFIT / RISK</div>
              <div id="liq-short-plan" style="font-size:12px; min-height:92px;">
                <div class="empty">Waiting for clusters...</div>
              </div>
            </div>
          </div>
      </div>
    </div>
    <script>
    (function(){{
      var currentSymbol = "BTCUSDT";
      var currentExchange = "combined";
      var currentTf = "1h";
      var allTfs = ["1h", "4h", "12h", "24h", "7d"];
      var fibTfs = ["45m", "1h", "4h", "12h", "24h", "7d"];

      var symbolEl = document.getElementById("hm-symbol");
      var exchangeEl = document.getElementById("hm-exchange");
      var priceEl = document.getElementById("liq-price");
      var changeEl = document.getElementById("liq-change");
      var fundingEl = document.getElementById("liq-funding");
      var oiEl = document.getElementById("liq-oi");
      var lsEl = document.getElementById("liq-ls");
      var biasEl = document.getElementById("liq-bias");
      var nextDownEl = document.getElementById("liq-next-down");
      var nextUpEl = document.getElementById("liq-next-up");
      var routeTargetEl = document.getElementById("liq-route-target");
      var reversalEl = document.getElementById("liq-reversal");
      var reversalPlanEl = document.getElementById("liq-reversal-plan");
      var fibLevelsEl = document.getElementById("liq-fib-levels");
      var decisionMatrixEl = document.getElementById("liq-decision-matrix");
      var tfRowsEl = document.getElementById("liq-tf-rows");
      var calcBtn = document.getElementById("liq-calc");
      var fullscreenBtn = document.getElementById("liq-fullscreen");
      var liqSummaryEl = document.getElementById("liq-summary");
      var recentListEl = document.getElementById("liq-recent-list");
      var heatmapEl = document.getElementById("liq-heatmap-canvas");
      var longPlanEl = document.getElementById("liq-long-plan");
      var shortPlanEl = document.getElementById("liq-short-plan");
      var storageKey = "exchangeMagnetMonitor:v1";

      function clamp(v, lo, hi) {{
        return Math.max(lo, Math.min(hi, v));
      }}

      function fmtPrice(v) {{
        v = Number(v || 0);
        if (!v) return "-";
        return v >= 100 ? v.toFixed(2) : v.toFixed(4);
      }}

      function fmtDist(price, target) {{
        if (!price || !target) return "-";
        var pct = ((target - price) / price) * 100;
        return (pct >= 0 ? "+" : "") + pct.toFixed(2) + "%";
      }}

      function fmtUsd(v) {{
        v = Number(v || 0);
        if (!v) return "$0";
        if (Math.abs(v) >= 1000000) return "$" + (v / 1000000).toFixed(2) + "M";
        if (Math.abs(v) >= 1000) return "$" + (v / 1000).toFixed(1) + "k";
        return "$" + v.toFixed(0);
      }}

      function liqNotional(l) {{
        var quote = Number(l.cumQuote || l.quoteQty || l.value || 0);
        if (quote > 0) return quote;
        var qty = Number(l.origQty || l.executedQty || l.qty || 0);
        var price = Number(l.avgPrice || l.price || 0);
        return qty * price;
      }}

      function clusterSizeLabel(vol, maxVol) {{
        var ratio = maxVol ? vol / maxVol : 0;
        if (ratio >= 0.78) return "WHALE";
        if (ratio >= 0.5) return "BIG";
        if (ratio >= 0.26) return "MID";
        return "SMALL";
      }}

      function avgMovePct(closes, lookback) {{
        var recent = (closes || []).slice(-(lookback || 96));
        var moves = [];
        for (var i = 1; i < recent.length; i++) {{
          if (recent[i - 1] > 0) moves.push(Math.abs(recent[i] - recent[i - 1]) / recent[i - 1]);
        }}
        return moves.length ? moves.reduce(function(a, b) {{ return a + b; }}, 0) / moves.length : 0.006;
      }}

      function clusterBucketPct(closes, liqs) {{
        var vol = avgMovePct(closes, currentTf === "7d" ? 28 : 96);
        var base = currentTf === "7d" ? 0.009 : currentTf === "24h" ? 0.006 : currentTf === "12h" ? 0.0045 : 0.0032;
        var liqCount = (liqs || []).length;
        if (liqCount > 80) base *= 1.35;
        if (liqCount > 140) base *= 1.6;
        return clamp(Math.max(base, vol * 0.72), 0.0025, currentTf === "7d" ? 0.018 : 0.012);
      }}

      function zoneItems(price, zones, zoneStats) {{
        var keys = Object.keys(zones || {{}}).map(Number);
        var maxVol = 0;
        keys.forEach(function(zonePrice) {{ maxVol = Math.max(maxVol, zones[zonePrice] || 0); }});
        return keys.map(function(zonePrice) {{
          var vol = zones[zonePrice] || 0;
          var stats = (zoneStats || {{}})[zonePrice] || {{}};
          return {{
            price: zonePrice,
            vol: vol,
            usd: Number(stats.usd || vol || 0),
            count: Number(stats.count || 0),
            whaleCount: Number(stats.whaleCount || 0),
            maxPrintUsd: Number(stats.maxPrintUsd || 0),
            side: zonePrice > price ? "UP" : "DOWN",
            distPct: ((zonePrice - price) / price) * 100,
            size: stats.whaleCount ? "WHALE" : clusterSizeLabel(vol, maxVol),
            rankScore: vol * (1 + Math.min(0.85, Math.abs((zonePrice - price) / price) * 7)) * (stats.whaleCount ? 1.28 : 1)
          }};
        }});
      }}

      function strongestBySide(price, zones, side, limit, zoneStats) {{
        return zoneItems(price, zones, zoneStats).filter(function(z) {{ return z.side === side; }}).sort(function(a, b) {{
          return b.rankScore - a.rankScore;
        }}).slice(0, limit || 3);
      }}

      function reversalSetup(price, zones, zoneStats, result) {{
        var items = zoneItems(price, zones, zoneStats);
        var maxVol = items.reduce(function(max, z) {{ return Math.max(max, z.vol || 0); }}, 0) || 1;
        var longZone = strongestBySide(price, zones, "DOWN", 1, zoneStats)[0] || null;
        var shortZone = strongestBySide(price, zones, "UP", 1, zoneStats)[0] || null;
        function score(z, direction) {{
          if (!z) return 0;
          var dist = Math.abs(z.distPct || 0);
          var liquidityScore = clamp((z.vol / maxVol) * 46, 0, 46);
          var distanceScore = dist < 0.25 ? 8 : dist <= 2.5 ? 30 : dist <= 6 ? 22 : dist <= 12 ? 12 : 5;
          var magnetScore = result && ((direction === "LONG" && result.magnet === "DOWN") || (direction === "SHORT" && result.magnet === "UP")) ? 14 : 4;
          var bias = result ? Number(result.trendBias || 0) : 0;
          var biasScore = direction === "LONG" ? clamp((0.8 - bias) * 8, 0, 10) : clamp((bias + 0.8) * 8, 0, 10);
          return Math.round(clamp(liquidityScore + distanceScore + magnetScore + biasScore, 1, 100));
        }}
        return {{
          longZone: longZone,
          shortZone: shortZone,
          longScore: score(longZone, "LONG"),
          shortScore: score(shortZone, "SHORT")
        }};
      }}

      function ema(values, period) {{
        if (!values || values.length === 0) return 0;
        var k = 2 / (period + 1);
        var e = values[0];
        for (var i = 1; i < values.length; i++) e = values[i] * k + e * (1 - k);
        return e;
      }}

      function exchangeLabel(exchange) {{
        if (exchange === "combined") return "Binance + Bybit";
        if (exchange === "binance") return "Binance";
        if (exchange === "bybit") return "Bybit";
        return exchange;
      }}

      function liqSource(l) {{
        return String(l.source || l.exchange || "").toUpperCase();
      }}

      function tfMap(exchange, tf) {{
        if (exchange === "bybit") {{
          if (tf === "45m") return "15";
          if (tf === "1h") return "60";
          if (tf === "4h") return "240";
          if (tf === "12h") return "720";
          if (tf === "7d") return "D";
          return "D";
        }}
        // Binance + Hyperliquid fallback
        if (tf === "45m") return "15m";
        if (tf === "1h") return "1h";
        if (tf === "4h") return "4h";
        if (tf === "12h") return "12h";
        if (tf === "7d") return "1d";
        return "1d";
      }}

      async function fetchMarketData(symbol, exchange, tf) {{
        try {{
          var url = "/api/market_data?symbol=" + symbol + "&exchange=" + exchange + "&tf=" + tf;
          var res = await fetch(url);
          var data = await res.json();
          return data || {{ price: 0, closes: [], oi: 0, liqs: [] }};
        }} catch(e) {{
          console.error("Fetch Proxy Error:", e);
          return {{ price: 0, closes: [], oi: 0, liqs: [] }};
        }}
      }}

      async function fetchFibFrames(mainMd) {{
        var frames = [];
        for (var i = 0; i < fibTfs.length; i++) {{
          var tf = fibTfs[i];
          var md = tf === "1h" ? mainMd : await fetchMarketData(currentSymbol, currentExchange, tf);
          var highs = (md.highs || []).slice(-96).map(Number).filter(function(v) {{ return v > 0; }});
          var lows = (md.lows || []).slice(-96).map(Number).filter(function(v) {{ return v > 0; }});
          if (!highs.length || !lows.length) continue;
          frames.push({{
            tf: tf,
            price: Number(md.price || mainMd.price || 0),
            high: highs.reduce(function(max, v) {{ return Math.max(max, v); }}, highs[0]),
            low: lows.reduce(function(min, v) {{ return Math.min(min, v); }}, lows[0])
          }});
        }}
        return frames;
      }}

      function estimateZones(price, closes, oi) {{
        var avgMove = avgMovePct(closes, currentTf === "7d" ? 28 : 48);
        var baseStep = clamp(avgMove * (currentTf === "7d" ? 4.8 : 2.9), currentTf === "7d" ? 0.018 : 0.009, currentTf === "7d" ? 0.075 : 0.038);
        var baseSize = Math.max(Number(oi || 0) * Number(price || 0) * 0.0006, 100000);
        var zones = {{}};
        [0.85, 1.45, 2.25, 3.4, 5.1, 7.4].forEach(function(mult, idx) {{
          var weight = baseSize * (1.25 - idx * 0.13);
          var down = price * (1 - baseStep * mult);
          var up = price * (1 + baseStep * mult);
          var step = price * clusterBucketPct(closes, []);
          zones[Math.round(down / step) * step] = weight;
          zones[Math.round(up / step) * step] = weight * 0.92;
        }});
        return zones;
      }}

      function detectClusters(liqs, price, closes, oi) {{
        if (!liqs || liqs.length === 0) {{
          var estimated = estimateZones(price, closes, oi);
          var keys = Object.keys(estimated).map(Number).sort(function(a,b) {{ return a - b; }});
          var down = keys.filter(function(p) {{ return p < price; }}).pop() || price * 0.985;
          var up = keys.filter(function(p) {{ return p > price; }})[0] || price * 1.015;
          return {{ down: down, up: up, rawZones: estimated, zoneStats: {{}}, estimated: true, bucketPct: clusterBucketPct(closes, []) }};
        }}

        var zones = {{}};
        var zoneStats = {{}};
        var notionals = (liqs || []).map(liqNotional).filter(function(v) {{ return v > 0; }}).sort(function(a, b) {{ return a - b; }});
        var medianPrint = notionals.length ? notionals[Math.floor(notionals.length * 0.5)] : 0;
        var whaleThreshold = Math.max(250000, medianPrint * 4.5);
        var step = price * clusterBucketPct(closes, liqs);

        liqs.forEach(function(l) {{
            var p = Number(l.avgPrice || l.price || 0);
            if (!(p > 0)) return;
            var round = Math.round(p / step) * step;
            var usd = liqNotional(l);
            zones[round] = (zones[round] || 0) + usd;
          zoneStats[round] = zoneStats[round] || {{ count: 0, usd: 0, whaleCount: 0, maxPrintUsd: 0, sources: {{}} }};
            zoneStats[round].count += 1;
            zoneStats[round].usd += usd;
          zoneStats[round].maxPrintUsd = Math.max(zoneStats[round].maxPrintUsd || 0, usd);
          if (usd >= whaleThreshold) zoneStats[round].whaleCount += 1;
          var src = liqSource(l) || "EX";
          zoneStats[round].sources[src] = (zoneStats[round].sources[src] || 0) + 1;
        }});

        var sorted = Object.keys(zones).sort(function(a,b) {{ return zones[b] - zones[a]; }});
        var down = 0, up = 0;
        for (var i = 0; i < sorted.length; i++) {{
            var zp = parseFloat(sorted[i]);
            if (zp < price && !down) down = zp;
            if (zp > price && !up) up = zp;
            if (down && up) break;
        }}
        return {{
            down: down || price * 0.985,
            up: up || price * 1.015,
            rawZones: zones,
            zoneStats: zoneStats,
            estimated: false,
            bucketPct: step / price
        }};
      }}

      function clusterQualityLabel(clusters, liqCount) {{
        var bucket = clusters && clusters.bucketPct ? " · bucket " + (clusters.bucketPct * 100).toFixed(2) + "%" : "";
        if (!clusters || clusters.estimated) return "MODELLED ZONES · no public LIQ prints" + bucket;
        return "EXCHANGE PRINTS · consolidated" + bucket + " · " + liqCount + " raw";
      }}

      function scoreClusters(price, closes, down, up) {{
        var e20 = ema(closes, 20);
        var e50 = ema(closes, 50);
        var slope = ((e20 - e50) / e50) * 100;
        var trendBias = clamp((price - e20) / e20 * 220 + slope * 45, -2.5, 2.5);

        var dDown = Math.abs(price - down) / price;
        var dUp = Math.abs(up - price) / price;
        var nearDown = 1 / Math.max(0.0005, dDown);
        var nearUp = 1 / Math.max(0.0005, dUp);

        var scoreDown = nearDown * (1 + clamp(-trendBias * 0.25, -0.4, 0.4));
        var scoreUp = nearUp * (1 + clamp(trendBias * 0.25, -0.4, 0.4));

        var total = scoreDown + scoreUp;
        var pDown = clamp((scoreDown / total) * 100, 1, 99);
        var pUp = clamp((scoreUp / total) * 100, 1, 99);
        var magnet = pDown >= pUp ? "DOWN" : "UP";
        var targetPrice = magnet === "DOWN" ? down : up;
        var reversalPrice = targetPrice;

        return {{
          pDown: pDown,
          pUp: pUp,
          trendBias: trendBias,
          magnet: magnet,
          downTarget: down,
          upTarget: up,
          targetPrice: targetPrice,
          targetDistPct: ((targetPrice - price) / price) * 100,
          reversalPrice: reversalPrice,
        }};
      }}

      function renderRouteSummary(price, result) {{
        if (!result) return;
        if (nextDownEl) nextDownEl.textContent = fmtPrice(result.downTarget) + " (" + fmtDist(price, result.downTarget) + ")";
        if (nextUpEl) nextUpEl.textContent = fmtPrice(result.upTarget) + " (" + fmtDist(price, result.upTarget) + ")";
        if (routeTargetEl) {{
          routeTargetEl.textContent = result.magnet + " -> " + fmtPrice(result.targetPrice) + " (" + fmtDist(price, result.targetPrice) + ")";
          routeTargetEl.className = result.magnet === "UP" ? "profit" : "loss";
        }}
        if (reversalEl) {{
          reversalEl.textContent = "watch " + fmtPrice(result.reversalPrice);
          reversalEl.className = result.magnet === "UP" ? "profit" : "loss";
        }}
      }}

      function renderReversalPlan(price, zones, zoneStats, result) {{
        if (!reversalPlanEl) return;
        var setup = reversalSetup(price, zones, zoneStats, result);
        var upperTargets = strongestBySide(price, zones, "UP", 3, zoneStats);
        var lowerTargets = strongestBySide(price, zones, "DOWN", 3, zoneStats);
        var primary = setup.longScore >= setup.shortScore ? {{ zone: setup.longZone, side: "LONG", score: setup.longScore, cls: "profit" }} : {{ zone: setup.shortZone, side: "SHORT", score: setup.shortScore, cls: "loss" }};
        if (reversalEl && primary.zone) {{
          reversalEl.textContent = primary.side + " " + fmtPrice(primary.zone.price) + " · " + primary.score + "/100";
          reversalEl.className = primary.cls;
        }}
        function rrFrom(entry, stop, target) {{
          if (!entry || !stop || !target) return "-";
          var risk = Math.abs(entry.price - stop);
          var reward = Math.abs(target.price - entry.price);
          return risk > 0 ? (reward / risk).toFixed(2) : "-";
        }}
        function reversalStop(z, side) {{
          if (!z) return null;
          var buffer = Math.max(price * 0.0015, Math.abs(z.price - price) * 0.22);
          return side === "LONG" ? z.price - buffer : z.price + buffer;
        }}
        function targetRow(label, entry, stop, target, cls) {{
          if (!target) return "<span class='dim'>" + label + "</span><span>n/a</span>";
          return "<span class='dim'>" + label + "</span><span class='" + cls + "'><b>" + fmtPrice(target.price) + "</b> (" + fmtDist(entry.price, target.price) + ") · RR " + rrFrom(entry, stop, target) + " · " + fmtUsd(target.usd) + "</span>";
        }}
        function card(title, z, scoreValue, cls, side, targets, trigger, invalidation) {{
          if (!z) return "<div class='hm-stat'><div class='dim'>" + title + "</div><div class='empty'>No zone detected</div></div>";
          var scoreCls = scoreValue >= 72 ? "var(--green)" : scoreValue >= 52 ? "var(--yellow)" : "var(--dim)";
          var stop = reversalStop(z, side);
          var targetCls = side === "LONG" ? "profit" : "loss";
          return "<div class='hm-stat' style='padding:10px;background:rgba(0,0,0,0.22)'>" +
            "<div style='display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px'>" +
              "<span class='" + cls + "' style='font-size:12px;font-weight:bold'>" + title + "</span>" +
              "<span style='font-size:18px;font-weight:bold;color:" + scoreCls + "'>" + scoreValue + "/100</span>" +
            "</div>" +
            "<div style='display:grid;grid-template-columns:82px 1fr;gap:6px;font-size:12px;line-height:1.35'>" +
              "<span class='dim'>Zone</span><span class='" + cls + "' style='font-weight:bold'>" + fmtPrice(z.price) + " (" + fmtDist(price, z.price) + ")</span>" +
              "<span class='dim'>Liquidity</span><span>" + fmtUsd(z.usd) + " · " + (z.count || "est") + " LIQs · " + z.size + "</span>" +
              "<span class='dim'>SL</span><span class='" + (side === "LONG" ? "loss" : "profit") + "'>" + fmtPrice(stop) + " (" + fmtDist(z.price, stop) + ")</span>" +
              targetRow("TP1", z, stop, targets[0], targetCls) +
              targetRow("TP2", z, stop, targets[1], targetCls) +
              targetRow("Runner", z, stop, targets[2], targetCls) +
              "<span class='dim'>Trigger</span><span>" + trigger + "</span>" +
              "<span class='dim'>Invalidation</span><span>" + invalidation + "</span>" +
            "</div>" +
          "</div>";
        }}
        reversalPlanEl.innerHTML =
          card("LONG REVERSAL", setup.longZone, setup.longScore, "profit", "LONG", upperTargets, "Sweep unter Zone, Close/Reclaim zurueck darueber", "Akzeptanz darunter oder zweiter Flush ohne Reclaim") +
          card("SHORT REVERSAL", setup.shortZone, setup.shortScore, "loss", "SHORT", lowerTargets, "Sweep ueber Zone, Close/Rejection zurueck darunter", "Akzeptanz darueber oder impulsiver Breakout-Hold");
      }}

      function renderFibLevels(price, zones, zoneStats, fibFrames, result) {{
        if (!fibLevelsEl) return;
        var fibs = [0.618, 0.786, 0.882, 0.941];
        var setup = reversalSetup(price, zones, zoneStats, result);
        var allZones = zoneItems(price, zones, zoneStats);
        var maxZoneVol = allZones.reduce(function(max, z) {{ return Math.max(max, z.vol || 0); }}, 0) || 1;

        function nearestClusterScore(target) {{
          if (!(target > 0) || !allZones.length) return 0;
          var best = 0;
          allZones.forEach(function(z) {{
            var dist = Math.abs((target - z.price) / target) * 100;
            if (dist > 6) return;
            var liqScore = clamp((z.vol / maxZoneVol) * 24, 0, 24);
            var proximityScore = dist <= 0.25 ? 20 : dist <= 1 ? 15 : dist <= 2.5 ? 10 : 5;
            best = Math.max(best, liqScore + proximityScore);
          }});
          return best;
        }}

        function fibTargetScore(target, side) {{
          if (!(target > 0) || !(price > 0)) return 0;
          var setupScore = side === "LONG" ? setup.longScore : setup.shortScore;
          var targetDir = target >= price ? "UP" : "DOWN";
          var magnetScore = result && result.magnet === targetDir ? 18 : 6;
          var dist = Math.abs((target - price) / price) * 100;
          var reachScore = dist <= 0.35 ? 4 : dist <= 2.5 ? 16 : dist <= 7 ? 12 : 5;
          return Math.round(clamp(setupScore * 0.48 + nearestClusterScore(target) + magnetScore + reachScore, 1, 100));
        }}

        function bestFibPick(low, high) {{
          if (!(low > 0) || !(high > low)) return null;
          var range = high - low;
          var best = null;
          fibs.forEach(function(ratio) {{
            [
              {{ side: "LONG", price: low + range * ratio }},
              {{ side: "SHORT", price: high - range * ratio }}
            ].forEach(function(candidate) {{
              var scoreValue = fibTargetScore(candidate.price, candidate.side);
              if (!best || scoreValue > best.score) {{
                best = {{ side: candidate.side, price: candidate.price, ratio: ratio, score: scoreValue }};
              }}
            }});
          }});
          return best;
        }}

        function pickBadge(pick) {{
          if (!pick) return "";
          var cls = pick.side === "LONG" ? "profit" : "loss";
          return "<span class='" + cls + "' style='border:1px solid currentColor;border-radius:4px;padding:2px 6px;font-size:10px;font-weight:bold;white-space:nowrap'>LIKELY " + pick.side + " " + pick.ratio.toFixed(3) + " · " + pick.score + "/100</span>";
        }}

        function isPick(pick, side, ratio) {{
          return !!pick && pick.side === side && Math.abs(pick.ratio - ratio) < 0.0001;
        }}
        function priceMarker(low, high) {{
          if (!(price > 0) || !(low > 0) || !(high > low)) return "";
          var pos = clamp(((price - low) / (high - low)) * 100, 0, 100);
          var state = price < low ? "UNDER RANGE" : price > high ? "OVER RANGE" : "IN RANGE";
          return "<div style='margin:8px 0 10px'>" +
            "<div style='display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;font-size:10px'>" +
              "<span class='dim'>Current price</span>" +
              "<span style='color:var(--yellow);font-weight:bold'>NOW " + fmtPrice(price) + " · " + state + "</span>" +
            "</div>" +
            "<div style='position:relative;height:18px;border-radius:5px;background:linear-gradient(90deg,rgba(255,51,51,0.22),rgba(255,209,102,0.16),rgba(0,255,65,0.2));border:1px solid var(--border);overflow:visible'>" +
              "<div style='position:absolute;left:" + pos + "%;top:-4px;bottom:-4px;border-left:2px solid var(--yellow);box-shadow:0 0 10px rgba(255,209,102,0.7)'></div>" +
              "<div style='position:absolute;left:" + pos + "%;top:50%;transform:translate(-50%,-50%);background:var(--yellow);color:#000;border-radius:3px;padding:1px 4px;font-size:9px;font-weight:bold;white-space:nowrap'>NOW</div>" +
            "</div>" +
            "<div style='display:flex;justify-content:space-between;font-size:10px;margin-top:5px'>" +
              "<span class='loss'>Low " + fmtPrice(low) + " · " + fmtDist(price, low) + "</span>" +
              "<span class='profit'>High " + fmtPrice(high) + " · " + fmtDist(price, high) + "</span>" +
            "</div>" +
          "</div>";
        }}
        function tfCard(frame) {{
          var low = Number(frame.low || 0);
          var high = Number(frame.high || 0);
          if (!(low > 0) || !(high > low)) return "";
          var range = high - low;
          var pick = bestFibPick(low, high);
          var rows = fibs.map(function(ratio) {{
            var bull = low + range * ratio;
            var bear = high - range * ratio;
            var longPick = isPick(pick, "LONG", ratio);
            var shortPick = isPick(pick, "SHORT", ratio);
            var longStyle = "font-weight:bold" + (longPick ? ";border:1px solid var(--green);border-radius:4px;padding:3px 5px;background:rgba(0,255,65,0.1)" : "");
            var shortStyle = "font-weight:bold;text-align:right" + (shortPick ? ";border:1px solid var(--red);border-radius:4px;padding:3px 5px;background:rgba(255,51,51,0.1)" : "");
            return "<div style='display:grid;grid-template-columns:48px 1fr 1fr;gap:8px;align-items:center;margin-bottom:7px'>" +
              "<span class='dim'>" + ratio.toFixed(3) + "</span>" +
              "<span class='profit' style='" + longStyle + "'>" + fmtPrice(bull) + "<br><span class='dim' style='font-size:9px'>" + fmtDist(price, bull) + "</span>" + (longPick ? "<br><span style='font-size:9px;color:var(--green);font-weight:bold'>BEST LONG " + pick.score + "/100</span>" : "") + "</span>" +
              "<span class='loss' style='" + shortStyle + "'>" + fmtPrice(bear) + "<br><span class='dim' style='font-size:9px'>" + fmtDist(price, bear) + "</span>" + (shortPick ? "<br><span style='font-size:9px;color:var(--red);font-weight:bold'>BEST SHORT " + pick.score + "/100</span>" : "") + "</span>" +
            "</div>";
          }}).join("");
          return "<div class='hm-stat' style='padding:10px;background:rgba(0,0,0,0.22)'>" +
            "<div style='display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px'>" +
              "<span class='accent' style='font-size:12px;font-weight:bold'>LIVE " + frame.tf + " FIB</span>" +
              "<span style='display:flex;align-items:center;gap:6px;justify-content:flex-end;flex-wrap:wrap'>" + pickBadge(pick) + "<span class='dim' style='font-size:10px;text-align:right'>" + fmtPrice(low) + " - " + fmtPrice(high) + "</span></span>" +
            "</div>" +
            "<div style='display:grid;grid-template-columns:48px 1fr 1fr;gap:8px;margin-bottom:6px;font-size:10px'>" +
              "<span class='dim'>Fib</span><span class='profit'>Long target</span><span class='loss' style='text-align:right'>Short target</span>" +
            "</div>" + priceMarker(low, high) + rows +
            "<div class='dim' style='font-size:10px;line-height:1.25;margin-top:8px'>Live range aus " + frame.tf + " Kerzen: Swing-Low bis Swing-High.</div>" +
          "</div>";
        }}
        if (fibFrames && fibFrames.length) {{
          var frameHtml = fibFrames.map(tfCard).join("");
          if (frameHtml) {{
            fibLevelsEl.innerHTML = frameHtml;
            return;
          }}
        }}
        var lowZone = strongestBySide(price, zones, "DOWN", 1, zoneStats)[0] || null;
        var highZone = strongestBySide(price, zones, "UP", 1, zoneStats)[0] || null;
        if (!lowZone || !highZone || highZone.price <= lowZone.price) {{
          fibLevelsEl.innerHTML = "<div class='empty'>Need upper and lower reversal zones for Fib levels</div>";
          return;
        }}
        var range = highZone.price - lowZone.price;
        var clusterPick = bestFibPick(lowZone.price, highZone.price);
        function row(ratio, value, cls, side) {{
          var marked = isPick(clusterPick, side, ratio);
          var style = "font-size:15px;font-weight:bold" + (marked ? ";border:1px solid currentColor;border-radius:4px;padding:3px 5px;background:rgba(255,209,102,0.08)" : "");
          return "<div style='display:grid;grid-template-columns:54px 1fr 74px;gap:8px;align-items:center;margin-bottom:7px'>" +
            "<span class='dim'>" + ratio.toFixed(3) + "</span>" +
            "<span class='" + cls + "' style='" + style + "'>" + fmtPrice(value) + (marked ? "<br><span style='font-size:9px;color:var(--yellow);font-weight:bold'>BEST " + side + " " + clusterPick.score + "/100</span>" : "") + "</span>" +
            "<span class='dim' style='text-align:right'>" + fmtDist(price, value) + "</span>" +
          "</div>";
        }}
        function card(title, cls, side, fromZone, toZone, valueFn, note) {{
          return "<div class='hm-stat' style='padding:10px;background:rgba(0,0,0,0.22)'>" +
            "<div style='display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px'>" +
              "<span class='" + cls + "' style='font-size:12px;font-weight:bold'>" + title + "</span>" +
              "<span style='display:flex;align-items:center;gap:6px;justify-content:flex-end;flex-wrap:wrap'>" + (clusterPick && clusterPick.side === side ? pickBadge(clusterPick) : "") + "<span class='dim' style='font-size:10px;text-align:right'>" + fmtPrice(fromZone.price) + " -> " + fmtPrice(toZone.price) + "</span></span>" +
            "</div>" +
            priceMarker(Math.min(fromZone.price, toZone.price), Math.max(fromZone.price, toZone.price)) +
            fibs.map(function(ratio) {{ return row(ratio, valueFn(ratio), cls, side); }}).join("") +
            "<div class='dim' style='font-size:10px;line-height:1.25;margin-top:8px'>" + note + "</div>" +
          "</div>";
        }}
        fibLevelsEl.innerHTML =
          card("LONG REVERSAL FIB", "profit", "LONG", lowZone, highZone, function(ratio) {{ return lowZone.price + range * ratio; }}, "Nach Reclaim unten: diese Preise sind moegliche Reversal-Ziele/Scale-out-Level.") +
          card("SHORT REVERSAL FIB", "loss", "SHORT", highZone, lowZone, function(ratio) {{ return highZone.price - range * ratio; }}, "Nach Rejection oben: diese Preise sind moegliche Downside-Ziele/Scale-out-Level.");
      }}

      function fibConfluenceFor(target, side, fibFrames) {{
        var fibs = [0.618, 0.786, 0.882, 0.941];
        var best = null;
        if (!(target > 0)) return null;
        (fibFrames || []).forEach(function(frame) {{
          var low = Number(frame.low || 0);
          var high = Number(frame.high || 0);
          if (!(low > 0) || !(high > low)) return;
          var range = high - low;
          fibs.forEach(function(ratio) {{
            var level = side === "LONG" ? low + range * ratio : high - range * ratio;
            var dist = Math.abs((target - level) / target) * 100;
            if (dist > 1.35) return;
            if (!best || dist < best.dist) best = {{ tf: frame.tf, ratio: ratio, level: level, dist: dist }};
          }});
        }});
        return best;
      }}

      function renderDecisionMatrix(price, zones, zoneStats, result, fibFrames) {{
        if (!decisionMatrixEl) return;
        var setup = reversalSetup(price, zones, zoneStats, result);
        var upperTargets = strongestBySide(price, zones, "UP", 4, zoneStats);
        var lowerTargets = strongestBySide(price, zones, "DOWN", 4, zoneStats);
        var allZones = zoneItems(price, zones, zoneStats);
        var maxVol = allZones.reduce(function(max, z) {{ return Math.max(max, z.vol || 0); }}, 0) || 1;

        function stopFromZone(z, side) {{
          if (!z) return null;
          var buffer = Math.max(price * 0.0015, Math.abs(z.price - price) * 0.22);
          return side === "LONG" ? z.price - buffer : z.price + buffer;
        }}
        function rr(entry, stop, target) {{
          if (!entry || !stop || !target) return 0;
          var risk = Math.abs(entry.price - stop);
          var reward = Math.abs(target.price - entry.price);
          return risk > 0 ? reward / risk : 0;
        }}
        function planScore(side, entry, stop, tp1, tp2, baseScore, confluence) {{
          if (!entry || !tp1) return 0;
          var liqScore = clamp((entry.vol / maxVol) * 24, 0, 24);
          var targetScore = clamp(((tp1.vol || 0) + ((tp2 || {{}}).vol || 0) * 0.5) / maxVol * 16, 0, 16);
          var rrScore = clamp(rr(entry, stop, tp1) * 13, 0, 18);
          var magnetScore = result && ((side === "LONG" && result.magnet === "DOWN") || (side === "SHORT" && result.magnet === "UP")) ? 14 : 4;
          var fibScore = confluence ? clamp(18 - confluence.dist * 7, 6, 18) : 0;
          return Math.round(clamp(baseScore * 0.32 + liqScore + targetScore + rrScore + magnetScore + fibScore, 1, 100));
        }}
        function actionState(scoreValue, side, result) {{
          var magnetOk = result && ((side === "LONG" && result.magnet === "DOWN") || (side === "SHORT" && result.magnet === "UP"));
          if (scoreValue >= 78 && magnetOk) return {{ label: "A+ WAIT FOR SWEEP", cls: side === "LONG" ? "profit" : "loss" }};
          if (scoreValue >= 62) return {{ label: "VALID ONLY ON CONFIRMATION", cls: "neutral" }};
          return {{ label: "NO TRADE / WAIT", cls: "dim" }};
        }}
        function decisionData(side, entry, targets, scoreBase) {{
          if (!entry) return null;
          var stop = stopFromZone(entry, side);
          var tp1 = targets[0] || null;
          var tp2 = targets[1] || null;
          var confluence = fibConfluenceFor(entry.price, side, fibFrames);
          var scoreValue = planScore(side, entry, stop, tp1, tp2, scoreBase, confluence);
          return {{
            side: side,
            entry: entry,
            stop: stop,
            tp1: tp1,
            tp2: tp2,
            score: scoreValue,
            state: actionState(scoreValue, side, result),
            confluence: confluence
          }};
        }}
        function quickOverview(longData, shortData) {{
          if (!longData && !shortData) return "";
          var best = null;
          if (longData && shortData) best = longData.score >= shortData.score ? longData : shortData;
          else best = longData || shortData;
          var actionable = best && best.score >= 62;
          var bestCls = actionable ? (best.side === "LONG" ? "profit" : "loss") : "dim";
          var bestLabel = actionable ? best.side + " SETUP SUCHEN" : "WARTEN / KEIN KLARER EDGE";
          function sideLine(data, cls, trigger) {{
            if (!data) return "<div class='empty'>No " + cls + " setup</div>";
            var tpText = data.tp1 ? fmtPrice(data.tp1.price) + " (" + fmtDist(data.entry.price, data.tp1.price) + ")" : "n/a";
            var fibText = data.confluence ? data.confluence.tf + " Fib " + data.confluence.ratio.toFixed(3) : "Fib offen";
            return "<div style='display:grid;grid-template-columns:72px 1fr;gap:5px;line-height:1.3'>" +
              "<span class='dim'>Score</span><span class='" + cls + "' style='font-weight:bold'>" + data.score + "/100 · " + data.state.label + "</span>" +
              "<span class='dim'>Entry</span><span>" + fmtPrice(data.entry.price) + " (" + fmtDist(price, data.entry.price) + ")</span>" +
              "<span class='dim'>Trigger</span><span>" + trigger + "</span>" +
              "<span class='dim'>SL</span><span>" + fmtPrice(data.stop) + "</span>" +
              "<span class='dim'>TP1</span><span>" + tpText + " · " + fibText + "</span>" +
            "</div>";
          }}
          var magnetText = result ? result.magnet + " -> " + fmtPrice(result.targetPrice) + " (" + fmtDist(price, result.targetPrice) + ")" : "TF scan ausstehend";
          return "<div class='hm-stat' style='grid-column:1/-1;padding:12px;background:rgba(0,212,255,0.045);border-color:rgba(0,212,255,0.22)'>" +
            "<div style='display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap'>" +
              "<span class='" + bestCls + "' style='font-size:15px;font-weight:bold'>QUICK DECISION: " + bestLabel + "</span>" +
              "<span class='dim' style='font-size:11px'>Magnet: " + magnetText + "</span>" +
            "</div>" +
            "<div style='display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;font-size:12px'>" +
              "<div style='background:rgba(0,0,0,0.22);border:1px solid var(--border);border-radius:6px;padding:10px'>" +
                "<div class='profit' style='font-size:11px;font-weight:bold;margin-bottom:7px'>WANN LONG?</div>" +
                sideLine(longData, "profit", "Sweep unten, Close/Reclaim darueber, Pullback haelt") +
              "</div>" +
              "<div style='background:rgba(0,0,0,0.22);border:1px solid var(--border);border-radius:6px;padding:10px'>" +
                "<div class='loss' style='font-size:11px;font-weight:bold;margin-bottom:7px'>WANN SHORT?</div>" +
                sideLine(shortData, "loss", "Sweep oben, Close/Rejection darunter, Pullback wird abgelehnt") +
              "</div>" +
              "<div style='background:rgba(0,0,0,0.22);border:1px solid var(--border);border-radius:6px;padding:10px'>" +
                "<div class='neutral' style='font-size:11px;font-weight:bold;margin-bottom:7px'>WANN WARTEN?</div>" +
                "<div style='display:grid;gap:6px;line-height:1.35'>" +
                  "<span>Kein Sweep/Reclaim oder keine Rejection bestaetigt.</span>" +
                  "<span>Score unter 62 oder beide Seiten fast gleich stark.</span>" +
                  "<span>Preis liegt mittig zwischen Clustern ohne klares Magnet-Ziel.</span>" +
                  "<span>SL waere direkt im naechsten Liq-Cluster.</span>" +
                "</div>" +
              "</div>" +
            "</div>" +
          "</div>";
        }}
        function tradeCard(side, entry, targets, scoreBase, cls) {{
          if (!entry) return "<div class='hm-stat'><div class='dim'>" + side + " DECISION</div><div class='empty'>No entry liquidity zone detected</div></div>";
          var stop = stopFromZone(entry, side);
          var tp1 = targets[0] || null;
          var tp2 = targets[1] || null;
          var runner = targets[2] || null;
          var confluence = fibConfluenceFor(entry.price, side, fibFrames);
          var scoreValue = planScore(side, entry, stop, tp1, tp2, scoreBase, confluence);
          var state = actionState(scoreValue, side, result);
          var targetCls = side === "LONG" ? "profit" : "loss";
          var stopCls = side === "LONG" ? "loss" : "profit";
          var trigger = side === "LONG" ? "Sweep unter Entry, Close/Reclaim darueber, danach Pullback halten" : "Sweep ueber Entry, Close/Rejection darunter, danach Pullback ablehnen";
          var invalidation = side === "LONG" ? "15m/1h Akzeptanz unter SL oder zweite Liquidation ohne Reclaim" : "15m/1h Akzeptanz ueber SL oder Breakout-Hold ohne Rejection";
          var fibText = confluence ? confluence.tf + " " + confluence.ratio.toFixed(3) + " @ " + fmtPrice(confluence.level) + " (" + confluence.dist.toFixed(2) + "% away)" : "No tight Fib confluence within 1.35%";
          var rr1 = tp1 ? rr(entry, stop, tp1).toFixed(2) : "-";
          var rr2 = tp2 ? rr(entry, stop, tp2).toFixed(2) : "-";
          var liqQuality = entry.vol / maxVol >= 0.72 ? "major cluster" : entry.vol / maxVol >= 0.42 ? "mid cluster" : "thin cluster";
          return "<div class='hm-stat' style='padding:12px;background:rgba(0,0,0,0.24)'>" +
            "<div style='display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:9px'>" +
              "<span class='" + cls + "' style='font-size:12px;font-weight:bold'>" + side + " DECISION</span>" +
              "<span class='" + state.cls + "' style='font-size:12px;font-weight:bold;border:1px solid currentColor;border-radius:4px;padding:3px 7px'>" + state.label + " · " + scoreValue + "/100</span>" +
            "</div>" +
            "<div style='display:grid;grid-template-columns:92px 1fr;gap:7px;font-size:12px;line-height:1.35'>" +
              "<span class='dim'>Entry zone</span><span class='" + cls + "' style='font-size:15px;font-weight:bold'>" + fmtPrice(entry.price) + " (" + fmtDist(price, entry.price) + ") · " + liqQuality + " · " + fmtUsd(entry.usd) + "</span>" +
              "<span class='dim'>SL</span><span class='" + stopCls + "'>" + fmtPrice(stop) + " · risk " + fmtDist(entry.price, stop) + "</span>" +
              "<span class='dim'>TP1</span><span class='" + targetCls + "'>" + (tp1 ? fmtPrice(tp1.price) + " (" + fmtDist(entry.price, tp1.price) + ") · RR " + rr1 + " · " + fmtUsd(tp1.usd) : "n/a") + "</span>" +
              "<span class='dim'>TP2</span><span class='" + targetCls + "'>" + (tp2 ? fmtPrice(tp2.price) + " (" + fmtDist(entry.price, tp2.price) + ") · RR " + rr2 + " · " + fmtUsd(tp2.usd) : "n/a") + "</span>" +
              "<span class='dim'>Runner</span><span class='" + targetCls + "'>" + (runner ? fmtPrice(runner.price) + " (" + fmtDist(entry.price, runner.price) + ") · trail after TP2" : "only after TP2 acceptance") + "</span>" +
              "<span class='dim'>Fib</span><span class='accent'>" + fibText + "</span>" +
              "<span class='dim'>Magnet</span><span>" + (result ? result.magnet + " toward " + fmtPrice(result.targetPrice) + " (" + fmtDist(price, result.targetPrice) + ")" : "waiting for TF scan") + "</span>" +
              "<span class='dim'>Trigger</span><span>" + trigger + "</span>" +
              "<span class='dim'>Invalidation</span><span>" + invalidation + "</span>" +
            "</div>" +
          "</div>";
        }}

        var longData = decisionData("LONG", setup.longZone, upperTargets, setup.longScore);
        var shortData = decisionData("SHORT", setup.shortZone, lowerTargets, setup.shortScore);
        decisionMatrixEl.innerHTML =
          quickOverview(longData, shortData) +
          tradeCard("LONG", setup.longZone, upperTargets, setup.longScore, "profit") +
          tradeCard("SHORT", setup.shortZone, lowerTargets, setup.shortScore, "loss");
      }}

      function renderTfRows(results) {{
        if (!tfRowsEl) return;
        var html = "";
        allTfs.forEach(function(tf) {{
          var r = results[tf];
          if (!r) return;
          var biasCls = r.trendBias > 0.4 ? "profit" : (r.trendBias < -0.4 ? "loss" : "neutral");
          var magCls = r.magnet === "UP" ? "profit" : "loss";

          var pUp = r.pUp.toFixed(1);
          var pDown = r.pDown.toFixed(1);

          html += "<tr>" +
                  "<td><span class='tf-badge'>" + tf + "</span></td>" +
                  "<td>" +
                    "<div style='background:#14243b; height:12px; border-radius:6px; display:flex; overflow:hidden; min-width:80px;'>" +
                      "<div style='width:" + pDown + "%; background:var(--red); opacity:0.6;'></div>" +
                      "<div style='width:" + pUp + "%; background:var(--green); opacity:0.6;'></div>" +
                    "</div>" +
                    "<div style='display:flex; justify-content:space-between; font-size:9px; margin-top:2px;'>" +
                      "<span class='loss'>" + pDown + "%</span>" +
                      "<span class='profit'>" + pUp + "%</span>" +
                    "</div>" +
                  "</td>" +
                  "<td style='text-align:center'><span class='" + biasCls + "'>" + (r.trendBias > 0 ? "▲" : "▼") + "</span></td>" +
                  "<td class='" + biasCls + "' style='font-size:11px'>" + r.trendBias.toFixed(2) + "</td>" +
                  "<td class='" + magCls + " bold' style='text-align:right'>" + r.magnet + " " + fmtPrice(r.targetPrice) + "<br><span class='dim' style='font-size:9px'>" + (r.targetDistPct >= 0 ? "+" : "") + r.targetDistPct.toFixed(2) + "%</span></td>" +
                  "</tr>";
        }});
        tfRowsEl.innerHTML = html || "<tr><td colspan='5' class='empty'>No data detected</td></tr>";
      }}

      function renderZoneList(price, zones, zoneStats) {{
        function row(z) {{
          var c = z.side === "UP" ? "profit" : "loss";
          var setup = z.side === "UP" ? "SHORT SETUP" : "LONG SETUP";
          var setupHint = z.side === "UP" ? "nach Sweep/Rejection" : "nach Sweep/Reclaim";
          var badgeBg = z.size === "WHALE" ? "rgba(255,209,102,0.26)" : z.size === "BIG" ? "rgba(255,209,102,0.16)" : z.size === "MID" ? "rgba(71,201,255,0.14)" : "rgba(126,146,179,0.12)";
          var badgeColor = z.size === "WHALE" ? "var(--yellow)" : z.size === "BIG" ? "var(--yellow)" : z.size === "MID" ? "var(--cyan)" : "var(--dim)";
          var whaleText = z.whaleCount ? " · WHALE " + z.whaleCount + "x" : "";
          return "<div style='margin-bottom:7px;display:grid;grid-template-columns:56px 54px 1fr 92px 88px 58px;align-items:center;gap:8px'>" +
            "<span style='text-align:center;border:1px solid var(--border);border-radius:4px;padding:2px 4px;background:" + badgeBg + ";color:" + badgeColor + ";font-weight:bold'>" + z.size + "</span>" +
            "<span class='" + c + "' style='font-weight:bold'>" + z.side + "</span>" +
            "<span class='" + c + "' style='font-size:14px;font-weight:bold'>" + fmtPrice(z.price) + "</span>" +
            "<span class='" + c + "' style='font-size:9px;font-weight:bold;text-align:center;line-height:1.15'>" + setup + "<br><span class='dim' style='font-weight:normal'>" + setupHint + "</span></span>" +
            "<span class='dim' style='text-align:right;line-height:1.15'><span style='color:var(--cyan);font-weight:bold'>" + fmtUsd(z.usd) + "</span><br>" + (z.count || "est") + " LIQs" + whaleText + "</span>" +
            "<span class='dim' style='text-align:right'>" + (z.distPct >= 0 ? "+" : "") + z.distPct.toFixed(2) + "%</span>" +
          "</div>";
        }}
        var up = strongestBySide(price, zones, "UP", 8, zoneStats);
        var down = strongestBySide(price, zones, "DOWN", 8, zoneStats);
        if (!up.length && !down.length) return "<div class='dim'>No exchange liqs or estimated zones available</div>";
        return "<div class='profit' style='font-size:10px;margin:0 0 5px'>ABOVE PRICE: SHORT LIQS / LONG TP</div>" +
          (up.map(row).join("") || "<div class='dim' style='margin-bottom:8px'>No upper clusters</div>") +
          "<div class='loss' style='font-size:10px;margin:8px 0 5px'>BELOW PRICE: LONG LIQS / SHORT TP</div>" +
          (down.map(row).join("") || "<div class='dim'>No lower clusters</div>");
      }}

      function renderTradePlans(price, zones, zoneStats, result) {{
        var up = strongestBySide(price, zones, "UP", 4, zoneStats);
        var down = strongestBySide(price, zones, "DOWN", 4, zoneStats);
        var allZones = zoneItems(price, zones, zoneStats);
        var maxVol = allZones.reduce(function(max, z) {{ return Math.max(max, z.vol || 0); }}, 0) || 1;
        function rr(entry, stop, target) {{
          if (!entry || !stop || !target) return 0;
          var risk = Math.abs(entry.price - stop);
          var reward = Math.abs(target.price - entry.price);
          return risk > 0 ? reward / risk : 0;
        }}
        function setupScore(direction, entry, stop, tp1, tp2) {{
          if (!entry || !tp1) return 0;
          var entryScore = clamp((entry.vol / maxVol) * 30, 0, 30);
          var targetScore = clamp(((tp1.vol || 0) + ((tp2 || {{}}).vol || 0) * 0.55) / maxVol * 22, 0, 22);
          var rrScore = clamp(rr(entry, stop, tp1) * 15, 0, 22);
          var dist = Math.abs(entry.distPct || 0);
          var distanceScore = dist <= 0.25 ? 6 : dist <= 3 ? 16 : dist <= 8 ? 12 : 5;
          var magnetScore = result && ((direction === "LONG" && result.magnet === "DOWN") || (direction === "SHORT" && result.magnet === "UP")) ? 16 : 6;
          var bias = result ? Number(result.trendBias || 0) : 0;
          var biasScore = direction === "LONG" ? clamp((0.7 - bias) * 7, 0, 10) : clamp((bias + 0.7) * 7, 0, 10);
          return Math.round(clamp(entryScore + targetScore + rrScore + distanceScore + magnetScore + biasScore, 1, 100));
        }}
        function stopFromEntry(entry, direction) {{
          if (!entry) return null;
          var buffer = Math.max(price * 0.0015, Math.abs(entry.price - price) * 0.22);
          return direction === "LONG" ? entry.price - buffer : entry.price + buffer;
        }}
        function row(label, z, cls, extra) {{
          if (!z) return "<div class='dim' style='margin-bottom:6px'>" + label + ": n/a</div>";
          return "<div style='display:grid;grid-template-columns:64px 1fr 80px 70px;gap:8px;margin-bottom:7px;align-items:center'>" +
            "<span class='dim'>" + label + "</span>" +
            "<span class='" + cls + "' style='font-size:15px;font-weight:bold'>" + fmtPrice(z.price) + "</span>" +
            "<span class='dim' style='text-align:right'>" + fmtDist(price, z.price) + "</span>" +
            "<span class='dim' style='text-align:right;font-size:10px;line-height:1.15'>" + fmtUsd(z.usd) + (extra ? "<br>" + extra : "") + "</span>" +
          "</div>";
        }}
        function card(direction, entry, tp1, tp2, stretch, stop, scoreValue, cls, trigger) {{
          var stopText = stop ? fmtPrice(stop) + " (" + fmtDist(price, stop) + ")" : "n/a";
          var rr1 = entry && tp1 && stop ? rr(entry, stop, tp1).toFixed(2) : "-";
          var rr2 = entry && tp2 && stop ? rr(entry, stop, tp2).toFixed(2) : "-";
          var scoreCls = scoreValue >= 72 ? "var(--green)" : scoreValue >= 52 ? "var(--yellow)" : "var(--dim)";
          return "<div style='display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px'>" +
              "<span class='" + cls + "' style='font-size:11px;font-weight:bold'>" + direction + " SETUP · " + trigger + "</span>" +
              "<span style='font-size:18px;font-weight:bold;color:" + scoreCls + "'>" + scoreValue + "/100</span>" +
            "</div>" +
            row("ENTRY", entry, cls, entry ? (entry.count || "est") + " LIQs" : "") +
            row("TP1", tp1, direction === "LONG" ? "profit" : "loss", "RR " + rr1) +
            row("TP2", tp2, direction === "LONG" ? "profit" : "loss", "RR " + rr2) +
            row("RUNNER", stretch, direction === "LONG" ? "profit" : "loss", stretch ? stretch.size : "") +
            "<div style='display:grid;grid-template-columns:64px 1fr;gap:8px;margin-top:8px;font-size:11px;line-height:1.3'>" +
              "<span class='dim'>SL</span><span class='" + (direction === "LONG" ? "loss" : "profit") + "'>" + stopText + "</span>" +
              "<span class='dim'>Manage</span><span>TP1 partial, TP2 scale-out, Runner nur halten wenn Preis nach Sweep akzeptiert.</span>" +
            "</div>";
        }}
        var longEntry = down[0] || null;
        var shortEntry = up[0] || null;
        var longStop = stopFromEntry(longEntry, "LONG");
        var shortStop = stopFromEntry(shortEntry, "SHORT");
        var longScore = setupScore("LONG", longEntry, longStop, up[0], up[1]);
        var shortScore = setupScore("SHORT", shortEntry, shortStop, down[0], down[1]);
        if (longPlanEl) {{
          longPlanEl.innerHTML = card("LONG", longEntry, up[0], up[1], up[2], longStop, longScore, "profit", "Sweep unten + Reclaim");
        }}
        if (shortPlanEl) {{
          shortPlanEl.innerHTML = card("SHORT", shortEntry, down[0], down[1], down[2], shortStop, shortScore, "loss", "Sweep oben + Rejection");
        }}
      }}

      function snapshotState(results, mainMd, clusters, fibFrames) {{
        try {{
          sessionStorage.setItem(storageKey, JSON.stringify({{
            symbol: currentSymbol,
            exchange: currentExchange,
            tf: currentTf,
            price: mainMd.price || 0,
            change24h: mainMd.change24h || 0,
            funding: mainMd.funding || 0,
            oi: mainMd.oi || 0,
            lsRatio: mainMd.ls_ratio || 1,
            liqs: mainMd.liqs || [],
            zones: clusters.rawZones || {{}},
            zoneStats: clusters.zoneStats || {{}},
            estimated: !!clusters.estimated,
            bucketPct: clusters.bucketPct || 0,
            fibFrames: fibFrames || [],
            results: results || {{}},
            ts: Date.now()
          }}));
        }} catch (e) {{}}
      }}

      function restoreSnapshot() {{
        try {{
          var raw = sessionStorage.getItem(storageKey);
          if (!raw) return false;
          var snap = JSON.parse(raw);
          if (!snap || Date.now() - (snap.ts || 0) > 300000) return false;
          currentSymbol = snap.symbol || currentSymbol;
          currentExchange = snap.exchange || currentExchange;
          currentTf = snap.tf || currentTf;
          if (symbolEl) symbolEl.textContent = currentSymbol;
          if (exchangeEl) exchangeEl.textContent = exchangeLabel(currentExchange);
          if (priceEl && snap.price) priceEl.textContent = Number(snap.price).toLocaleString();
          if (changeEl) {{
            var chg = Number(snap.change24h || 0);
            changeEl.textContent = (chg >= 0 ? "+" : "") + chg.toFixed(2) + "%";
            changeEl.className = chg >= 0 ? "profit" : "loss";
          }}
          if (fundingEl) {{
            var fnd = Number(snap.funding || 0);
            fundingEl.textContent = fnd.toFixed(4) + "%";
            fundingEl.className = fnd >= 0 ? "profit" : "loss";
          }}
          if (oiEl) oiEl.textContent = (Number(snap.oi || 0) / 1000).toFixed(1) + "k";
          if (lsEl) {{
            var lsVal = Number(snap.lsRatio || 1);
            lsEl.textContent = lsVal.toFixed(2);
            lsEl.className = lsVal > 1.2 ? "profit" : lsVal < 0.8 ? "loss" : "neutral";
          }}
          if (liqSummaryEl) {{
            var snapLiqs = snap.liqs || [];
            var snapUsd = snapLiqs.reduce(function(total, l) {{ return total + liqNotional(l); }}, 0);
            liqSummaryEl.textContent = clusterQualityLabel({{ estimated: snap.estimated, bucketPct: snap.bucketPct }}, snapLiqs.length) + " · VALUE: " + fmtUsd(snapUsd);
          }}
          renderRouteSummary(Number(snap.price || 0), (snap.results || {{}})[currentTf]);
          if (recentListEl) {{
            recentListEl.innerHTML = (snap.liqs || []).map(function(l) {{
              var c = l.side === "SELL" ? "loss" : "profit";
              var p = Number(l.avgPrice || l.price || 0);
              return "<div style='margin-bottom:3px;display:grid;grid-template-columns:58px 42px 1fr 54px 70px;gap:6px'><span class='dim'>" + new Date(l.time).toLocaleTimeString() + "</span> <span class='" + c + "'>" + l.side + "</span> <span>" + fmtPrice(p) + "</span><span class='dim'>" + liqSource(l) + "</span><span class='dim' style='text-align:right'>" + fmtUsd(liqNotional(l)) + "</span></div>";
            }}).join("") || renderZoneList(Number(snap.price || 0), snap.zones || {{}}, snap.zoneStats || {{}});
          }}
          renderTradePlans(Number(snap.price || 0), snap.zones || {{}}, snap.zoneStats || {{}}, (snap.results || {{}})[currentTf]);
          renderTfRows(snap.results || {{}});
          renderReversalPlan(Number(snap.price || 0), snap.zones || {{}}, snap.zoneStats || {{}}, (snap.results || {{}})[currentTf]);
          renderFibLevels(Number(snap.price || 0), snap.zones || {{}}, snap.zoneStats || {{}}, snap.fibFrames || [], (snap.results || {{}})[currentTf]);
          renderDecisionMatrix(Number(snap.price || 0), snap.zones || {{}}, snap.zoneStats || {{}}, (snap.results || {{}})[currentTf], snap.fibFrames || []);
          renderHeatmap(Number(snap.price || 0), snap.zones || {{}}, snap.zoneStats || {{}});
          return true;
        }} catch (e) {{
          return false;
        }}
      }}

      function renderHeatmap(price, zones, zoneStats) {{
        var canvas = document.getElementById("liq-heatmap-canvas");
        if (!canvas) return;
        var keys = Object.keys(zones || {{}}).map(Number).sort((a,b) => a-b);
        if (keys.length === 0) {{ canvas.innerHTML = "<div class='empty' style='padding-top:28vh'>No Cluster Data</div>"; return; }}

        var maxVol = 0; keys.forEach(k => maxVol = Math.max(maxVol, zones[k]));

        var visibleZones = zoneItems(price, zones, zoneStats).filter(function(z) {{ return Math.abs(z.distPct) <= 35; }});
        var rankedZones = (visibleZones.length ? visibleZones : zoneItems(price, zones, zoneStats)).sort(function(a, b) {{ return b.rankScore - a.rankScore; }}).slice(0, 36);
        var farPct = rankedZones.reduce(function(maxPct, z) {{ return Math.max(maxPct, Math.abs(z.distPct)); }}, 8);
        var viewPct = clamp(farPct * 1.15, 8, 35);
        var minP = price * (1 - viewPct / 100);
        var maxP = price * (1 + viewPct / 100);
        var range = maxP - minP;
        var reversal = reversalSetup(price, zones, zoneStats, null);
        var reversalLabels = {{}};
        if (reversal.longZone) reversalLabels[reversal.longZone.price] = "MM LONG REVERSAL";
        if (reversal.shortZone) reversalLabels[reversal.shortZone.price] = "MM SHORT REVERSAL";

        // Find huge clusters
        var hugeShortCluster = null;
        var hugeLongCluster = null;
        var viewKeys = keys.filter(p => p >= minP && p <= maxP);
        viewKeys.forEach(p => {{
            var vol = zones[p] || 0;
            if (vol > maxVol * 0.5) {{
                if (p > price) {{
                    if (!hugeShortCluster || vol > zones[hugeShortCluster]) {{
                        hugeShortCluster = p;
                    }}
                }} else {{
                    if (!hugeLongCluster || vol > zones[hugeLongCluster]) {{
                        hugeLongCluster = p;
                    }}
                }}
            }}
        }});

        var html = "";

        // Background Grid
        html += "<div style='position:absolute; inset:0; z-index:0; background: repeating-linear-gradient(0deg, rgba(255,255,255,0.03) 0px, rgba(255,255,255,0.03) 1px, transparent 1px, transparent 40px);'></div>";
        html += "<div style='position:absolute; top:20px; right:10px; z-index:5; font-size:10px; color:rgba(255,255,255,0.4); text-shadow: 1px 1px 2px #000;'>HEATMAP SCALED TO VISIBLE RANGE</div>";

        // Indicates next huge target direction
        if (hugeShortCluster && hugeLongCluster) {{
            var distShort = (hugeShortCluster - price) / price;
            var distLong = (price - hugeLongCluster) / price;
            var bias = distShort < distLong ? "UP" : "DOWN";
            var color = distShort < distLong ? "var(--red)" : "var(--green)";
            var glow = distShort < distLong ? "rgba(255,51,102,0.4)" : "rgba(0,255,136,0.4)";

            html += "<div style='position:absolute; top:45px; right:10px; z-index:5; font-size:12px; font-weight:bold; color:" + color + "; background:rgba(0,0,0,0.8); padding:6px 10px; border-radius:6px; border:1px solid currentColor; box-shadow: 0 0 12px " + glow + ";'>🎯 NEXT MAGNET: " + bias + "</div>";
        }} else if (hugeShortCluster) {{
            html += "<div style='position:absolute; top:45px; right:10px; z-index:5; font-size:12px; font-weight:bold; color:var(--red); background:rgba(0,0,0,0.8); padding:6px 10px; border-radius:6px; border:1px solid currentColor; box-shadow: 0 0 12px rgba(255,51,102,0.4);'>🎯 NEXT MAGNET: UP</div>";
        }} else if (hugeLongCluster) {{
            html += "<div style='position:absolute; top:45px; right:10px; z-index:5; font-size:12px; font-weight:bold; color:var(--green); background:rgba(0,0,0,0.8); padding:6px 10px; border-radius:6px; border:1px solid currentColor; box-shadow: 0 0 12px rgba(0,255,136,0.4);'>🎯 NEXT MAGNET: DOWN</div>";
        }}


        // Price marker
        var pPos = ((price - minP) / range) * 100;
        html += "<div style='position:absolute; bottom:" + pPos + "%; left:0; right:0; border-top:1px dashed var(--yellow); z-index:10; opacity:0.6'></div>";
        html += "<div style='position:absolute; bottom:" + (pPos + 0.5) + "%; right:0; font-size:14px; font-weight:700; z-index:11; background:var(--yellow); color:#000; padding:2px 8px; border-radius:3px 0 0 3px; box-shadow: 0 0 10px rgba(230,170,10,0.5);'>NOW: " + price.toFixed(1) + "</div>";

        // Percent grid lines
        [-35, -30, -25, -20, -15, -10, -7.5, -5, -2.5, -1, 1, 2.5, 5, 7.5, 10, 15, 20, 25, 30, 35].forEach(pct => {{
            var gp = price * (1 + pct/100);
            var gb = ((gp - minP) / range) * 100;
            if (gb > 0 && gb < 100) {{
                html += "<div style='position:absolute; bottom:" + gb + "%; left:0; right:0; border-top:1px solid rgba(255,255,255,0.05); z-index:1;'></div>";
                html += "<div style='position:absolute; bottom:" + gb + "%; left:4px; font-size:10px; font-family:monospace; color:var(--dim); z-index:1;'>" + (pct > 0 ? "+" : "") + pct + "%</div>";
            }}
              }});

        // Filter valid keys and find max within view
        var viewMaxVol = 0; viewKeys.forEach(p => viewMaxVol = Math.max(viewMaxVol, zones[p]));

        viewKeys.forEach(p => {{
          var vol = zones[p] || 0;
          if (vol < viewMaxVol * 0.05) return; // Skip very small

          var stats = (zoneStats || {{}})[p] || {{}};
          var count = Number(stats.count || 0);
          var usd = Number(stats.usd || vol || 0);
          var relVol = vol / viewMaxVol;

          // Width based on volume (exponential scale for emphasis)
          var w = Math.min(95, Math.max(8, Math.pow(relVol, 0.7) * 90));
          // Height based on volume
          var h = relVol > 0.8 ? 16 : relVol > 0.5 ? 10 : relVol > 0.25 ? 6 : 3;

          var b = ((p - minP) / range) * 100;
          // Colors: Short (above) = Red, Long (below) = Green.
          // Intensity driven by opacity AND brightness
          var opacity = clamp(0.3 + (relVol * 0.7), 0.3, 1.0);
          var c = p > price ? "rgba(255,51,102," + opacity + ")" : "rgba(0,255,136," + opacity + ")";
          var glow = p > price ? "rgba(255,51,102," + (opacity * 0.6) + ")" : "rgba(0,255,136," + (opacity * 0.6) + ")";

          var setup = p > price ? "SHORT" : "LONG";

          // The bar
          html += "<div style='position:absolute; bottom:calc(" + b + "% - " + (h/2) + "px); left:0; width:" + w + "%; height:" + h + "px; background:" + c + "; border-radius:0 3px 3px 0; box-shadow:0 0 " + (h*1.5) + "px " + glow + ", inset 0 0 4px rgba(255,255,255,0.4); z-index:2; transition:width 0.4s ease-out; opacity:0.9'></div>";

          // Labels for significant clusters
           if (relVol > 0.4) {{
             var isReversal = reversalLabels[p] ? true : false;
             var labelColor = p > price ? "var(--red)" : "var(--green)";
             var isHuge = (p === hugeShortCluster || p === hugeLongCluster);

             html += "<div style='position:absolute; bottom:calc(" + b + "% - 8px); left:" + Math.min(w + 1, 80) + "%; font-size:11px; z-index:8; background:rgba(20,20,20,0.85); padding:3px 6px; border-radius:3px; border-left:2px solid " + labelColor + "; display:flex; flex-direction:column; box-shadow: 0 4px 6px rgba(0,0,0,0.5); pointer-events:none; min-width: 110px;'>";

             if (isReversal) {{
               html += "<span style='color:var(--yellow); font-weight:bold; font-size:10px; margin-bottom:1px; letter-spacing:0.5px;'>⭐ REVERSAL</span>";
             }} else if (stats.whaleCount) {{
               html += "<span style='color:var(--yellow); font-weight:bold; font-size:10px; margin-bottom:1px; letter-spacing:0.5px;'>WHALE CLUSTER " + stats.whaleCount + "x</span>";
             }} else if (isHuge) {{
               html += "<span style='color:var(--cyan); font-weight:bold; font-size:10px; margin-bottom:1px; letter-spacing:0.5px;'>🧲 MAGNET</span>";
             }}

             html += "<div style='display:flex; justify-content:space-between; width:100%; gap:8px;'>";
             html += "<span style='color:var(--text); font-weight:600;'>" + fmtPrice(p) + "</span>";
             html += "<span style='color:var(--dim);'>" + fmtDist(price, p) + "</span>";
             html += "</div>";

             html += "<div style='display:flex; justify-content:space-between; width:100%; gap:8px;'>";
             html += "<span style='color:" + labelColor + "; opacity:0.9'>" + fmtUsd(usd) + "</span>";
             if(count > 0) html += "<span style='color:var(--dim); font-size:10px;'>" + count + "x" + (stats.maxPrintUsd ? " · max " + fmtUsd(stats.maxPrintUsd) : "") + "</span>";
             html += "</div>";

             html += "</div>";
          }}
        }});
        canvas.innerHTML = html;
      }}

      async function calcProbabilities() {{
        try {{
          if (calcBtn) {{
            calcBtn.textContent = "⌛ SCANNING EXCHANGE...";
            calcBtn.disabled = true;
          }}
          if (tfRowsEl) tfRowsEl.innerHTML = "<tr><td colspan='5' class='empty'>Hole Daten von " + exchangeLabel(currentExchange) + "...</td></tr>";

          var results = {{}};
          var mainMd = await fetchMarketData(currentSymbol, currentExchange, "1h");

          if (!mainMd.price) throw new Error("API Timeout");

          var clusters = detectClusters(mainMd.liqs, mainMd.price, mainMd.closes, mainMd.oi);
          var fibFrames = await fetchFibFrames(mainMd);

          if (priceEl) priceEl.textContent = mainMd.price.toLocaleString();

          if (changeEl) {{
            var chg = mainMd.change24h || 0;
            changeEl.textContent = (chg >= 0 ? "+" : "") + chg.toFixed(2) + "%";
            changeEl.className = chg >= 0 ? "profit" : "loss";
          }}

          if (fundingEl) {{
            var fnd = mainMd.funding || 0;
            fundingEl.textContent = fnd.toFixed(4) + "%";
            fundingEl.className = fnd >= 0 ? "profit" : "loss";
          }}

          if (oiEl) oiEl.textContent = (mainMd.oi / 1000).toFixed(1) + "k";

          if (lsEl) {{
            var lsVal = mainMd.ls_ratio || 1;
            lsEl.textContent = lsVal.toFixed(2);
            lsEl.className = lsVal > 1.2 ? "profit" : lsVal < 0.8 ? "loss" : "neutral";
          }}

          if (recentListEl) {{
              recentListEl.innerHTML = mainMd.liqs.map(function(l) {{
                  var c = l.side === "SELL" ? "loss" : "profit";
                  var p = Number(l.avgPrice || l.price || 0);
                  return "<div style='margin-bottom:3px;display:grid;grid-template-columns:58px 42px 1fr 54px 70px;gap:6px'><span class='dim'>" + new Date(l.time).toLocaleTimeString() + "</span> <span class='" + c + "'>" + l.side + "</span> <span>" + fmtPrice(p) + "</span><span class='dim'>" + liqSource(l) + "</span><span class='dim' style='text-align:right'>" + fmtUsd(liqNotional(l)) + "</span></div>";
              }}).join("");

              if (liqSummaryEl) {{
                var liqUsd = (mainMd.liqs || []).reduce(function(total, l) {{ return total + liqNotional(l); }}, 0);
                liqSummaryEl.textContent = clusterQualityLabel(clusters, (mainMd.liqs || []).length) + " · VALUE: " + fmtUsd(liqUsd);
              }}

              if (!recentListEl.innerHTML) {{
                recentListEl.innerHTML = renderZoneList(mainMd.price, clusters.rawZones || {{}}, clusters.zoneStats || {{}});
              }}
          }}

          renderTradePlans(mainMd.price, clusters.rawZones || {{}}, clusters.zoneStats || {{}}, null);
          renderReversalPlan(mainMd.price, clusters.rawZones || {{}}, clusters.zoneStats || {{}}, null);
          renderFibLevels(mainMd.price, clusters.rawZones || {{}}, clusters.zoneStats || {{}}, fibFrames, null);
          renderDecisionMatrix(mainMd.price, clusters.rawZones || {{}}, clusters.zoneStats || {{}}, null, fibFrames);

          renderHeatmap(mainMd.price, clusters.rawZones, clusters.zoneStats || {{}});

          for (var i = 0; i < allTfs.length; i++) {{
            var tf = allTfs[i];
            var md = (tf === "1h") ? mainMd : await fetchMarketData(currentSymbol, currentExchange, tf);
            var price = Number(md.price || 0);
            var closes = md.closes || [];
            if (!(price > 0) || closes.length < 60) continue;

            results[tf] = scoreClusters(price, closes, clusters.down, clusters.up);

            if (tf === currentTf) {{
              renderRouteSummary(price, results[tf]);
              renderTradePlans(price, clusters.rawZones || {{}}, clusters.zoneStats || {{}}, results[tf]);
              renderReversalPlan(price, clusters.rawZones || {{}}, clusters.zoneStats || {{}}, results[tf]);
              renderFibLevels(price, clusters.rawZones || {{}}, clusters.zoneStats || {{}}, fibFrames, results[tf]);
              renderDecisionMatrix(price, clusters.rawZones || {{}}, clusters.zoneStats || {{}}, results[tf], fibFrames);
              if (biasEl) {{
                var label = results[tf].trendBias > 0.4 ? "BULL" : results[tf].trendBias < -0.4 ? "BEAR" : "NEUTRAL";
                biasEl.textContent = label;
                biasEl.className = results[tf].trendBias > 0.4 ? "profit" : (results[tf].trendBias < -0.4 ? "loss" : "neutral");
              }}
            }}
          }}
          renderTfRows(results);
          snapshotState(results, mainMd, clusters, fibFrames);
        }} catch (e) {{
          console.error("Magnet Error:", e);
          if (tfRowsEl) tfRowsEl.innerHTML = "<tr><td colspan='5' class='empty' style='color:var(--red)'>EXCHANGE API ERROR: " + e.message + "</td></tr>";
          if (heatmapEl) heatmapEl.innerHTML = "<div class='empty' style='padding-top:60px;color:var(--red)'>Exchange API Error</div>";
        }} finally {{
          if (calcBtn) {{
            calcBtn.textContent = "RESCAN EXCHANGE DATA";
            calcBtn.disabled = false;
          }}
        }}
      }}

      function render() {{
        if (symbolEl) symbolEl.textContent = currentSymbol;
        if (exchangeEl) exchangeEl.textContent = exchangeLabel(currentExchange);

        // Update active buttons
        document.querySelectorAll(".hm-btn").forEach(btn => {{
            var isAct = false;
            if (btn.dataset.symbol === currentSymbol) isAct = true;
            if (btn.dataset.exchange === currentExchange) isAct = true;
            if (btn.dataset.tf === currentTf) isAct = true;
            if (btn.id === "liq-calc") isAct = false; // calc button is not a toggle
            if (btn.id === "liq-fullscreen") isAct = false;
            btn.classList.toggle("active", isAct);
        }});

        // Reset prices while loading
        if (priceEl) priceEl.textContent = "...";
        if (changeEl) changeEl.textContent = "...";
        if (fundingEl) fundingEl.textContent = "...";
        if (oiEl) oiEl.textContent = "...";
        if (lsEl) lsEl.textContent = "...";
        if (biasEl) {{
          biasEl.textContent = "WAIT";
          biasEl.className = "neutral";
        }}
        if (nextDownEl) nextDownEl.textContent = "...";
        if (nextUpEl) nextUpEl.textContent = "...";
        if (routeTargetEl) routeTargetEl.textContent = "...";
        if (reversalEl) reversalEl.textContent = "...";
        if (reversalPlanEl) reversalPlanEl.innerHTML = "<div class='empty'>Scanning reversal zones...</div>";
        if (fibLevelsEl) fibLevelsEl.innerHTML = "<div class='empty'>Calculating Fib levels...</div>";
        if (decisionMatrixEl) decisionMatrixEl.innerHTML = "<div class='empty'>Building decision matrix...</div>";
        if (longPlanEl) longPlanEl.innerHTML = "<div class='empty'>Scanning clusters...</div>";
        if (shortPlanEl) shortPlanEl.innerHTML = "<div class='empty'>Scanning clusters...</div>";

        calcProbabilities();
      }}

      document.querySelectorAll(".hm-btn[data-symbol]").forEach(function(btn) {{
        btn.addEventListener("click", function() {{
          currentSymbol = btn.getAttribute("data-symbol") || currentSymbol;
          render();
        }});
      }});

      document.querySelectorAll(".hm-btn[data-exchange]").forEach(function(btn) {{
        btn.addEventListener("click", function() {{
          currentExchange = btn.getAttribute("data-exchange") || currentExchange;
          render();
        }});
      }});

      document.querySelectorAll(".hm-btn[data-tf]").forEach(function(btn) {{
        btn.addEventListener("click", function() {{
          currentTf = btn.getAttribute("data-tf") || currentTf;
          render();
        }});
      }});

      if (calcBtn) calcBtn.addEventListener("click", function(evt) {{
        evt.preventDefault();
        calcProbabilities();
      }});

      if (fullscreenBtn && heatmapEl) fullscreenBtn.addEventListener("click", function(evt) {{
        evt.preventDefault();
        if (document.fullscreenElement) {{
          document.exitFullscreen();
        }} else if (heatmapEl.requestFullscreen) {{
          heatmapEl.requestFullscreen();
        }}
      }});

      if (!restoreSnapshot()) {{
        render();
      }} else {{
        document.querySelectorAll(".hm-btn").forEach(btn => {{
            var isAct = false;
            if (btn.dataset.symbol === currentSymbol) isAct = true;
            if (btn.dataset.exchange === currentExchange) isAct = true;
            if (btn.dataset.tf === currentTf) isAct = true;
            if (btn.id === "liq-calc") isAct = false;
            if (btn.id === "liq-fullscreen") isAct = false;
            btn.classList.toggle("active", isAct);
        }});
      }}
    }})();
    </script>"""



def _render_source_stats(state: "AppState") -> str:
    closed = state.get_closed_positions(10000)
    if not closed:
        return '<tr><td colspan="5" class="empty">No data yet…</td></tr>'

    stats = {
        "Webhook": {"wins": 0, "losses": 0, "total": 0},
        "Custom": {"wins": 0, "losses": 0, "total": 0},
        "Legacy": {"wins": 0, "losses": 0, "total": 0},
        "Unknown": {"wins": 0, "losses": 0, "total": 0}
    }

    for ps in closed:
        src = ps.signal.get("_source") if getattr(ps, "signal", None) else None
        if not src:
            src = "Legacy" if getattr(ps, "signal", {}).get("resolution") else "Custom"
        if src not in stats:
            stats["Unknown"]["total"] += 1
            src = "Unknown"
        else:
            stats[src]["total"] += 1

        pnl = ps.realized_pnl_pct or 0
        if pnl > 0:
            stats[src]["wins"] += 1
        else:
            stats[src]["losses"] += 1

    rows = ""
    for src in ["Webhook", "Custom", "Legacy", "Unknown"]:
        d = stats[src]

        total = d["total"]
        wins = d["wins"]
        losses = d["losses"]

        wr = (wins / total * 100) if total > 0 else 0
        wr_cls = "profit" if wr >= 50 else "loss" if total > 0 else "dim"
        bar_w = int(wr)

        src_emoji = "🌐 " if src == "Webhook" else "🔧 " if src == "Custom" else "🕰️ " if src == "Legacy" else "❔ "

        rows += f'''
        <tr>
          <td class="coin">{src_emoji}{src}</td>
          <td class="accent">{total}</td>
          <td class="{wr_cls}">{wr:.0f}%
            <div style="background:#0a1a0a;border-radius:2px;height:4px;margin-top:2px;width:80px">
              <div style="background:{'var(--green)' if wr>=50 else 'var(--red)'};height:4px;border-radius:2px;width:{bar_w}%"></div>
            </div>
          </td>
          <td class="profit">{wins}</td>
          <td class="loss">{losses}</td>
        </tr>'''

    return rows


def _render_closed_positions(state: "AppState") -> tuple[str, float | None]:
    """Returns (rows_html, total_net_pnl). total is None if no PnL data available."""
    closed_ps = state.get_closed_positions(100)

    # prefer live HL fills; fall back to local state positions
    hl_fills = getattr(state, "hl_closed_trades", [])
    if hl_fills:
        rows = ""
        total = 0.0
        has_pnl = False
        for f in hl_fills[:30]:
            coin_raw  = str(f.get("coin", ""))
            coin_disp = f"{coin_raw}-PERP" if coin_raw and not coin_raw.endswith("-PERP") else coin_raw
            direction = str(f.get("dir", ""))          # "Close Long" / "Close Short"
            is_long   = "Long" in direction
            side_cls  = "side-long" if is_long else "side-short"
            side_lbl  = "▲ LONG"   if is_long else "▼ SHORT"

            ts_ms  = f.get("time", 0)

            # Match to local closed position to get TF and source
            matched_tf = "—"
            matched_src = "Unavailable"
            base_coin = coin_raw.replace("-PERP", "")
            target_side = "long" if is_long else "short"
            for p in closed_ps:
                if p.coin == base_coin and p.side == target_side:
                    # check time diff < 2 minutes
                    if abs(p.closed_at - ts_ms) < 120000 or abs(p.close_attempt_at - ts_ms) < 120000:
                        matched_tf = p.signal.get("resolution", "—")
                        matched_src = p.signal.get("_source") or ("Legacy" if p.signal.get("resolution") else "Custom")
                        break

            src_emoji = "🌐" if matched_src == "Webhook" else "🔧" if matched_src == "Custom" else "❔" if matched_src == "Unavailable" else "🕰️"

            px        = f.get("px", "—")
            sz        = f.get("sz", "—")
            closed_pnl_usd = f.get("closedPnl")
            fee_usd        = f.get("fee", "0")
            try:
                net_pnl = float(closed_pnl_usd or 0) - float(fee_usd or 0)
                pnl_cls = "profit" if net_pnl >= 0 else "loss"
                pnl_html = f'<span class="{pnl_cls}">{net_pnl:+.4f} USDC</span>'
                total += net_pnl
                has_pnl = True
            except Exception:
                pnl_html = '<span class="dim">—</span>'
            ts_ms  = f.get("time", 0)
            ts_str = _ts(ts_ms / 1000) if ts_ms else "—"
            rows += f"""
        <tr>
          <td class="log-ts dim">{ts_str}</td>
          <td class="coin">{coin_disp}</td>
          <td class="{side_cls}">{side_lbl}</td>
          <td>
            <span class="tf-badge">{matched_tf}</span><br>
            <span class="dim" style="font-size:10px" title="{matched_src}">{src_emoji} {matched_src}</span>
          </td>
          <td class="accent">{px}</td>
          <td class="dim">{sz}</td>
          <td>{pnl_html}</td>
        </tr>"""
        return rows, (total if has_pnl else None)

    # fallback: local state
    closed = state.get_closed_positions(30)
    if not closed:
        return '<tr><td colspan="6" class="empty">No closed trades yet… (fetching from Hyperliquid)</td></tr>', None
    rows = ""
    for ps in closed:
        side_cls   = "side-long" if ps.side == "long" else "side-short"
        side_arrow = "▲ LONG"   if ps.side == "long" else "▼ SHORT"
        entry      = f"{ps.entry_price:.4f}" if ps.entry_price else "—"
        pnl_val    = ps.realized_pnl_pct
        pnl_html   = _fmt_pct(pnl_val) if pnl_val is not None else '<span class="dim">—</span>'
        closed_ts  = _ts(ps.closed_at / 1000) if ps.closed_at else "—"
        ema_v      = ps.signal.get("emaAtEntry")
        ema_p      = ps.signal.get("emaPeriod", 21)
        ema_str    = f'<span class="neutral">EMA{ema_p}={ema_v}</span>' if ema_v else '<span class="dim">—</span>'
        tf_str     = ps.signal.get("resolution", "—")
        src_str    = ps.signal.get("_source") or ("Legacy" if getattr(ps, "signal", {}).get("resolution") else "Custom")
        src_emoji  = "🌐" if src_str == "Webhook" else "🔧" if src_str == "Custom" else "🕰️"
        rows += f"""
        <tr>
          <td class="log-ts dim">{closed_ts}</td>
          <td class="coin">{ps.coin}</td>
          <td class="{side_cls}">{side_arrow}</td>
          <td>
            <span class="tf-badge">{tf_str}</span><br>
            <span class="dim" style="font-size:10px" title="{src_str}">{src_emoji} {src_str}</span>
          </td>
          <td class="accent">{entry}</td>
          <td class="dim">—</td>
          <td>{pnl_html}</td>
        </tr>"""
    return rows, None


async def fetch_exchange_data(symbol: str, exchange: str, tf: str) -> dict:
    """Fetch market data from backend to avoid CORS issues in browser."""
    def _tag_liqs(data, source):
        tagged = []
        for liq in data.get("liqs", []) if isinstance(data, dict) else []:
            if not isinstance(liq, dict):
                continue
            item = dict(liq)
            item.setdefault("source", source)
            tagged.append(item)
        return tagged

    def _liq_time(liq):
        for key in ("time", "updatedTime", "createdTime"):
            try:
                return int(float(liq.get(key, 0)))
            except (TypeError, ValueError):
                continue
        return 0

    def _avg(values):
        values = [float(v) for v in values if v is not None]
        return sum(values) / len(values) if values else 0

    def _merge_series(items, key, mode="avg"):
        series = [[float(v) for v in item.get(key, [])] for item in items if item.get(key)]
        if not series:
            return []
        size = min(len(row) for row in series)
        if size <= 0:
            return []
        aligned = [row[-size:] for row in series]
        merged = []
        for values in zip(*aligned):
            if mode == "max":
                merged.append(max(values))
            elif mode == "min":
                merged.append(min(values))
            else:
                merged.append(sum(values) / len(values))
        return merged

    if exchange == "combined":
        results = await asyncio.gather(
            fetch_exchange_data(symbol, "binance", tf),
            fetch_exchange_data(symbol, "bybit", tf),
            return_exceptions=True,
        )
        sources = [item for item in results if isinstance(item, dict) and not item.get("error")]
        if not sources:
            return {"price": 0, "closes": [], "highs": [], "lows": [], "oi": 0, "liqs": [], "error": "combined fetch failed"}

        liqs = []
        for source_name, data in zip(("binance", "bybit"), results):
            if isinstance(data, dict):
                liqs.extend(_tag_liqs(data, source_name))
        liqs.sort(key=_liq_time, reverse=True)

        return {
            "exchange": "combined",
            "sources": [item.get("exchange", "unknown") for item in sources],
            "price": _avg(item.get("price") for item in sources),
            "change24h": _avg(item.get("change24h") for item in sources),
            "funding": _avg(item.get("funding") for item in sources),
            "closes": _merge_series(sources, "closes"),
            "highs": _merge_series(sources, "highs", "max"),
            "lows": _merge_series(sources, "lows", "min"),
            "oi": sum(float(item.get("oi") or 0) for item in sources),
            "ls_ratio": _avg(item.get("ls_ratio", 1.0) for item in sources) or 1.0,
            "liqs": liqs[:220 if tf == "7d" else 120],
        }

    def tf_map(ex, t):
        if ex == "bybit":
            return {"45m": "15", "1h": "60", "4h": "240", "12h": "720", "24h": "D", "7d": "D"}.get(t, "60")
        if ex == "binance":
            return {"45m": "15m", "24h": "1d", "7d": "1d"}.get(t, t)
        return t

    def candle_limit(t):
        if t == "7d":
            return 220
        if t == "24h":
            return 200
        return 160

    def aggregate_45m(candles):
        if tf != "45m":
            return candles
        grouped = []
        usable = len(candles) - (len(candles) % 3)
        for i in range(0, usable, 3):
            chunk = candles[i:i + 3]
            grouped.append({
                "high": max(c["high"] for c in chunk),
                "low": min(c["low"] for c in chunk),
                "close": chunk[-1]["close"]
            })
        return grouped

    mapped_tf = tf_map(exchange, tf)

    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as session:
        try:
            if exchange == "bybit":
                # Bybit Ticker + OI + Funding
                async with session.get(f"https://api.bybit.com/v5/market/tickers?category=linear&symbol={symbol}") as r:
                    t_json = await r.json()
                    t = t_json.get("result", {}).get("list", [{}])[0]
                    price = float(t.get("lastPrice", 0))
                    change_pct = float(t.get("price24hPcnt", 0)) * 100
                    funding = float(t.get("fundingRate", 0)) * 100
                    oi = float(t.get("openInterest", 0))

                # Bybit Klines
                async with session.get(f"https://api.bybit.com/v5/market/kline?category=linear&symbol={symbol}&interval={mapped_tf}&limit={candle_limit(tf)}") as r:
                    k_json = await r.json()
                    rows = k_json.get("result", {}).get("list", [])
                    rows.sort(key=lambda x: int(x[0]))
                    candles = aggregate_45m([
                        {"high": float(row[2]), "low": float(row[3]), "close": float(row[4])}
                        for row in rows
                        if float(row[4]) > 0
                    ])
                    closes = [row["close"] for row in candles]
                    highs = [row["high"] for row in candles]
                    lows = [row["low"] for row in candles]

                # Bybit Liquidations
                liqs = []
                try:
                  liq_limit = 200 if tf == "7d" else 100
                  async with session.get(f"https://api.bybit.com/v5/market/liquidation?category=linear&symbol={symbol}&limit={liq_limit}") as r:
                    l_json = await r.json() if r.status == 200 else {}
                    rows = l_json.get("result", {}).get("list", []) if isinstance(l_json, dict) else []
                    for row in rows:
                      price_raw = row.get("price") or row.get("avgPrice") or 0
                      qty_raw = row.get("qty") or row.get("size") or row.get("execQty") or 0
                      liqs.append({
                        "price": price_raw,
                        "avgPrice": price_raw,
                        "qty": qty_raw,
                        "side": row.get("side", ""),
                        "time": row.get("updatedTime") or row.get("createdTime") or row.get("time"),
                        "value": float(price_raw or 0) * float(qty_raw or 0),
                        "source": "bybit",
                      })
                except Exception:
                  liqs = []

                # Bybit L/S Ratio (Account)
                ls_ratio = 1.0
                try:
                    async with session.get(f"https://api.bybit.com/v5/market/account-ratio?category=linear&symbol={symbol}&period=1h") as r:
                        ls_json = await r.json()
                        res = ls_json.get("result", {}).get("list", [])
                        if res:
                            ls_ratio = float(res[0].get("accountLSRatio", 1.0))
                except:
                    pass

                return {
                  "exchange": "bybit",
                    "price": price,
                    "change24h": change_pct,
                    "funding": funding,
                    "closes": closes,
                    "highs": highs,
                    "lows": lows,
                    "oi": oi,
                    "ls_ratio": ls_ratio,
                    "liqs": liqs if isinstance(liqs, list) else []
                }

            else:
                # Binance Price + 24h Change
                async with session.get(f"https://fapi.binance.com/fapi/v1/ticker/24hr?symbol={symbol}") as r:
                    t24_json = await r.json()
                    price = float(t24_json.get("lastPrice", 0))
                    change_pct = float(t24_json.get("priceChangePercent", 0))

                # Binance OI
                async with session.get(f"https://fapi.binance.com/fapi/v1/openInterest?symbol={symbol}") as r:
                    oi_json = await r.json()
                    oi = float(oi_json.get("openInterest", 0))

                # Binance Funding Rate
                async with session.get(f"https://fapi.binance.com/fapi/v1/premiumIndex?symbol={symbol}") as r:
                    pref_json = await r.json()
                    funding = float(pref_json.get("lastFundingRate", 0)) * 100

                # Binance Klines
                async with session.get(f"https://fapi.binance.com/fapi/v1/klines?symbol={symbol}&interval={mapped_tf}&limit={candle_limit(tf)}") as r:
                    c_json = await r.json()
                    candles = aggregate_45m([
                        {"high": float(row[2]), "low": float(row[3]), "close": float(row[4])}
                        for row in c_json
                    ]) if isinstance(c_json, list) else []
                    closes = [row["close"] for row in candles]
                    highs = [row["high"] for row in candles]
                    lows = [row["low"] for row in candles]

                # Binance Liqs
                liq_limit = 100 if tf == "7d" else 50
                async with session.get(f"https://fapi.binance.com/fapi/v1/allForceOrders?symbol={symbol}&limit={liq_limit}") as r:
                    liqs = await r.json() if r.status == 200 else []

                # Binance Long/Short Ratio (Account)
                ls_ratio = 1.0
                try:
                    async with session.get(f"https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol={symbol}&period=1h&limit=1") as r:
                        ls_json = await r.json()
                        if isinstance(ls_json, list) and len(ls_json) > 0:
                            ls_ratio = float(ls_json[0].get("longShortRatio", 1.0))
                except:
                    pass

                return {
                  "exchange": "binance",
                  "price": price,
                  "change24h": change_pct,
                  "funding": funding,
                  "closes": closes,
                  "highs": highs,
                  "lows": lows,
                  "oi": oi,
                  "ls_ratio": ls_ratio,
                  "liqs": liqs if isinstance(liqs, list) else []
                }

        except Exception as e:
            print(f"Fetch Exchange Data Error: {e}")
            return {"price": 0, "closes": [], "highs": [], "lows": [], "oi": 0, "liqs": [], "error": str(e)}


def render_html(state: "AppState", cfg: "Optional[Config]" = None) -> str:  # noqa: C901
    acct = state.account_info or {}
    settings_panel  = _render_settings(cfg) if cfg is not None else ""
    closed_pos_rows, closed_pnl_total = _render_closed_positions(state)
    heatmap_panel = _render_liq_heatmap_panel()

    # ── all-time trade totals ──
    _cs = getattr(state, "coin_stats_alltime", None)
    _cs = _cs() if callable(_cs) else (_cs or [])
    _total_trades = sum(int(s.get("trades") or 0) for s in _cs)
    _total_wins   = sum(int(s.get("wins")   or 0) for s in _cs)
    _total_losses = sum(int(s.get("losses") or 0) for s in _cs)
    _win_rate     = (_total_wins / _total_trades * 100) if _total_trades else 0

    balance   = float(acct.get("accountValue", 0))
    available = float(acct.get("withdrawable",  0))
    margin    = float(acct.get("marginUsed",    0))
    dex_value = float(acct.get("dexAccountValue", 0))
    live_pos  = state.live_positions or []
    spot_pos  = getattr(state, "spot_positions", []) or []
    position_count = len(live_pos) + len(spot_pos)
    total_upnl = sum(float(p.unrealized_pnl or 0) for p in live_pos)
    total_upnl += sum(float(p.get("unrealized_pnl") or 0) for p in spot_pos)

    last_sig_str = _age(state.last_signal_at * 1000) if state.last_signal_at else "never"
    webhook_dot = '<span class="dot-green">●</span>' if (cfg and cfg.webhook_enabled) else '<span class="dot-red">●</span>'
    dry_tag  = '<span class="tag-dry">[DRY RUN]</span>' if getattr(state, "_dry_run", False) else ""
    inv_tag  = '<span class="tag-inverse">⚡ INVERSE</span>' if (cfg and cfg.inverse_mode) else ""
    now_utc  = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    status   = state.bot_status.upper()

    # ── open positions rows ──
    active_ps_map = {ps.position_key: ps for ps in state.get_active_positions()}
    sl_map: dict[str, float | None] = {
        ps.position_key: ps.sl_trigger_px
        for ps in active_ps_map.values()
        if ps.sl_trigger_px is not None
    }
    tp_map: dict[str, float | None] = {
        ps.position_key: ps.tp_trigger_px
        for ps in active_ps_map.values()
        if ps.tp_trigger_px is not None
    }

    # build stop/tp order maps from exchange open orders
    # Classify by comparing trigger price to position entry price:
    # long:  trigger < entry → SL,  trigger > entry → TP
    # short: trigger > entry → SL,  trigger < entry → TP
    # Falls back to triggerCondition if entry price unknown.
    raw_orders = getattr(state, "open_orders", []) or []
    stop_order_map: dict[str, dict] = {}
    tp_order_map: dict[str, dict] = {}
    entry_px_map = {ps.position_key: ps.entry_price for ps in active_ps_map.values()}
    for o in raw_orders:
        ot = o.get("orderType") or ""
        is_trigger = (
            o.get("isTrigger")
            or o.get("triggerPx") not in (None, "", "0", 0)
            or (isinstance(ot, str) and "stop" in ot.lower())
            or (isinstance(ot, dict) and "trigger" in ot)
        )
        if not is_trigger:
            continue
        trig_px = ""
        if o.get("triggerPx") not in (None, "", "0", 0):
            trig_px = str(o["triggerPx"])
        elif isinstance(ot, dict) and "trigger" in ot:
            trig_px = str(ot["trigger"].get("triggerPx") or "")
        if not trig_px or trig_px in ("0", "0.0"):
            continue
        cond_raw  = str(o.get("triggerCondition") or "")
        side_code = str(o.get("side") or "").upper()
        coin_raw  = str(o.get("coin") or "")
        coin_key  = f"{coin_raw}-PERP" if not coin_raw.endswith("-PERP") else coin_raw
        pos_side  = "short" if side_code == "B" else "long"
        map_key   = f"{coin_key}:{pos_side}"
        # classify SL vs TP using entry price comparison (reliable)
        # fall back to triggerCondition if entry unknown
        entry_px = entry_px_map.get(map_key)
        try:
            trig_f = float(trig_px)
            if entry_px and entry_px > 0:
                is_tp = (pos_side == "long" and trig_f > entry_px) or \
                        (pos_side == "short" and trig_f < entry_px)
            else:
                is_tp = (pos_side == "long" and cond_raw == "gt") or \
                        (pos_side == "short" and cond_raw == "lt")
        except Exception:
            is_tp = False
        cond_str = "above" if cond_raw == "gt" else ("below" if cond_raw == "lt" else (
            "below" if side_code == "A" else "above"
        ))
        candidate = {"triggerPx": trig_px, "cond": cond_str, "sz": o.get("sz") or o.get("origSz") or "—"}
        target_map = tp_order_map if is_tp else stop_order_map
        existing = target_map.get(map_key)
        if existing:
            try:
                new_px = float(trig_px)
                old_px = float(existing["triggerPx"])
                if not is_tp:
                    # prefer tighter SL (higher for long, lower for short)
                    if pos_side == "long" and new_px <= old_px:
                        continue
                    if pos_side == "short" and new_px >= old_px:
                        continue
                else:
                    # prefer tighter TP (lower for long, higher for short)
                    if pos_side == "long" and new_px >= old_px:
                        continue
                    if pos_side == "short" and new_px <= old_px:
                        continue
            except Exception:
                pass
        target_map[map_key] = candidate

    pos_rows = ""
    for lp in live_pos:
            key = f"{lp.coin}:{lp.side}"
            sl = sl_map.get(key)
            sl_str = f"{sl:.4f}" if sl else "—"
            side_cls = "side-long" if lp.side == "long" else "side-short"
            side_arrow = "▲ LONG" if lp.side == "long" else "▼ SHORT"
            entry = f"{lp.entry_px:.4f}" if lp.entry_px else "—"
            liq   = f"{lp.liq_px:.4f}" if lp.liq_px else "—"
            upnl  = f'{lp.unrealized_pnl:+.4f}' if lp.unrealized_pnl is not None else "—"
            ps    = active_ps_map.get(key)
            ema_v = ps.signal.get("emaAtEntry") if ps else None
            ema_p = ps.signal.get("emaPeriod", 20) if ps else 20
            adx_v = ps.signal.get("adxAtEntry") if ps else None
            adx_p = ps.signal.get("adxPeriod", 14) if ps else 14
            ema_str = f'<span class="neutral">EMA{ema_p}={ema_v}</span>' if ema_v else '<span class="dim">—</span>'
            if adx_v:
                try:
                    _adx_num = float(adx_v)
                    _adx_lbl, _adx_cls = _adx_strength(_adx_num)
                    adx_str = (
                        f'<span class="neutral">ADX{adx_p}={adx_v}</span>'
                        f'<br><span class="{_adx_cls}" style="font-size:11px">{_adx_lbl}</span>'
                    )
                except Exception:
                    adx_str = f'<span class="neutral">ADX{adx_p}={adx_v}</span>'
            else:
                adx_str = '<span class="dim">—</span>'
            tf_str  = ps.signal.get("resolution", "—") if ps else "—"
            src_str = ps.signal.get("_source") if getattr(ps, "signal", None) else None
            if not src_str:
                src_str = "Legacy" if getattr(ps, "signal", {}).get("resolution") else "Custom"
            src_emoji = "🌐" if src_str == "Webhook" else "🔧" if src_str == "Custom" else "🕰️"
            # ROE% helper: how far SL price is from entry in leverage-adjusted %
            def _sl_roe(sl_px: float) -> str:
                if not lp.entry_px or lp.entry_px <= 0:
                    return ""
                dist = (sl_px - lp.entry_px) / lp.entry_px
                roe  = dist * lp.leverage * 100 * (1 if lp.side == "long" else -1)
                cls  = "profit" if roe >= 0 else "loss"
                sign = "+" if roe >= 0 else ""
                return f'<span class="{cls}" style="font-size:11px"> {sign}{roe:.1f}%</span>'

            # stop order from exchange
            stop = stop_order_map.get(key)
            if stop:
                try:
                    sl_px_f = float(stop["triggerPx"])
                    roe_badge = _sl_roe(sl_px_f)
                except Exception:
                    roe_badge = ""
                sl_str = (
                    f'<span class="sl">🛑 {stop["triggerPx"]}</span>{roe_badge}'
                    f'<br><span class="dim" style="font-size:11px">price {stop["cond"]} {stop["triggerPx"]}</span>'
                )
            elif sl_map.get(key):
                sl_px_f = sl_map[key]
                roe_badge = _sl_roe(sl_px_f)
                sl_str = f'<span class="sl">{sl_px_f:.4f}</span>{roe_badge}'
            else:
                sl_str = '<span class="dim">—</span>'

            # take profit from exchange or state
            tp_exch = tp_order_map.get(key)
            if tp_exch:
                try:
                    tp_px_f = float(tp_exch["triggerPx"])
                    tp_roe_badge = _sl_roe(tp_px_f)
                except Exception:
                    tp_roe_badge = ""
                tp_str = (
                    f'<span class="profit">🎯 {tp_exch["triggerPx"]}</span>{tp_roe_badge}'
                    f'<br><span class="dim" style="font-size:11px">price {tp_exch["cond"]} {tp_exch["triggerPx"]}</span>'
                )
            elif tp_map.get(key):
                tp_px_f = tp_map[key]
                tp_roe_badge = _sl_roe(tp_px_f)
                tp_str = f'<span class="profit">{tp_px_f:.4f}</span>{tp_roe_badge}'
            else:
                tp_str = '<span class="dim">—</span>'

            pos_rows += f"""
            <tr>
              <td class="coin">{lp.coin}</td>
              <td class="{side_cls}">{side_arrow}</td>
              <td>
                <span class="tf-badge">{tf_str}</span><br>
                <span class="dim" style="font-size:10px" title="{src_str}">{src_emoji} {src_str}</span>
              </td>
              <td>{abs(lp.szi):.6f}</td>
              <td>{entry}</td>
              <td>{_fmt_pct(lp.pnl_pct)}</td>
              <td>{upnl}</td>
              <td>${lp.notional:,.2f}</td>
              <td>{lp.leverage}x</td>
              <td>{sl_str}</td>
              <td>{tp_str}</td>
              <td>{liq}</td>
              <td>{ema_str}</td>
              <td>{adx_str}</td>
            </tr>"""

    for sp in spot_pos:
        coin = str(sp.get("coin") or "MKTS")
        size = float(sp.get("szi") or 0)
        entry_px = sp.get("entry_px")
        mark_px = sp.get("mark_px")
        pnl_pct = float(sp.get("pnl_pct") or 0)
        unrealized = sp.get("unrealized_pnl")
        notional = float(sp.get("notional") or 0)
        entry = f"{float(entry_px):.4f}" if entry_px else "—"
        mark = f"{float(mark_px):.4f}" if mark_px else "—"
        upnl = f"{float(unrealized):+.4f}" if unrealized is not None else "—"
        pos_rows += f"""
            <tr>
              <td class="coin">{coin}</td>
              <td class="neutral">◆ MKTS</td>
              <td>
                <span class="tf-badge">SPOT</span><br>
                <span class="dim" style="font-size:10px" title="MKTS spot wallet">MKTS</span>
              </td>
              <td>{size:.6f}</td>
              <td>{entry}</td>
              <td>{_fmt_pct(pnl_pct)}</td>
              <td>{upnl}</td>
              <td>${notional:,.2f}</td>
              <td>1x</td>
              <td><span class="dim">—</span></td>
              <td><span class="dim">—</span></td>
              <td><span class="dim">—</span></td>
              <td><span class="neutral">MARK={mark}</span></td>
              <td><span class="dim">wallet</span></td>
            </tr>"""

    if not pos_rows:
        pos_rows = '<tr><td colspan="14" class="empty">No open positions</td></tr>'

    # ── MTF gate summary ──
    gate = getattr(state, "last_gate_result", {}) or {}
    raw_score = getattr(state, "last_mtf_score", None)
    raw_agree = getattr(state, "last_agreement_ratio", None)

    score_str = f"{raw_score:+.1f}" if raw_score is not None else "—"
    score_cls = ("profit" if (raw_score or 0) >= 0 else "loss") if raw_score is not None else "dim"
    agree_pct = f"{raw_agree*100:.0f}%" if raw_agree is not None else "—"
    agree_cls = ("profit" if (raw_agree or 0) >= 0.6 else "loss") if raw_agree is not None else "dim"
    gate_reason = gate.get("reason", "—")
    gate_passed = gate.get("passed")
    gate_cls  = "profit" if gate_passed is True else "loss" if gate_passed is False else "dim"
    gate_icon = "✅" if gate_passed is True else "❌" if gate_passed is False else "⏳"

    # ── BTC EMA auto-direction block ──

    # ── active SL / TP / rules rows ──
    rule_rows = ""
    for ps in state.get_active_positions():
        side_arrow = "▲" if ps.side == "long" else "▼"
        sl_str = f"@ {ps.sl_trigger_px:.4f}" if ps.sl_trigger_px else "pending"
        tp_str = f"@ {ps.tp_trigger_px:.4f}" if ps.tp_trigger_px else "—"
        status_map = {"open": "status-open", "pending_fill": "status-pending", "closing": "status-closing"}
        st_cls = status_map.get(ps.status, "dim")
        rule_rows += f"""
        <tr>
          <td class="coin">{ps.coin} {side_arrow}</td>
          <td>🛑 SL {sl_str}</td>
          <td>🎯 TP {tp_str}</td>
          <td class="{st_cls}">{ps.status.upper()}</td>
        </tr>"""
    if not rule_rows:
        rule_rows = '<tr><td colspan="4" class="empty">No active SL/TP</td></tr>'

    # ── open orders rows ──
    raw_orders = getattr(state, "open_orders", []) or []
    order_rows = ""
    for o in raw_orders:
        coin_raw   = str(o.get("coin") or "")
        coin_disp  = f"{coin_raw}-PERP" if not coin_raw.endswith("-PERP") else coin_raw
        side_code  = str(o.get("side") or "").upper()
        is_buy     = side_code in ("B", "BUY")
        side_html  = (
            '<span class="side-long">▲ BUY</span>'  if is_buy
            else '<span class="side-short">▼ SELL</span>'
        )
        sz         = o.get("sz") or o.get("origSz") or "—"
        limit_px   = o.get("limitPx") or o.get("limit_px") or "—"
        oid        = o.get("oid") or "—"
        ro         = o.get("reduceOnly") or o.get("reduce_only") or False
        ro_tag     = '<span class="neutral">SL/TP</span>' if ro else '<span class="dim">entry</span>'
        # order type label
        ot = o.get("orderType") or {}
        if isinstance(ot, dict):
            if "trigger" in ot:
                tp_sl = str(ot["trigger"].get("tpsl", "")).upper()
                trig_px = ot["trigger"].get("triggerPx", "")
                ot_label = f'<span class="neutral">TRIGGER {tp_sl} @ {trig_px}</span>'
            elif "limit" in ot:
                tif = str(ot["limit"].get("tif", "")).upper()
                ot_label = f'<span class="dim">LIMIT {tif}</span>'
            else:
                ot_label = '<span class="dim">—</span>'
        else:
            ot_label = f'<span class="dim">{str(ot)}</span>'

        order_rows += f"""
        <tr>
          <td class="coin">{coin_disp}</td>
          <td>{side_html}</td>
          <td>{sz}</td>
          <td class="accent">{limit_px}</td>
          <td>{ot_label}</td>
          <td>{ro_tag}</td>
          <td class="dim">{oid}</td>
        </tr>"""
    if not order_rows:
        order_rows = '<tr><td colspan="7" class="empty">No open orders</td></tr>'

    # ── recent signals rows ──
    sig_rows = ""
    recent_signals = state.get_recent_signals(25) if hasattr(state, "get_recent_signals") else []
    for s in reversed(recent_signals):
        action        = s.get("action", "")
        label, a_cls  = _ACTION_META.get(action, (action.upper(), "dim"))
        coin_pair     = s.get("coinPair", "")
        sig_type      = s.get("signalType", "")
        tf_val        = s.get("resolution", "")
        indicator_val = s.get("indicatorType", "")
        side_val      = s.get("side", "")
        side_html     = (
            '<span class="side-long">▲ LONG</span>'  if side_val == "long"
            else '<span class="side-short">▼ SHORT</span>' if side_val == "short"
            else '<span class="dim">—</span>'
        )
        # ── FIB signal special rendering ──
        sig_type_upper = sig_type.upper()
        is_fib = sig_type_upper.startswith("FIB")
        if is_fib:
            fib_level = "0.382" if "BUY" in sig_type_upper else "0.618" if "SELL" in sig_type_upper else ""
            fib_label = "GOLDEN ZONE"
            fib_dir   = "BUY" if "BUY" in sig_type_upper else "SELL" if "SELL" in sig_type_upper else ""
            fib_dir_html = (
                f'<span class="fib-dir-buy">{fib_dir}</span>' if fib_dir == "BUY"
                else f'<span class="fib-dir-sell">{fib_dir}</span>' if fib_dir == "SELL"
                else ""
            )
            sig_type_html = (
                f'<span class="fib-badge">🟡 FIB {fib_level}</span>'
                f'<span class="fib-zone-label">{fib_label}</span>'
                f' {fib_dir_html}'
            )
            row_style = ' style="background:rgba(255,209,102,0.04);"'
        else:
            sig_type_html = f'<span class="accent">{sig_type}</span>'
            row_style = ""
        sig_rows += f"""
        <tr{row_style}>
          <td class="log-ts dim">{_ts(s['ts'])}</td>
          <td class="{a_cls} bold">{label}</td>
          <td class="coin">{coin_pair}</td>
          <td>{side_html}</td>
          <td><span class="tf-badge">{tf_val}</span></td>
          <td>{sig_type_html}</td>
          <td class="dim">{indicator_val}</td>
        </tr>"""
    if not sig_rows:
        sig_rows = '<tr><td colspan="7" class="empty">No signals received yet…</td></tr>'

    # ── log rows ──
    log_rows = ""
    for entry in reversed(state.get_recent_logs(25)):
        event   = entry["event"]
        icon    = _EVENT_ICONS.get(event, "ℹ️")
        msg     = entry["message"].replace("<", "&lt;").replace(">", "&gt;")
        evt_cls = (
            "profit"  if "success" in event or "filled" in event
            else "loss"    if "error" in event
            else "neutral" if "attempt" in event or "pending" in event
            else "accent"  if "signal" in event
            else "dim"
        )
        log_rows += f"""
        <tr>
          <td class="log-ts dim">{_ts(entry['ts'])}</td>
          <td class="{evt_cls} log-event">{icon} {event.upper()}</td>
          <td class="log-msg dim">{msg}</td>
        </tr>"""
    if not log_rows:
        log_rows = '<tr><td colspan="3" class="empty">Waiting for events…</td></tr>'

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>⚡ Hyperliquid Bot</title>
  <style>
    :root {{
      --bg:      #070b12;
      --bg2:     #0f1724;
      --bg3:     #141f31;
      --border:  #243752;
      --green:   #31f58c;
      --green2:  #2fd7a2;
      --red:     #ff5c7a;
      --yellow:  #ffd166;
      --cyan:    #47c9ff;
      --dim:     #7e92b3;
      --text:    #d9e6ff;
    }}
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      background:
        radial-gradient(1200px 400px at 10% -10%, #16345a66, transparent 60%),
        radial-gradient(900px 500px at 110% 10%, #163a2f55, transparent 55%),
        var(--bg);
      color: var(--text);
      font-family: 'Courier New', 'Lucida Console', monospace;
      font-size: 13px;
      padding: 12px;
    }}
    /* ── header ── */
    .header {{
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px 16px;
      margin-bottom: 12px;
      background: linear-gradient(135deg, #122037 0%, #101a2b 100%);
      box-shadow: 0 14px 40px #00000055;
      display: flex;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
    }}
    .header-title {{ color: var(--green); font-size: 18px; font-weight: bold; letter-spacing: 2px; }}
    .header-status {{ color: var(--cyan); }}
    .dot-green {{ color: var(--green); font-size: 16px; }}
    .dot-red   {{ color: var(--red);   font-size: 16px; }}
    .tag-dry     {{ color: var(--yellow); border: 1px solid var(--yellow); padding: 1px 6px; border-radius: 3px; }}
    .tag-inverse {{ color: var(--red);    border: 1px solid var(--red);    padding: 1px 6px; border-radius: 3px; font-weight: bold; }}
    .header-time {{ color: var(--dim); margin-left: auto; }}
    .refresh-note {{ color: var(--dim); font-size: 11px; }}
    .header-sig   {{ color: var(--dim); font-size: 11px; }}
    /* ── grid ── */
    .grid-2 {{ display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px; }}
    .grid-3 {{ display: grid; grid-template-columns: 2fr 1fr 1fr; gap: 12px; margin-bottom: 12px; }}
    .liq-visual-grid {{ display: grid; grid-template-columns: 1fr; gap: 10px; margin-bottom: 12px; }}
    .liq-heatmap-panel {{ padding: 10px; }}
    .liq-heatmap-canvas {{ height: clamp(520px, 72vh, 860px); background:#000; position:relative; overflow:hidden; border-radius:4px; }}
    .liq-heatmap-canvas:fullscreen {{ width: 100vw; height: 100vh; border-radius: 0; }}
    @media (max-width: 900px) {{
      .grid-2, .grid-3, .liq-visual-grid {{ grid-template-columns: 1fr; }}
      .liq-heatmap-canvas {{ height: 68vh; min-height: 460px; }}
    }}
    /* ── panels ── */
    .panel {{
      background: #0a0e14;
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 8px 24px #00000060;
    }}
    .panel-title {{
      background: linear-gradient(90deg, #132440 0%, #132a3d 55%, #133228 100%);
      color: var(--green2);
      font-weight: bold;
      padding: 6px 12px;
      border-bottom: 1px solid var(--border);
      letter-spacing: 1px;
      font-size: 11px;
    }}
    .panel-body {{ padding: 8px 0; }}
    /* ── tables ── */
    table {{ width: 100%; border-collapse: collapse; }}
    th {{
      color: var(--green2);
      font-size: 11px;
      padding: 4px 10px;
      text-align: left;
      border-bottom: 1px solid var(--border);
      letter-spacing: 1px;
    }}
    td {{ padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,0.03); }}
    tr:last-child td {{ border-bottom: none; }}
    tr:hover td {{ background: rgba(255,256,255,0.02); }}
    /* ── account kv ── */
    .kv-table td:first-child {{ color: var(--dim); width: 120px; }}
    .kv-table td:last-child  {{ text-align: right; font-weight: bold; }}
    /* ── colours ── */
    .profit  {{ color: var(--green); }}
    .loss    {{ color: var(--red);   }}
    .neutral {{ color: var(--yellow); }}
    .accent  {{ color: var(--cyan);  }}
    .dim     {{ color: var(--dim);   }}
    .coin    {{ color: var(--cyan); font-weight: bold; }}
    .side-long  {{ color: var(--green); font-weight: bold; }}
    .side-short {{ color: var(--red);   font-weight: bold; }}
    .sl {{ color: var(--yellow); }}
    .empty {{ text-align: center; color: var(--dim); padding: 16px; }}
    .tf-badge {{
      background: #14243b;
      border: 1px solid var(--border);
      color: var(--cyan);
      padding: 1px 6px;
      border-radius: 3px;
      font-size: 11px;
    }}
    .fib-badge {{
      display: inline-block;
      background: rgba(255,209,102,0.15);
      border: 1px solid #ffd166;
      color: #ffd166;
      padding: 1px 7px;
      border-radius: 3px;
      font-size: 12px;
      font-weight: bold;
      letter-spacing: 0.5px;
      margin-right: 4px;
    }}
    .fib-zone-label {{
      font-size: 10px;
      color: #b89232;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-right: 4px;
    }}
    .fib-dir-buy  {{ color: var(--green); font-weight: bold; font-size: 11px; }}
    .fib-dir-sell {{ color: var(--red);   font-weight: bold; font-size: 11px; }}
    .log-ts    {{ width: 60px; white-space: nowrap; }}
    .log-event {{ white-space: nowrap; width: 200px; }}
    .log-msg   {{ font-size: 12px; word-break: break-all; }}
    .bold      {{ font-weight: bold; }}
    .status-open    {{ color: var(--green);  }}
    .status-pending {{ color: var(--yellow); }}
    .status-closing {{ color: var(--red);    }}

    /* ── Magnet Monitor UI ── */
    .hm-btn {{
      background: #14243b;
      border: 1px solid var(--border);
      color: var(--dim);
      padding: 5px 12px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 11px;
      transition: all 0.2s;
      font-family: inherit;
    }}
    .hm-btn:hover {{ border-color: var(--cyan); color: var(--cyan); background: #1a2f4d; }}
    .hm-btn.active {{ background: var(--cyan); color: #000; border-color: var(--cyan); font-weight: bold; }}
    .hm-stat {{
      background: rgba(0,0,0,0.2);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px;
    }}
    .hm-stat .dim {{ margin-bottom: 4px; border-bottom: 1px solid rgba(255,255,255,0.05); padding-bottom: 4px; }}
    /* ── account big numbers ── */
    .big-num {{ font-size: 22px; font-weight: bold; color: var(--green); }}
    .account-grid {{ display: grid; grid-template-columns: 1fr 1fr; gap: 2px; padding: 8px 12px; }}
    .account-item {{ padding: 6px 0; }}
    .account-item .label {{ color: var(--dim); font-size: 11px; letter-spacing: 1px; }}
    .account-item .value {{ font-size: 16px; font-weight: bold; }}
    /* ── animations ── */
    @keyframes radar-sweep {{
      from {{ transform: rotate(0deg); }}
      to   {{ transform: rotate(360deg); }}
    }}
    @keyframes blip-fade {{
      0%   {{ opacity: 1; transform: scale(1); }}
      100% {{ opacity: 0; transform: scale(2.5); }}
    }}
    @keyframes pulse-ring {{
      0%   {{ transform: scale(0.9); opacity: 0.8; }}
      50%  {{ transform: scale(1.05); opacity: 1; }}
      100% {{ transform: scale(0.9); opacity: 0.8; }}
    }}
    @keyframes live-blink {{
      0%, 100% {{ opacity: 1; }}
      50%       {{ opacity: 0.3; }}
    }}
    .live-pulse {{ animation: live-blink 1.8s ease-in-out infinite; }}
    @keyframes stat-pop {{
      0%   {{ opacity: 0; transform: scale(0.7) translateY(6px); }}
      70%  {{ transform: scale(1.08) translateY(-1px); }}
      100% {{ opacity: 1; transform: scale(1) translateY(0); }}
    }}
    @keyframes wr-draw {{
      from {{ stroke-dashoffset: 283; }}
    }}
    .stat-tile {{
      background: linear-gradient(135deg, #111a2b 0%, #102338 100%);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 14px;
      text-align: center;
      position: relative;
      overflow: hidden;
    }}
    .stat-tile::after {{
      content: '';
      position: absolute;
      inset: 0;
      border-radius: 8px;
      background: linear-gradient(135deg, rgba(0,255,65,.04) 0%, transparent 60%);
      pointer-events: none;
    }}
    .stat-tile .tile-label {{
      font-size: 9px;
      letter-spacing: 2px;
      color: var(--dim);
      margin-bottom: 4px;
    }}
    .stat-tile .tile-value {{
      font-size: 22px;
      font-weight: bold;
      line-height: 1;
      animation: stat-pop .5s cubic-bezier(.34,1.56,.64,1) both;
    }}
    .stat-row {{
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      padding: 10px 12px 12px;
    }}
    .wr-ring {{ display: block; margin: 0 auto 2px; }}
    .hm-btn {{
      background:#14243b;
      color:var(--cyan);
      border:1px solid var(--border);
      border-radius:8px;
      padding:4px 8px;
      font-size:11px;
      cursor:pointer;
    }}
    .hm-btn:hover {{ background:#1b3354; color:var(--green); }}
    .hm-input {{
      width:100%;
      margin-top:4px;
      background:#14243b;
      color:var(--text);
      border:1px solid var(--border);
      border-radius:4px;
      padding:6px 8px;
      font-family: inherit;
      font-size:12px;
    }}
    .hm-stat {{
      background:#132237;
      border:1px solid var(--border);
      border-radius:10px;
      padding:8px;
    }}
    .hm-bar {{
      width:100%;
      height:8px;
      background:#112033;
      border:1px solid #163016;
      border-radius:999px;
      overflow:hidden;
      margin-top:6px;
    }}
    .hm-bar-fill {{ height:100%; transition:width .25s ease; }}
    .hm-bar-down {{ background:linear-gradient(90deg, #8b1b1b, #ff3333); }}
    .hm-bar-up {{ background:linear-gradient(90deg, #0f5f23, #00ff41); }}
    .hm-link {{
      color:var(--cyan);
      border:1px solid var(--border);
      border-radius:4px;
      padding:2px 8px;
      text-decoration:none;
      font-size:11px;
      background:#14243b;
    }}
    .hm-link:hover {{ color:var(--green); border-color:var(--green2); }}
  </style>
</head>
<body>

<!-- HEADER -->
<div class="header">
  <span class="header-title">⚡ HYPERLIQUID BOT</span>
  <span class="header-status">{status}</span>
  {webhook_dot} WEBHOOK
  {dry_tag}
  {inv_tag}
  <span class="header-sig">📡 last signal: {last_sig_str}</span>
  <span class="header-time">{now_utc}</span>
  <span class="refresh-note">live scan on load</span>
</div>

<!-- SETTINGS -->
{f'<div class="panel" style="margin-bottom:12px"><div class="panel-title">⚙️ BOT SETTINGS</div>{settings_panel}</div>' if settings_panel else ''}

<!-- ROW 1: positions (wide) + account -->
<div class="grid-3">
  <!-- open positions -->
  <div class="panel" style="grid-column: span 2;">
    <div class="panel-title">OPEN POSITIONS ({position_count})</div>
    <div class="panel-body">
      <table>
        <thead>
          <tr>
            <th>PAIR</th><th>SIDE</th><th>TF</th><th>SIZE</th><th>ENTRY</th>
            <th>PnL %</th><th>Unreal PnL</th><th>NOTIONAL</th><th>LEV</th>
            <th>SL TRIGGER</th><th>TP TRIGGER</th><th>LIQ</th><th>EMA ENTRY</th><th>ADX ENTRY</th>
          </tr>
        </thead>
        <tbody>{pos_rows}</tbody>
      </table>
    </div>
  </div>

  <!-- account -->
  <div class="panel">
    <div class="panel-title">ACCOUNT</div>
    <div class="account-grid">
      <div class="account-item">
        <div class="label">BALANCE</div>
        <div class="value profit">${balance:,.2f}</div>
      </div>
      <div class="account-item">
        <div class="label">DEX VALUE</div>
        <div class="value neutral">${dex_value:,.2f}</div>
      </div>
      <div class="account-item">
        <div class="label">AVAILABLE</div>
        <div class="value accent">${available:,.2f}</div>
      </div>
      <div class="account-item">
        <div class="label">MARGIN USED</div>
        <div class="value neutral">${margin:,.2f}</div>
      </div>
      <div class="account-item">
        <div class="label">UNREAL PnL</div>
        <div class="value">{_fmt_usd(total_upnl)}</div>
      </div>
      <div class="account-item">
        <div class="label">POSITIONS</div>
        <div class="value accent">{position_count}</div>
      </div>
    </div>
    <div style="border-top:1px solid var(--border);margin:4px 0 0"></div>
    <div class="stat-row">
      <div class="stat-tile">
        <div class="tile-label">TRADES</div>
        <div class="tile-value accent" id="st-total">{_total_trades}</div>
      </div>
      <div class="stat-tile">
        <div class="tile-label">WINS</div>
        <div class="tile-value profit" id="st-wins">{_total_wins}</div>
      </div>
      <div class="stat-tile">
        <div class="tile-label">LOSSES</div>
        <div class="tile-value loss" id="st-losses">{_total_losses}</div>
      </div>
      <div class="stat-tile" style="position:relative">
        <div class="tile-label">WIN RATE</div>
        <svg class="wr-ring" width="52" height="52" viewBox="0 0 52 52">
          <circle cx="26" cy="26" r="22" fill="none" stroke="#1a1a1a" stroke-width="4"/>
          <circle cx="26" cy="26" r="22" fill="none"
            stroke="{'#00ff41' if _win_rate >= 50 else '#ff4444'}" stroke-width="4"
            stroke-linecap="round"
            stroke-dasharray="138.2"
            stroke-dashoffset="{138.2 * (1 - _win_rate / 100):.1f}"
            transform="rotate(-90 26 26)"
            style="animation:wr-draw .8s ease-out both"/>
          <text x="26" y="30" text-anchor="middle"
                font-size="11" font-weight="bold"
                fill="{'#00ff41' if _win_rate >= 50 else '#ff4444'}">{_win_rate:.0f}%</text>
        </svg>
      </div>
    </div>
  </div>
</div>

<!-- ACTIVE SL / TP -->
<div class="panel" style="margin-bottom:12px">
  <div class="panel-title">ACTIVE SL / TP</div>
  <div class="panel-body">
    <table>
      <thead><tr><th>PAIR</th><th>SL</th><th>TP</th><th>STATUS</th></tr></thead>
      <tbody>{rule_rows}</tbody>
    </table>
  </div>
</div>

{heatmap_panel}

<!-- ROW 3: RECENT SIGNALS -->
<div class="panel" style="margin-bottom:12px">
  <div class="panel-title">📡 RECENT SIGNALS — LIVE FEED (last 25)</div>
  <div class="panel-body">
    <table>
      <thead>
        <tr>
          <th>TIME</th>
          <th>ACTION</th>
          <th>TOKEN / PAIR</th>
          <th>SIDE</th>
          <th>TF</th>
          <th>SIGNAL TYPE</th>
          <th>INDICATOR</th>
        </tr>
      </thead>
      <tbody>{sig_rows}</tbody>
    </table>
  </div>
</div>


<!-- CLOSED POSITIONS -->
<div class="panel" style="margin-bottom:12px">
  <div class="panel-title">📋 CLOSED POSITIONS (last 30 · from DB){(lambda t: f' <span class="{"profit" if t >= 0 else "loss"}" style="font-size:13px;margin-left:12px">{"+" if t >= 0 else ""}{t:.4f} USDC</span>' if t is not None else "")(closed_pnl_total)}</div>
  <div class="panel-body">
    <table>
      <thead>
        <tr>
          <th>CLOSED</th><th>PAIR</th><th>SIDE</th><th>SRC / TF</th><th>EXIT PX</th>
          <th>SIZE</th><th>NET PnL (after fees)</th>
        </tr>
      </thead>
      <tbody>{closed_pos_rows}</tbody>
    </table>
  </div>
</div>

<!-- ROW 4: trade log -->
<div class="panel">
  <div class="panel-title">TRADE LOG (last 25)</div>
  <div class="panel-body">
    <table>
      <thead><tr><th>TIME</th><th>EVENT</th><th>MESSAGE</th></tr></thead>
      <tbody>{log_rows}</tbody>
    </table>
  </div>
</div>

<script>
(function(){{
  function countUp(el, target, dur) {{
    if (!el) return;
    var start = 0, step = target / (dur / 16);
    var t = setInterval(function() {{
      start = Math.min(start + step, target);
      el.textContent = Math.round(start);
      if (start >= target) clearInterval(t);
    }}, 16);
  }}
  countUp(document.getElementById('st-total'),  {_total_trades}, 600);
  countUp(document.getElementById('st-wins'),   {_total_wins},   600);
  countUp(document.getElementById('st-losses'), {_total_losses}, 600);
}})();
</script>
</body>
</html>"""
