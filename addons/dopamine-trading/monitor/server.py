#!/usr/bin/env python3
"""Read-only Hyperliquid public-address adapter for the archived dashboard UI."""
from __future__ import annotations

import argparse
import asyncio
import hmac
import json
import math
import os
import re
import signal
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

from aiohttp import ClientSession, ClientTimeout, WSMsgType, web

try:
    from .archive_dashboard import fetch_exchange_data, render_html
except ImportError:  # direct script execution
    from archive_dashboard import fetch_exchange_data, render_html


ADDRESS_RE = re.compile(r"^0x[0-9a-fA-F]{40}$")
MARKET_SYMBOLS = frozenset({
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "HYPEUSDT", "BNBUSDT",
    "XRPUSDT", "DOGEUSDT", "ADAUSDT", "SUIUSDT", "LINKUSDT",
})
MARKET_EXCHANGES = frozenset({"combined", "binance", "bybit"})
MARKET_TIMEFRAMES = frozenset({"45m", "1h", "4h", "12h", "24h", "7d"})
INFO_URL = "https://api.hyperliquid.xyz/info"
WS_URL = "wss://api.hyperliquid.xyz/ws"
COOKIE_NAME = "hl_monitor_session"
EVENT_FIELDS = (
    "ts", "event", "message", "coin", "side", "timeframe", "source",
    "signalType", "indicatorType", "status",
)


def finite_float(value: Any, default: float = 0.0) -> float:
    try:
        result = float(value or 0)
        return result if math.isfinite(result) else default
    except (TypeError, ValueError):
        return default


def optional_float(value: Any) -> float | None:
    if value in (None, ""):
        return None
    result = finite_float(value, float("nan"))
    return result if math.isfinite(result) else None


def validate_address(value: str) -> str:
    value = str(value or "").strip()
    if not ADDRESS_RE.fullmatch(value):
        raise ValueError("Hyperliquid address must match 0x followed by 40 hexadecimal characters")
    return value


def mask_address(value: str) -> str:
    return f"{value[:8]}…{value[-6:]}" if len(value) == 42 else "Unavailable"


def positions_from_state(account: dict[str, Any]) -> list[LivePosition]:
    positions: list[LivePosition] = []
    for wrapper in account.get("assetPositions", []) or []:
        position = wrapper.get("position", wrapper) if isinstance(wrapper, dict) else {}
        size = finite_float(position.get("szi"))
        if not size:
            continue
        coin = str(position.get("coin") or "").upper()
        if not coin.endswith("-PERP"):
            coin += "-PERP"
        leverage_raw = position.get("leverage") or {}
        leverage = int(finite_float(leverage_raw.get("value"), 1)) if isinstance(leverage_raw, dict) else 1
        positions.append(LivePosition(
            coin=coin, side="long" if size > 0 else "short", szi=size,
            pnl_pct=finite_float(position.get("returnOnEquity")) * 100,
            notional=abs(finite_float(position.get("positionValue"))),
            entry_px=optional_float(position.get("entryPx")),
            unrealized_pnl=optional_float(position.get("unrealizedPnl")),
            leverage=max(1, leverage), liq_px=optional_float(position.get("liquidationPx")),
        ))
    return positions


def flatten_all_dex_states(value: Any) -> list[tuple[str, dict[str, Any]]]:
    states = value.get("clearinghouseStates", value) if isinstance(value, dict) else value
    if isinstance(states, list):
        return [
            (str(entry[0] or ""), entry[1]) for entry in states
            if isinstance(entry, list) and len(entry) >= 2 and isinstance(entry[1], dict)
        ]
    if isinstance(states, dict):
        return [(str(dex), state) for dex, state in states.items() if isinstance(state, dict)]
    return []


_REDACTIONS = (
    (re.compile(r"(?i)(private[_ -]?key|api[_ -]?key|secret|token|password|webhook)[\s:=]+[^\s,;]+"), r"\1=[REDACTED]"),
    (re.compile(r"\b0x[0-9a-fA-F]{64}\b"), "[REDACTED_PRIVATE_KEY]"),
    (re.compile(r"(?i)https://api\.telegram\.org/bot[^/\s]+"), "https://api.telegram.org/bot[REDACTED]"),
)


def redact(value: Any) -> str:
    text = str(value or "")
    for pattern, replacement in _REDACTIONS:
        text = pattern.sub(replacement, text)
    return text[:4000]


