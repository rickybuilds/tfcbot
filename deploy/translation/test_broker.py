import asyncio
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import AsyncMock, Mock, patch

import broker


class Lifecycle(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name) / "registry.db"
        self.db = sqlite3.connect(path)
        self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE hltv_upstream_runs(status TEXT)")
        self.lock = Mock()
        self.gate = broker.Gate(path, self.lock)
        self.reader = asyncio.StreamReader()
        for key, value in (("available", Mock(return_value=1000)),
                           ("docker", AsyncMock()), ("healthy", Mock(return_value=True))):
            hook = patch.object(broker, key, value)
            hook.start()
            self.addCleanup(hook.stop)

    def queue(self, status="queued"):
        self.db.execute("INSERT INTO hltv_upstream_runs VALUES (?)", (status,))
        self.db.commit()

    async def test_stopped_until_demand_concurrent_start_and_last_release(self):
        gate = self.gate
        await gate.tick()
        broker.docker.assert_not_called()
        self.assertEqual(await asyncio.gather(gate.admit(self.reader), gate.admit(self.reader)),
                         [True, True])
        broker.docker.assert_awaited_once_with("start")
        gate.release(True)
        gate.deadline = 0
        await gate.tick()
        self.assertTrue(gate.running)
        with patch.object(broker.time, "monotonic", return_value=100):
            gate.release(True)
            self.assertEqual(gate.deadline, 160)
            await gate.tick()
        self.assertTrue(gate.running)
        gate.deadline = 0
        await gate.tick()
        broker.docker.assert_awaited_with("stop")
        self.lock.assert_called_with(False)

    async def test_insufficient_memory(self):
        broker.available.return_value = 899
        self.assertFalse(await self.gate.admit(self.reader))
        broker.docker.assert_not_called()
        self.lock.assert_called_with(False)

    async def test_unreadable_registry_fails_closed(self):
        self.db.execute("DROP TABLE hltv_upstream_runs")
        self.assertFalse(await self.gate.admit(self.reader))
        broker.docker.assert_not_called()

    async def test_queued_and_processing_take_priority(self):
        for status in ("queued", "processing"):
            self.queue(status)
            self.assertFalse(await self.gate.admit(self.reader))
            self.db.execute("DELETE FROM hltv_upstream_runs")
            self.db.commit()
        broker.docker.assert_not_called()

    async def test_worker_wins_before_lock(self):
        self.lock.side_effect = lambda held: self.queue("processing") if held else None
        self.assertFalse(await self.gate.admit(self.reader))
        broker.docker.assert_not_called()

    async def test_pending_during_cold_start(self):
        async def change(action):
            if action == "start":
                self.queue()
        broker.docker.side_effect = change
        self.assertFalse(await self.gate.admit(self.reader))
        await self.gate.tick()
        broker.docker.assert_awaited_with("stop")
        broker.healthy.assert_not_called()

    async def test_active_finishes_before_hltv_reclaims_idle_memory(self):
        self.assertTrue(await self.gate.admit(self.reader))
        self.queue("processing")
        self.assertFalse(await self.gate.admit(self.reader))
        await self.gate.tick()
        broker.docker.assert_awaited_once_with("start")
        self.gate.release(True)
        await self.gate.tick()
        broker.docker.assert_awaited_with("stop")

    async def test_unhealthy_start_never_grants_lease(self):
        self.gate.startup = 0.01
        broker.healthy.return_value = False
        self.assertFalse(await self.gate.admit(self.reader))
        await self.gate.tick()
        broker.docker.assert_awaited_with("stop")

    async def test_stop_error_retains_lock_until_retry(self):
        await self.gate.admit(self.reader)
        self.gate.release(True)
        self.queue()
        broker.docker.side_effect = RuntimeError()
        with self.assertRaises(RuntimeError):
            await self.gate.tick()
        self.lock.assert_called_once_with(True)
        broker.docker.side_effect = None
        await self.gate.tick()
        self.lock.assert_called_with(False)

    async def test_timeout_waits_for_worker_before_stop(self):
        await self.gate.admit(self.reader)
        self.gate.release(False)
        self.queue()
        broker.healthy.return_value = False
        await self.gate.tick()
        self.assertTrue(self.gate.running)
        broker.healthy.return_value = True
        await self.gate.tick()
        self.assertFalse(self.gate.running)


if __name__ == "__main__":
    unittest.main()
