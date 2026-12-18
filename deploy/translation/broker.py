"""Local admission and idle shutdown for one pre-created container. No message data."""
import asyncio
import contextlib
import http.client
import json
import os
from pathlib import Path
import signal
import sqlite3
import time

RUNTIME = Path("/run/pug-translation")
SOCKET = RUNTIME / "lease.sock"


def pending(database):
    # Short, fresh WAL snapshots, including manual, batch and automatic analyses.
    with contextlib.closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True,
                                           timeout=0.15)) as db:
        return db.execute("SELECT 1 FROM hltv_upstream_runs WHERE status IN "
                          "('queued','processing') LIMIT 1").fetchone() is not None


def available():
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) // 1024
    return 0


def healthy(port):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=1)
    try:
        conn.request("GET", "/languages")
        response = conn.getresponse()
        return response.status == 200 and {"en", "es", "fr", "pt"} <= {
            item["code"] for item in json.loads(response.read(65536))}
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError):
        return False
    finally:
        conn.close()


async def docker(action):
    # Never interpolate client data, run a shell, pull images or accept container names.
    args = {"start": ["start"], "stop": ["stop", "--time", "3"],
            "inspect": ["inspect", "--format", "{{.State.Running}}"]}[action]
    proc = await asyncio.create_subprocess_exec(
        "/usr/bin/docker", *args, "libretranslate",
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    try:
        output, _ = await asyncio.wait_for(proc.communicate(), 20)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        raise RuntimeError("Docker operation timed out") from None
    if proc.returncode:
        raise RuntimeError("Docker operation failed")
    return output.strip()


class Gate:
    def __init__(self, database, lock, idle=60, minimum=900, port=5000, startup=45):
        self.database, self.lock = database, lock
        self.idle, self.minimum, self.port, self.startup = idle, minimum, port, startup
        self.running = self.closing = self.uncertain = False
        self.active = 0
        self.deadline = 0
        self.mutex = asyncio.Lock()
        self.wake = asyncio.Event()

    def blocked(self):
        try:
            return self.closing or pending(self.database)
        except (sqlite3.Error, OSError, ValueError):
            return True  # Registry unavailable: decline translation, never guess.

    async def stop(self):
        # Caller owns mutex. Retain the interlock on Docker failure and retry.
        if self.active or not self.running:
            return
        await docker("stop")
        self.running = False
        self.lock(False)

    async def admit(self, reader):
        async with self.mutex:
            if self.blocked() or reader.at_eof():
                return False
            if not self.running:
                # Lock BEFORE final DB read. A worker commits processing BEFORE
                # waiting on this lock, so neither side can miss the other.
                self.lock(True)
                try:
                    if self.blocked() or available() < self.minimum:
                        return False
                    self.running = True
                    self.deadline = 0
                    self.wake.set()
                    await docker("start")
                finally:
                    if not self.running:
                        self.lock(False)
            end = time.monotonic() + self.startup
            while not self.blocked() and not reader.at_eof() and time.monotonic() < end:
                if await asyncio.to_thread(healthy, self.port):
                    if self.blocked() or reader.at_eof():
                        break
                    self.active += 1
                    return True
                await asyncio.sleep(0.25)
            self.deadline = 0
            self.wake.set()
            return False

    def release(self, completed):
        self.active -= 1
        self.uncertain |= not completed
        self.deadline = time.monotonic() + self.idle
        self.wake.set()

    async def tick(self):
        async with self.mutex:
            if not self.running or self.active:
                return
            if self.blocked() or time.monotonic() >= self.deadline:
                # A disconnected HTTP caller may leave inference running.
                # A successful probe through our single sync worker drains it.
                if self.uncertain and not await asyncio.to_thread(healthy, self.port):
                    if await docker("inspect") != b"false":
                        return
                self.uncertain = False
                await self.stop()

    async def client(self, reader, writer):
        admitted = completed = False
        try:
            if await asyncio.wait_for(reader.readline(), 2) != b"acquire\n":
                return
            admitted = await self.admit(reader)
            writer.write(b"ready\n" if admitted else b"busy\n")
            await writer.drain()
            if admitted:
                completed = await asyncio.wait_for(reader.readline(), 120) == b"done\n"
        except (OSError, ValueError, RuntimeError, asyncio.TimeoutError):
            self.wake.set()
        finally:
            if admitted:
                self.release(completed)
            writer.close()

    async def watch(self):
        while not self.closing or self.running:
            self.wake.clear()
            try:
                await self.tick()
            except (OSError, RuntimeError):
                print("Translation stop failed, retrying", flush=True)
            try:
                await asyncio.wait_for(self.wake.wait(), 0.5 if self.running else 2)
            except asyncio.TimeoutError:
                pass


async def main():
    import fcntl
    database = Path(os.environ["HLTV_REGISTRY_DB"])
    idle = int(os.getenv("TRANSLATION_IDLE_SECONDS", "60"))
    minimum = int(os.getenv("TRANSLATION_MIN_AVAILABLE_MIB", "900"))
    port = int(os.getenv("TRANSLATION_PORT", "5000"))
    if not database.is_absolute() or idle < 1 or minimum < 600 or not 1 <= port <= 65535:
        raise ValueError("Invalid broker configuration")
    with open(RUNTIME / "workload.lock", "a") as handle:
        def lock(held):
            fcntl.flock(handle, fcntl.LOCK_EX if held else fcntl.LOCK_UN)

        # Clear an orphan after supervisor failure before accepting requests.
        lock(True)
        await docker("stop")
        lock(False)
        gate = Gate(database, lock, idle, minimum, port)
        SOCKET.unlink(missing_ok=True)
        server = await asyncio.start_unix_server(gate.client, path=SOCKET, limit=32)
        os.chmod(SOCKET, 0o660)

        def shutdown():
            server.close()
            gate.closing = True
            gate.wake.set()

        asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, shutdown)
        async with server:
            await gate.watch()


if __name__ == "__main__":
    asyncio.run(main())