class EventJournal:
    def __init__(self, path: Path, max_bytes: int = 5 * 1024 * 1024, rotations: int = 3) -> None:
        self.path = path
        self.max_bytes = max_bytes
        self.rotations = rotations
        path.parent.mkdir(parents=True, exist_ok=True)
        os.chmod(path.parent, 0o700)

    def _rotate(self) -> None:
        if not self.path.exists() or self.path.stat().st_size < self.max_bytes:
            return
        oldest = self.path.with_name(f"{self.path.name}.{self.rotations}")
        if oldest.exists():
            oldest.unlink()
        for index in range(self.rotations - 1, 0, -1):
            source = self.path.with_name(f"{self.path.name}.{index}")
            if source.exists():
                source.replace(self.path.with_name(f"{self.path.name}.{index + 1}"))
        self.path.replace(self.path.with_name(f"{self.path.name}.1"))

    def append(self, event: str, message: str, **metadata: Any) -> dict[str, Any]:
        self._rotate()
        record = {key: "" for key in EVENT_FIELDS}
        record.update({"ts": time.time(), "event": redact(event), "message": redact(message)})
        for key in EVENT_FIELDS:
            if key in metadata:
                record[key] = redact(metadata[key])
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, separators=(",", ":"), ensure_ascii=False) + "\n")
        os.chmod(self.path, 0o600)
        return record


@dataclass
class LivePosition:
    coin: str
    side: str
    szi: float
    pnl_pct: float
    notional: float
    entry_px: float | None = None
    unrealized_pnl: float | None = None
    leverage: int = 1
    liq_px: float | None = None


@dataclass
class PositionView:
    position_key: str
    coin: str
    side: str
    status: str = "open"
    opened_at: float = 0.0
    closed_at: float = 0.0
    close_attempt_at: float = 0.0
    signal: dict[str, Any] = field(default_factory=dict)
    leverage: dict[str, Any] = field(default_factory=dict)
    entry_price: float | None = None
    size: float | None = None
    sl_trigger_px: float | None = None
    tp_trigger_px: float | None = None
    realized_pnl_pct: float | None = None


class DashboardConfig:
    """The exact small config surface consumed by archive_dashboard.py."""

    def __init__(self, config_path: Path, rules_path: Path) -> None:
        self.config_path = config_path
        try:
            self.data = json.loads(config_path.read_text(encoding="utf-8"))
        except Exception:
            self.data = {}
        try:
            rules_root = json.loads(rules_path.read_text(encoding="utf-8"))
            self.rules = rules_root.get("rules", []) if isinstance(rules_root, dict) else []
        except Exception:
            self.rules = []

    def get(self, *keys: str, default: Any = None) -> Any:
        node: Any = self.data
        for key in keys:
            if not isinstance(node, dict) or key not in node:
                return default
            node = node[key]
        return node

    @property
    def dry_run(self) -> bool: return bool(self.data.get("dryRun", False))
    @property
    def inverse_mode(self) -> bool: return bool(self.data.get("inverseMode", False))
    @property
    def initial_tp_enabled(self) -> bool: return bool(self.get("initialTpConfig", "enabled", default=False))
    @property
    def webhook_enabled(self) -> bool: return bool(self.get("webhook", "enabled", default=False))
    @property
    def signal_direction(self) -> str: return str(self.get("signalSource", "filters", "direction", default="all"))
    @property
    def allowed_resolutions(self) -> list[str]: return self.get("signalSource", "filters", "allowedResolutions", default=[]) or []
    @property
    def allowed_pairs(self) -> list[str]: return self.get("signalSource", "filters", "allowedPairs", default=[]) or []
    @property
    def excluded_pairs(self) -> list[str]: return self.get("signalSource", "filters", "excludedPairs", default=[]) or []
    @property
    def flip_cooldown_ms(self) -> int: return int(self.get("runtime", "flipCooldownMs", default=0) or 0)
    @property
    def signal_dedup_ttl_ms(self) -> int: return int(self.get("runtime", "signalDedupTtlMs", default=0) or 0)
    @property
    def entry_mode(self) -> str: return str(self.get("execution", "entryMode", default="Unavailable"))
    @property
    def max_leverage(self) -> int: return int(self.get("risk", "maxLeverage", default=0) or 0)
    @property
    def min_order_usd(self) -> float: return finite_float(self.get("risk", "minOrderUsd"))
    @property
    def default_amount_usd(self) -> float: return finite_float(self.get("risk", "defaultAmountUsd"))
    @property
    def allocation_pct(self) -> float: return finite_float(self.get("risk", "allocationPctOfAvailable"))
    @property
    def default_initial_sl_pnl(self) -> float: return finite_float(self.get("risk", "defaultInitialSlPnl"))
    @property
    def leverage_mode(self) -> str: return str(self.get("risk", "leverageMode", default="Unavailable"))


