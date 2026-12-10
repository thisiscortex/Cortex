from __future__ import annotations

import json
import tempfile
import time
import unittest
from pathlib import Path

from aiohttp import CookieJar
from aiohttp.test_utils import TestClient, TestServer

from monitor.server import (
    DashboardConfig,
    EventJournal,
    MARKET_EXCHANGES,
    MARKET_SYMBOLS,
    MARKET_TIMEFRAMES,
    MonitorState,
    PublicAccountMonitor,
    build_app,
    redact,
    validate_address,
)


ADDRESS = "0x1111111111111111111111111111111111111111"
TOKEN = "ab" * 32


class MonitorUnitTests(unittest.TestCase):
    def test_address_validation(self):
        self.assertEqual(validate_address(ADDRESS), ADDRESS)
        for invalid in ("", "0x123", ADDRESS + "00", "not-an-address"):
            with self.assertRaises(ValueError):
                validate_address(invalid)

    def test_redaction(self):
        self.assertNotIn("abc123", redact("telegram token=abc123"))
        self.assertNotIn("a" * 64, redact("0x" + "a" * 64))

    def test_allowlists_are_closed(self):
        self.assertIn("BTCUSDT", MARKET_SYMBOLS)
        self.assertNotIn("http://localhost", MARKET_SYMBOLS)
        self.assertEqual(MARKET_EXCHANGES, {"combined", "binance", "bybit"})
        self.assertNotIn("1m", MARKET_TIMEFRAMES)

    def test_event_journal_rotation_and_schema(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "events.jsonl"
            journal = EventJournal(path, max_bytes=80, rotations=3)
            for index in range(8):
                journal.append("monitor_test", "x" * 30, status=str(index))
            latest = json.loads(path.read_text().splitlines()[-1])
            self.assertEqual(
                set(latest),
                {"ts", "event", "message", "coin", "side", "timeframe", "source", "signalType", "indicatorType", "status"},
            )
            self.assertTrue(path.with_name("events.jsonl.1").exists())

    def test_public_account_normalization(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config_path = root / "service.json"
            rules_path = root / "rules.json"
            config_path.write_text("{}")
            rules_path.write_text('{"rules":[]}')
            state = MonitorState(ADDRESS, DashboardConfig(config_path, rules_path), EventJournal(root / "events.jsonl"))
            monitor = PublicAccountMonitor(state)
            monitor.apply_account({
                "marginSummary": {"accountValue": "100", "totalMarginUsed": "20"},
                "withdrawable": "75",
                "assetPositions": [{"position": {
                    "coin": "BTC", "szi": "0.01", "entryPx": "50000",
                    "positionValue": "510", "unrealizedPnl": "10",
                    "returnOnEquity": "0.2", "leverage": {"value": 5},
                }}],
            }, {"balances": [{"coin": "USDC", "total": "5"}]})
            self.assertEqual(state.account_info["accountValue"], 105)
            self.assertEqual(state.live_positions[0].coin, "BTC-PERP")
            self.assertEqual(state.live_positions[0].pnl_pct, 20)


class MonitorAuthTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = tempfile.TemporaryDirectory()
        root = Path(self.directory.name)
        config_path = root / "service.json"
        rules_path = root / "rules.json"
        self.token_file = root / "token"
        config_path.write_text("{}")
        rules_path.write_text('{"rules":[]}')
        self.token_file.write_text(TOKEN)
        state = MonitorState(ADDRESS, DashboardConfig(config_path, rules_path), EventJournal(root / "events.jsonl"))
        state.last_http_at = time.time()
        app = build_app(state, PublicAccountMonitor(state), self.token_file)
        self.client = TestClient(TestServer(app), cookie_jar=CookieJar(unsafe=True))
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()
        self.directory.cleanup()

    async def test_every_api_requires_authentication(self):
        response = await self.client.get("/api/health")
        self.assertEqual(response.status, 401)

    async def test_bootstrap_sets_cookie_and_allows_read_only_api(self):
        response = await self.client.get(f"/m/{TOKEN}", allow_redirects=False)
        self.assertEqual(response.status, 302)
        self.assertIn("HttpOnly", response.headers.get("Set-Cookie", ""))
        response = await self.client.get("/api/health")
        self.assertEqual(response.status, 200)
        payload = await response.json()
        self.assertTrue(payload["readOnly"])

    async def test_market_data_rejects_non_allowlisted_input_before_fetch(self):
        await self.client.get(f"/m/{TOKEN}")
        response = await self.client.get("/api/market-data?symbol=http://localhost&exchange=combined&tf=1h")
        self.assertEqual(response.status, 400)


if __name__ == "__main__":
    unittest.main()