class MonitorState:
    def __init__(self, address: str, config: DashboardConfig, journal: EventJournal) -> None:
        self.address = address
        self.config = config
        self.journal = journal
        self.live_positions: list[LivePosition] = []
        self.spot_positions: list[dict[str, Any]] = []
        self.open_orders: list[dict[str, Any]] = []
        self.account_info: dict[str, Any] = {}
        self.account_mode = ""
        self.hl_closed_trades: list[dict[str, Any]] = []
        self.log_entries: list[dict[str, Any]] = []
        self.recent_signals: list[dict[str, Any]] = []
        self.local_positions: list[PositionView] = []
        self.closed_positions: list[PositionView] = []
        self.balance_history: list[tuple[float, float]] = []
        self.last_signal_at = 0.0
        self.last_gate_result: dict[str, Any] = {}
        self.last_mtf_score = None
        self.last_agreement_ratio = None
        self.btc_ema_direction = None
        self.btc_ema_value = None
        self.btc_ema_price = None
        self.btc_ema_period = None
        self.btc_ema_interval = None
        self.btc_flip_ts_ms = 0.0
        self._dry_run = config.dry_run
        self.last_http_at = 0.0
        self.last_stream_at = 0.0
        self.last_error = ""
        self.version = 0
        self._queues: set[asyncio.Queue] = set()

    @property
    def bot_status(self) -> str:
        latest = max(self.last_http_at, self.last_stream_at)
        if not latest:
            return "starting"
        return "live" if time.time() - latest <= 45 else "stale"

    @property
    def coin_stats_alltime(self) -> list[dict[str, Any]]:
        stats: dict[str, dict[str, Any]] = {}
        for fill in self.hl_closed_trades:
            coin = str(fill.get("coin") or "?")
            net = finite_float(fill.get("closedPnl")) - finite_float(fill.get("fee"))
            row = stats.setdefault(coin, {"coin": coin, "trades": 0, "wins": 0, "losses": 0, "total_pnl": 0.0})
            row["trades"] += 1
            row["wins" if net > 0 else "losses"] += 1
            row["total_pnl"] += net
        return sorted(stats.values(), key=lambda row: (-row["trades"], row["coin"]))

    def get_active_positions(self) -> list[PositionView]:
        by_key = {position.position_key: position for position in self.local_positions}
        for live in self.live_positions:
            key = f"{live.coin}:{live.side}"
            if key not in by_key:
                by_key[key] = PositionView(
                    position_key=key, coin=live.coin, side=live.side,
                    signal={"_source": "Unavailable", "resolution": "Unavailable"},
                    leverage={"applied": live.leverage}, entry_price=live.entry_px,
                    size=abs(live.szi),
                )
        live_keys = {f"{live.coin}:{live.side}" for live in self.live_positions}
        return [value for key, value in by_key.items() if key in live_keys or value.status in {"pending_fill", "closing"}]

    def get_closed_positions(self, n: int = 30) -> list[PositionView]:
        return sorted(self.closed_positions, key=lambda p: p.closed_at or p.opened_at, reverse=True)[:n]

    def get_recent_logs(self, n: int = 25) -> list[dict[str, Any]]:
        return self.log_entries[-n:]

    def get_recent_signals(self, n: int = 25) -> list[dict[str, Any]]:
        return self.recent_signals[-n:]

    def emit(self, event: str, message: str, **metadata: Any) -> None:
        record = self.journal.append(event, message, **metadata)
        self.log_entries.append({"ts": record["ts"], "event": record["event"], "message": record["message"]})
        self.log_entries = self.log_entries[-200:]
        self.version += 1
        payload = {"type": "event", "version": self.version, "data": record}
        for queue in tuple(self._queues):
            if queue.full():
                try: queue.get_nowait()
                except asyncio.QueueEmpty: pass
            queue.put_nowait(payload)

    def subscribe(self) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue(maxsize=20)
        self._queues.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue) -> None:
        self._queues.discard(queue)

    def load_local_context(self) -> None:
        cfg = self.config.data
        runtime = cfg.get("runtime", {}) if isinstance(cfg.get("runtime"), dict) else {}
        config_dir = self.config.config_path.parent
        state_path = resolve_from(config_dir, runtime.get("stateFile", "./positions-state.json"))
        log_path = resolve_from(config_dir, runtime.get("logFile", "../service.log"))
        signal_path = resolve_from(config_dir, (cfg.get("signalSource") or {}).get("jsonlPath", "./mcp-signals.jsonl"))
        self.local_positions, self.closed_positions = load_local_positions(state_path)
        local_logs = load_local_logs(log_path)
        monitor_logs = [row for row in self.log_entries if row.get("event", "").startswith("monitor")]
        self.log_entries = (local_logs + monitor_logs)[-200:]
        self.recent_signals = load_local_signals(signal_path)
        if self.recent_signals:
            self.last_signal_at = max(finite_float(row.get("ts")) for row in self.recent_signals)

    def snapshot(self) -> dict[str, Any]:
        return {
            "status": self.bot_status, "address": mask_address(self.address),
            "readOnly": True, "version": self.version,
            "lastHttpAt": self.last_http_at, "lastStreamAt": self.last_stream_at,
            "stale": self.bot_status != "live", "lastError": redact(self.last_error),
            "account": self.account_info,
            "accountMode": self.account_mode or "Unavailable",
            "positions": [vars(position) for position in self.live_positions],
            "openOrders": self.open_orders, "recentClosedFills": self.hl_closed_trades[:30],
        }


def resolve_from(base: Path, value: str) -> Path:
    path = Path(str(value or ""))
    return path if path.is_absolute() else (base / path).resolve()


def load_local_positions(path: Path) -> tuple[list[PositionView], list[PositionView]]:
    try:
        root = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return [], []
    raw_positions = root.get("positions", {}) if isinstance(root, dict) else {}
    values = raw_positions.values() if isinstance(raw_positions, dict) else raw_positions if isinstance(raw_positions, list) else []
    active: list[PositionView] = []
    closed: list[PositionView] = []
    for raw in values:
        if not isinstance(raw, dict):
            continue
        coin = str(raw.get("coin") or "").upper()
        if coin and not coin.endswith("-PERP"):
            coin += "-PERP"
        side = str(raw.get("side") or "").lower()
        if not coin or side not in {"long", "short"}:
            continue
        key = str(raw.get("positionKey") or f"{coin}:{side}")
        if not key.startswith(coin):
            key = f"{coin}:{side}"
        leverage = raw.get("leverage") if isinstance(raw.get("leverage"), dict) else {}
        view = PositionView(
            position_key=key, coin=coin, side=side,
            status=str(raw.get("status") or "open"),
            opened_at=finite_float(raw.get("openedAt")),
            closed_at=finite_float(raw.get("closedAt")),
            close_attempt_at=finite_float(raw.get("closeAttemptAt")),
            signal=raw.get("signal") if isinstance(raw.get("signal"), dict) else {},
            leverage=leverage,
            entry_price=optional_float(raw.get("entryPrice") or raw.get("entryPx")),
            size=optional_float(raw.get("size") or raw.get("szi")),
            sl_trigger_px=optional_float(raw.get("slTriggerPx") or raw.get("lastSlTriggerPx")),
            tp_trigger_px=optional_float(raw.get("tpTriggerPx")),
            realized_pnl_pct=optional_float(raw.get("realizedPnlPct")),
        )
        (closed if view.status == "closed" else active).append(view)
    return active, closed


def load_local_logs(path: Path) -> list[dict[str, Any]]:
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()[-200:]
    except Exception:
        return []
    rows = []
    for line in lines:
        match = re.match(r"^(\d{4}-\d\d-\d\dT[^\s]+)\s+(.*)$", line)
        message = match.group(2) if match else line
        timestamp = time.time()
        if match:
            try: timestamp = datetime.fromisoformat(match.group(1).replace("Z", "+00:00")).timestamp()
            except Exception: pass
        lowered = message.lower()
        event = "open_error" if "error" in lowered else "signal_received" if "signal" in lowered else "monitor_snapshot"
        rows.append({"ts": timestamp, "event": event, "message": redact(message)})
    return rows


def load_local_signals(path: Path) -> list[dict[str, Any]]:
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()[-50:]
    except Exception:
        return []
    rows = []
    for line in lines:
        try: raw = json.loads(line)
        except Exception: continue
        if not isinstance(raw, dict): continue
        signal_data = raw.get("signal") if isinstance(raw.get("signal"), dict) else raw
        rows.append({
            "ts": finite_float(raw.get("ts") or raw.get("timestamp") or time.time()),
            "coinPair": redact(signal_data.get("coinPair", "")),
            "signalType": redact(signal_data.get("signalType", "")),
            "resolution": redact(signal_data.get("resolution", "")),
            "indicatorType": redact(signal_data.get("indicatorType", "")),
            "side": redact(signal_data.get("side", "")), "action": "unknown",
        })
    return rows


class PublicAccountMonitor:
    def __init__(self, state: MonitorState) -> None:
        self.state = state
        self.session: ClientSession | None = None
        self.refresh_lock = asyncio.Lock()
        self.last_ws_refresh = 0.0

    async def start(self) -> None:
        self.session = ClientSession(timeout=ClientTimeout(total=12))
        await self.refresh_http()

    async def close(self) -> None:
        if self.session:
            await self.session.close()

    async def post_info(self, payload: dict[str, Any]) -> Any:
        assert self.session is not None
        async with self.session.post(INFO_URL, json=payload) as response:
            body = await response.text()
            if response.status != 200:
                raise RuntimeError(f"Hyperliquid Info API returned HTTP {response.status}")
            try: return json.loads(body)
            except json.JSONDecodeError as exc: raise RuntimeError("Hyperliquid Info API returned invalid JSON") from exc

    async def refresh_http(self) -> None:
        if self.refresh_lock.locked():
            return
        async with self.refresh_lock:
            try:
                account_task = self.post_info({"type": "clearinghouseState", "user": self.state.address})
                spot_task = self.post_info({"type": "spotClearinghouseState", "user": self.state.address})
                orders_task = self.post_info({"type": "frontendOpenOrders", "user": self.state.address})
                fills_task = self.post_info({"type": "userFills", "user": self.state.address})
                mode_task = self.post_info({"type": "userAbstraction", "user": self.state.address})
                spot_meta_task = self.post_info({"type": "spotMetaAndAssetCtxs"})
                account, spot, orders, fills, account_mode, spot_meta = await asyncio.gather(
                    account_task, spot_task, orders_task, fills_task, mode_task, spot_meta_task,
                    return_exceptions=True,
                )
                if isinstance(account, Exception):
                    raise account
                self.apply_account(
                    account if isinstance(account, dict) else {},
                    spot if isinstance(spot, dict) else {},
                    None if isinstance(account_mode, Exception) else account_mode,
                    spot_meta if isinstance(spot_meta, list) else None,
                )
                if isinstance(orders, Exception):
                    try: orders = await self.post_info({"type": "openOrders", "user": self.state.address})
                    except Exception: orders = []
                self.state.open_orders = orders if isinstance(orders, list) else []
                close_fills = [
                    fill for fill in fills
                    if isinstance(fill, dict) and "Close" in str(fill.get("dir", ""))
                ] if isinstance(fills, list) else []
                self.state.hl_closed_trades = sorted(
                    close_fills, key=lambda fill: finite_float(fill.get("time")), reverse=True,
                )
                self.state.last_http_at = time.time()
                self.state.last_error = ""
                self.state.load_local_context()
                self.state.emit(
                    "monitor_snapshot",
                    f"Read-only account snapshot refreshed ({len(self.state.live_positions)} positions)",
                    status="live", source="hyperliquid_info",
                )
            except Exception as exc:
                self.state.last_error = str(exc)
                self.state.emit(
                    "monitor_error", f"Hyperliquid refresh failed: {exc}",
                    status="stale", source="hyperliquid_info",
                )

    def apply_account(
        self, account: dict[str, Any], spot: dict[str, Any],
        account_mode: Any = None, spot_meta: list[Any] | None = None,
    ) -> None:
        positions = positions_from_state(account)
        margin = account.get("marginSummary") or account.get("crossMarginSummary") or {}
        spot_usdc = 0.0
        spot_prices = self.spot_prices(spot_meta)
        spot_positions = []
        spot_non_usdc = 0.0
        for balance in spot.get("balances", []) or []:
            coin = str(balance.get("coin", "")).upper()
            total = finite_float(balance.get("total"))
            if coin == "USDC":
                spot_usdc = finite_float(balance.get("total"))
                continue
            if not coin or total <= 0:
                continue
            mark_price = finite_float(spot_prices.get(coin))
            notional = total * mark_price if mark_price > 0 else 0.0
            entry_notional = finite_float(balance.get("entryNtl"))
            unrealized = notional - entry_notional if notional > 0 and entry_notional > 0 else None
            spot_non_usdc += notional
            spot_positions.append({
                "coin": f"MKTS:{coin}", "side": "spot", "szi": total,
                "entry_px": entry_notional / total if entry_notional > 0 else None,
                "mark_px": mark_price or None,
                "pnl_pct": unrealized / entry_notional * 100 if unrealized is not None else 0.0,
                "unrealized_pnl": unrealized, "notional": notional, "source": "MKTS",
            })
        perp_value = finite_float(margin.get("accountValue"))
        if isinstance(account_mode, dict):
            mode = account_mode.get("mode") or account_mode.get("userAbstraction") or account_mode.get("accountMode") or ""
        else:
            mode = str(account_mode or "")
        self.state.account_mode = str(mode)
        unified = any(term in self.state.account_mode.lower() for term in ("unified", "portfolio"))
        normal_total = perp_value + spot_usdc + spot_non_usdc
        account_value = (spot_usdc + spot_non_usdc) if unified and (spot_usdc or spot_non_usdc) else normal_total
        self.state.live_positions = positions
        self.state.spot_positions = spot_positions
        self.state.account_info = {
            "withdrawable": finite_float(account.get("withdrawable")),
            "accountValue": account_value,
            "marginUsed": finite_float(margin.get("totalMarginUsed")),
            "perpAccountValue": perp_value, "dexAccountValue": 0.0,
            "spotAccountValue": spot_usdc + spot_non_usdc, "spotUsdcValue": spot_usdc,
            "spotNonUsdcValue": spot_non_usdc,
        }
        value = self.state.account_info["accountValue"]
        if value > 0 and (not self.state.balance_history or time.time() - self.state.balance_history[-1][0] >= 60):
            self.state.balance_history.append((time.time(), value))
            self.state.balance_history = self.state.balance_history[-1440:]

    @staticmethod
    def spot_prices(spot_meta: list[Any] | None) -> dict[str, float]:
        if not isinstance(spot_meta, list) or len(spot_meta) < 2:
            return {}
        meta, contexts = spot_meta[0], spot_meta[1]
        if not isinstance(meta, dict) or not isinstance(contexts, list):
            return {}
        tokens = {}
        for index, token in enumerate(meta.get("tokens", []) or []):
            if isinstance(token, dict):
                tokens[int(token.get("index", index))] = str(token.get("name") or "").upper()
        prices = {"USDC": 1.0}
        for index, pair in enumerate(meta.get("universe", []) or []):
            pair_tokens = pair.get("tokens", []) if isinstance(pair, dict) else []
            if len(pair_tokens) < 2 or index >= len(contexts):
                continue
            base, quote = tokens.get(int(pair_tokens[0]), ""), tokens.get(int(pair_tokens[1]), "")
            context = contexts[index] if isinstance(contexts[index], dict) else {}
            price = finite_float(context.get("markPx") or context.get("midPx") or context.get("prevDayPx"))
            if base and quote == "USDC" and price > 0:
                prices[base] = price
        return prices

    def apply_all_dex_state(self, value: Any) -> None:
        states = flatten_all_dex_states(value)
        positions = [position for _dex, state in states for position in positions_from_state(state)]
        if positions:
            self.state.live_positions = positions
        self.state.account_info["dexAccountValue"] = sum(
            finite_float((state.get("marginSummary") or state.get("crossMarginSummary") or {}).get("accountValue"))
            for dex, state in states if dex
        )

    async def poll_loop(self) -> None:
        while True:
            await asyncio.sleep(15)
            await self.refresh_http()

    async def websocket_loop(self) -> None:
        delay = 1
        while True:
            try:
                assert self.session is not None
                async with self.session.ws_connect(WS_URL, heartbeat=25, receive_timeout=60) as socket:
                    for channel in ("clearinghouseState", "allDexsClearinghouseState", "spotState", "openOrders", "userFills"):
                        await socket.send_json({"method": "subscribe", "subscription": {"type": channel, "user": self.state.address}})
                    await socket.send_json({"method": "subscribe", "subscription": {"type": "allMids"}})
                    delay = 1
                    async for message in socket:
                        if message.type == WSMsgType.TEXT:
                            try: payload = json.loads(message.data)
                            except json.JSONDecodeError: continue
                            if payload.get("channel") == "subscriptionResponse": continue
                            self.state.last_stream_at = time.time()
                            if payload.get("channel") == "allDexsClearinghouseState":
                                self.apply_all_dex_state(payload.get("data"))
                                self.state.version += 1
                                continue
                            account_channels = {"clearinghouseState", "spotState", "openOrders", "userFills"}
                            if payload.get("channel") in account_channels and time.time() - self.last_ws_refresh >= 2:
                                self.last_ws_refresh = time.time()
                                asyncio.create_task(self.refresh_http())
                        elif message.type in {WSMsgType.ERROR, WSMsgType.CLOSED, WSMsgType.CLOSE}:
                            break
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self.state.last_error = f"WebSocket: {exc}"
                self.state.emit(
                    "monitor_stream_reconnect", f"Hyperliquid stream reconnect in {delay}s: {exc}",
                    status="stale", source="hyperliquid_ws",
                )
                await asyncio.sleep(delay)
                delay = min(delay * 2, 30)


def read_token(path: Path) -> str:
    try: return path.read_text(encoding="utf-8").strip()
    except Exception: return ""


def authorized(request: web.Request, token_file: Path) -> bool:
    expected = read_token(token_file)
    supplied = request.cookies.get(COOKIE_NAME, "")
    return bool(expected and supplied and hmac.compare_digest(expected, supplied))


def security_headers(response: web.StreamResponse) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self' 'unsafe-inline'; "
        "style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
        "connect-src 'self'; frame-ancestors 'none'"
    )


def build_app(state: MonitorState, monitor: PublicAccountMonitor, token_file: Path) -> web.Application:
    @web.middleware
    async def auth_middleware(request: web.Request, handler):
        if request.path.startswith("/m/"):
            return await handler(request)
        if not authorized(request, token_file):
            if request.path.startswith("/api/"):
                response = web.json_response({"error": "unauthorized", "readOnly": True}, status=401)
            else:
                response = web.Response(text="Unauthorized", status=401)
            security_headers(response)
            return response
        response = await handler(request)
        security_headers(response)
        return response

    app = web.Application(middlewares=[auth_middleware])

    async def bootstrap(request: web.Request) -> web.Response:
        expected = read_token(token_file)
        supplied = request.match_info.get("token", "")
        if not expected or not hmac.compare_digest(expected, supplied):
            return web.Response(text="Not found", status=404)
        response = web.Response(status=302, headers={"Location": "/"})
        forwarded = request.headers.get("X-Forwarded-Proto", "")
        response.set_cookie(
            COOKIE_NAME, expected, httponly=True,
            secure=request.secure or forwarded == "https",
            samesite="Strict", path="/",
        )
        security_headers(response)
        return response

    async def dashboard(_: web.Request) -> web.Response:
        html = render_html(state, state.config)
        banner = (
            '<div style="margin:0 auto 12px;max-width:1600px;padding:10px 12px;'
            'border:1px solid #00ff41;border-radius:7px;background:#07150b;'
            'color:#d9ffe3;font:12px monospace">'
            f'🔒 READ-ONLY PUBLIC-ADDRESS MONITOR · {mask_address(state.address)} · '
            f'<strong>{state.bot_status.upper()}</strong> · no private key loaded · refreshes automatically</div>'
        )
        html = html.replace(
            "<title>⚡ Hyperliquid Bot</title>",
            "<title>Hyperliquid Read-Only Monitor</title>",
        )
        html = html.replace("⚡ HYPERLIQUID BOT", "⚡ HYPERLIQUID MONITOR", 1)
        html = html.replace("<body>", "<body>" + banner, 1)
        html = html.replace(
            "CLOSED POSITIONS (last 30 · from DB)",
            "CLOSED POSITIONS (last 30 · Hyperliquid fills)",
        )
        refresh_script = (
            f'<script>let monitorVersion={state.version};setInterval(async()=>{{'
            'try{const r=await fetch("/api/snapshot");if(r.ok){const s=await r.json();'
            'if(s.version!==monitorVersion)location.reload();}}catch(e){}},15000);</script>'
        )
        html = html.replace("</body>", refresh_script + "</body>", 1)
        return web.Response(text=html, content_type="text/html")

    async def health(_: web.Request) -> web.Response:
        return web.json_response({
            "status": "ok" if state.bot_status == "live" else state.bot_status,
            "monitor": state.bot_status, "readOnly": True,
            "address": mask_address(state.address),
            "positions": len(state.live_positions),
            "lastUpdate": max(state.last_http_at, state.last_stream_at),
        })

    async def snapshot(_: web.Request) -> web.Response:
        return web.json_response(state.snapshot())

    async def market_data(request: web.Request) -> web.Response:
        symbol = request.query.get("symbol", "BTCUSDT").upper()
        exchange = request.query.get("exchange", "combined").lower()
        timeframe = request.query.get("tf", "1h").lower()
        if symbol not in MARKET_SYMBOLS or exchange not in MARKET_EXCHANGES or timeframe not in MARKET_TIMEFRAMES:
            return web.json_response({"error": "unsupported market-data selection"}, status=400)
        return web.json_response(await fetch_exchange_data(symbol, exchange, timeframe))

    async def events(request: web.Request) -> web.StreamResponse:
        response = web.StreamResponse(headers={
            "Content-Type": "text/event-stream", "Cache-Control": "no-store",
            "Connection": "keep-alive",
        })
        security_headers(response)
        await response.prepare(request)
        queue = state.subscribe()
        try:
            initial = {"type": "snapshot", "version": state.version, "status": state.bot_status}
            await response.write(f"data: {json.dumps(initial, separators=(',', ':'))}\n\n".encode())
            while True:
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=20)
                    await response.write(f"data: {json.dumps(item, separators=(',', ':'))}\n\n".encode())
                except asyncio.TimeoutError:
                    await response.write(b": heartbeat\n\n")
        except (ConnectionResetError, asyncio.CancelledError):
            pass
        finally:
            state.unsubscribe(queue)
        return response

    app.router.add_get("/m/{token}", bootstrap)
    app.router.add_get("/", dashboard)
    app.router.add_get("/api/health", health)
    app.router.add_get("/api/snapshot", snapshot)
    app.router.add_get("/api/market-data", market_data)
    app.router.add_get("/api/market_data", market_data)  # archive UI compatibility
    app.router.add_get("/api/events", events)
    return app


async def run(args: argparse.Namespace) -> None:
    address = validate_address(args.address)
    config = DashboardConfig(Path(args.config).resolve(), Path(args.rules).resolve())
    state = MonitorState(address, config, EventJournal(Path(args.events).resolve()))
    state.load_local_context()
    state.emit(
        "monitor_start", f"Read-only monitor starting for {mask_address(address)}",
        status="starting", source="monitor",
    )
    monitor = PublicAccountMonitor(state)
    await monitor.start()
    app = build_app(state, monitor, Path(args.token_file).resolve())
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    site = web.TCPSite(runner, args.host, args.port)
    await site.start()
    tasks = [
        asyncio.create_task(monitor.poll_loop()),
        asyncio.create_task(monitor.websocket_loop()),
    ]
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try: loop.add_signal_handler(sig, stop.set)
        except (NotImplementedError, RuntimeError): pass
    await stop.wait()
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    await runner.cleanup()
    await monitor.close()


def parse_args() -> argparse.Namespace:
    root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="Read-only Hyperliquid dashboard adapter")
    parser.add_argument("--address", required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--config", default=str(root / "config" / "service.json"))
    parser.add_argument("--rules", default=str(root / "config" / "rules.json"))
    parser.add_argument("--token-file", required=True)
    parser.add_argument("--events", required=True)
    return parser.parse_args()


if __name__ == "__main__":
    try:
        asyncio.run(run(parse_args()))
    except KeyboardInterrupt:
        pass
