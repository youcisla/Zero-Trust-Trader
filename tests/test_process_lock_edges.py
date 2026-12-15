"""Edge coverage for process_lock: the lease, the ancestry walk and the platform lock.

TestProcessLock in test_supervisor_failures.py already covers the upgrade
lease, a held lock surviving a stale timestamp, the crash release and the
direct-child ancestry. These tests extend it: the in-process registry, the
legacy-age boundary, parent_holds' refusals, the ancestry walk's boundaries,
and the Windows Toolhelp snapshot (mocked, and only asserted on Windows).
"""

from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time
import types
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import process_lock


class _LockFileTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = pathlib.Path(self.tmp.name) / "test.lock"
        self.addCleanup(process_lock.release, self.path)

    def lock_is_held(self):
        return self.path.resolve() in process_lock._HELD

    def lease_bytes(self):
        # On Windows the held lock also blocks reads through another handle,
        # so inspect the lease through the fd we own.
        fd = process_lock._HELD[self.path.resolve()]
        os.lseek(fd, 0, os.SEEK_SET)
        return os.read(fd, 4096)


class TestAcquire(_LockFileTestCase):
    def test_acquire_on_a_fresh_path_creates_the_lease(self):
        self.assertTrue(process_lock.acquire(self.path, 0))
        self.assertTrue(self.lock_is_held())
        self.assertEqual(
            json.loads(self.lease_bytes()), {"process_lock": 1, "pid": os.getpid()}
        )

    def test_second_acquire_in_the_same_process_is_refused(self):
        self.assertTrue(process_lock.acquire(self.path, 0))
        self.assertFalse(process_lock.acquire(self.path, 0))
        self.assertTrue(self.lock_is_held())

    def test_first_contender_sees_modern_marker_before_lock(self):
        lock = process_lock._lock

        def inspect(fd, unlock=False):
            if not unlock:
                self.assertEqual(json.loads(self.path.read_bytes())["process_lock"], 1)
            lock(fd, unlock)

        with mock.patch.object(process_lock, "_lock", side_effect=inspect):
            self.assertTrue(process_lock.acquire(self.path, 3600))
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])

    def test_release_then_reacquire(self):
        self.assertTrue(process_lock.acquire(self.path, 0))
        process_lock.release(self.path)
        self.assertFalse(self.lock_is_held())
        self.assertTrue(process_lock.acquire(self.path, 0))

    def test_release_of_an_unheld_path_is_a_no_op(self):
        process_lock.release(self.path)
        process_lock.release(self.path)

    def test_fresh_legacy_lease_is_honoured_and_left_alone(self):
        self.path.write_text("999", encoding="utf-8")
        self.assertFalse(process_lock.acquire(self.path, 3600))
        self.assertFalse(self.lock_is_held())
        self.assertEqual(self.path.read_text(encoding="utf-8"), "999")

    def test_old_legacy_lease_is_taken_over(self):
        self.path.write_text("999", encoding="utf-8")
        stamp = time.time() - 10000
        os.utime(self.path, (stamp, stamp))
        self.assertTrue(process_lock.acquire(self.path, 60))
        self.assertEqual(json.loads(self.lease_bytes())["pid"], os.getpid())

    def test_crashed_modern_lease_is_taken_over(self):
        self.path.write_text(
            json.dumps({"process_lock": 1, "pid": 12345}), encoding="utf-8"
        )
        self.assertTrue(process_lock.acquire(self.path, 3600))

    def test_lock_failure_closes_and_refuses(self):
        with mock.patch.object(
            process_lock, "_lock", side_effect=OSError("synthetic busy")
        ):
            self.assertFalse(process_lock.acquire(self.path, 0))
        self.assertFalse(self.lock_is_held())
        self.assertTrue(process_lock.acquire(self.path, 0))

    def test_write_failure_unlocks_closes_and_reraises(self):
        with mock.patch.object(
            process_lock.os, "write", side_effect=OSError("synthetic write failure")
        ):
            with self.assertRaises(OSError):
                process_lock.acquire(self.path, 0)
        self.assertFalse(self.lock_is_held())
        self.assertTrue(process_lock.acquire(self.path, 0))

    def test_release_all_drops_every_held_path(self):
        other = pathlib.Path(self.tmp.name) / "other.lock"
        self.addCleanup(process_lock.release, other)
        self.assertTrue(process_lock.acquire(self.path, 0))
        self.assertTrue(process_lock.acquire(other, 0))
        process_lock._release_all()
        self.assertFalse(self.lock_is_held())
        self.assertNotIn(other.resolve(), process_lock._HELD)
        self.assertTrue(process_lock.acquire(self.path, 0))


class TestLockPrimitive(_LockFileTestCase):
    def _fd(self):
        fd = os.open(self.path, os.O_CREAT | os.O_RDWR, 0o600)
        self.addCleanup(os.close, fd)
        return fd

    def test_posix_branch_uses_nonblocking_exclusive_flock(self):
        calls = []

        def flock(fd, operation):
            calls.append(operation)

        fake = types.SimpleNamespace(flock=flock, LOCK_UN=8, LOCK_EX=2, LOCK_NB=4)
        with (
            mock.patch.dict(sys.modules, {"fcntl": fake}),
            mock.patch.object(process_lock.os, "name", "posix"),
        ):
            fd = self._fd()
            process_lock._lock(fd)
            process_lock._lock(fd, unlock=True)
        self.assertEqual(calls, [2 | 4, 8])

    def test_windows_branch_locks_one_byte_with_msvcrt(self):
        calls = []

        def locking(fd, mode, count):
            calls.append((mode, count))

        fake = types.SimpleNamespace(locking=locking, LK_UNLCK=0, LK_NBLCK=2)
        with (
            mock.patch.dict(sys.modules, {"msvcrt": fake}),
            mock.patch.object(process_lock.os, "name", "nt"),
        ):
            fd = self._fd()
            process_lock._lock(fd)
            process_lock._lock(fd, unlock=True)
        self.assertEqual(calls, [(2, 1), (0, 1)])


class TestParentHolds(_LockFileTestCase):
    def _hold_elsewhere(self, pid, marker=1):
        self.path.write_text(
            json.dumps({"process_lock": marker, "pid": pid}), encoding="utf-8"
        )

    def _parent_holds_while_locked(self, claimed):
        with (
            mock.patch.dict(os.environ, {"ZTT_FUNNEL_PARENT": str(claimed)}),
            mock.patch.object(
                process_lock, "_lock", side_effect=OSError("synthetic held")
            ),
        ):
            return process_lock.parent_holds(self.path)

    def test_no_env_refuses_without_touching_the_file(self):
        with (
            mock.patch.dict(os.environ, {}, clear=True),
            mock.patch.object(process_lock.os, "open") as opened,
        ):
            self.assertFalse(process_lock.parent_holds(self.path))
        opened.assert_not_called()

    def test_non_numeric_env_refuses(self):
        for claimed in ("abc", "12.5", "-3", " "):
            with (
                self.subTest(claimed=claimed),
                mock.patch.dict(os.environ, {"ZTT_FUNNEL_PARENT": claimed}),
            ):
                self.assertFalse(process_lock.parent_holds(self.path))

    def test_missing_lock_file_refuses(self):
        with mock.patch.dict(os.environ, {"ZTT_FUNNEL_PARENT": "12345"}):
            self.assertFalse(process_lock.parent_holds(self.path))

    def test_free_lock_refuses_without_reading_metadata(self):
        self.path.write_text("anything", encoding="utf-8")
        with (
            mock.patch.dict(os.environ, {"ZTT_FUNNEL_PARENT": "12345"}),
            mock.patch.object(process_lock.os, "read") as read,
        ):
            self.assertFalse(process_lock.parent_holds(self.path))
        read.assert_not_called()

    def test_matching_owner_and_ancestor_is_allowed(self):
        self._hold_elsewhere(4242)
        with mock.patch.object(
            process_lock, "_is_ancestor", return_value=True
        ) as ancestor:
            self.assertTrue(self._parent_holds_while_locked(4242))
        ancestor.assert_called_once_with(4242)

    def test_matching_owner_that_is_not_an_ancestor_is_refused(self):
        self._hold_elsewhere(4242)
        with mock.patch.object(process_lock, "_is_ancestor", return_value=False):
            self.assertFalse(self._parent_holds_while_locked(4242))

    def test_a_pid_other_than_the_recorded_owner_is_refused(self):
        self._hold_elsewhere(4242)
        with mock.patch.object(process_lock, "_is_ancestor") as ancestor:
            self.assertFalse(self._parent_holds_while_locked(999))
        ancestor.assert_not_called()

    def test_a_lease_without_the_marker_is_refused(self):
        self._hold_elsewhere(4242, marker=2)
        with mock.patch.object(process_lock, "_is_ancestor") as ancestor:
            self.assertFalse(self._parent_holds_while_locked(4242))
        ancestor.assert_not_called()

    def test_malformed_metadata_is_refused(self):
        self.path.write_text("not-json", encoding="utf-8")
        self.assertFalse(self._parent_holds_while_locked(4242))

    def test_unreadable_metadata_is_refused(self):
        self._hold_elsewhere(4242)
        with (
            mock.patch.dict(os.environ, {"ZTT_FUNNEL_PARENT": "4242"}),
            mock.patch.object(
                process_lock, "_lock", side_effect=OSError("synthetic held")
            ),
            mock.patch.object(
                process_lock.os, "read", side_effect=OSError("synthetic read failure")
            ),
        ):
            self.assertFalse(process_lock.parent_holds(self.path))

    def test_undecodable_metadata_is_refused(self):
        self._hold_elsewhere(4242)
        with (
            mock.patch.dict(os.environ, {"ZTT_FUNNEL_PARENT": "4242"}),
            mock.patch.object(
                process_lock, "_lock", side_effect=OSError("synthetic held")
            ),
            mock.patch.object(process_lock.os, "read", return_value=b"\xff\xfe"),
        ):
            self.assertFalse(process_lock.parent_holds(self.path))

    def test_unlock_failure_is_refused(self):
        self.path.write_text("anything", encoding="utf-8")
        with (
            mock.patch.dict(os.environ, {"ZTT_FUNNEL_PARENT": "4242"}),
            mock.patch.object(
                process_lock,
                "_lock",
                side_effect=[None, OSError("synthetic unlock failure")],
            ),
        ):
            self.assertFalse(process_lock.parent_holds(self.path))


class TestAncestry(unittest.TestCase):
    def test_parent_of_current_process_matches_the_os(self):
        self.assertEqual(process_lock._parent_of(os.getpid()), os.getppid())

    def test_parent_of_parses_proc_stat(self):
        with (
            mock.patch.object(process_lock.os, "name", "posix"),
            mock.patch(
                "pathlib.Path.read_text",
                return_value="42 (comm with ) paren) S 4242 7 8",
            ),
        ):
            self.assertEqual(process_lock._parent_of(42), 4242)

    def test_parent_of_unreadable_proc_falls_back(self):
        with (
            mock.patch.object(process_lock.os, "name", "posix"),
            mock.patch("pathlib.Path.read_text", side_effect=OSError("no /proc")),
        ):
            self.assertEqual(process_lock._parent_of(os.getpid()), os.getppid())
            self.assertIsNone(process_lock._parent_of(os.getpid() + 1))

    def test_parent_of_malformed_proc_stat_falls_back(self):
        with (
            mock.patch.object(process_lock.os, "name", "posix"),
            mock.patch("pathlib.Path.read_text", return_value="no parentheses here"),
        ):
            self.assertIsNone(process_lock._parent_of(os.getpid() + 1))

    def test_direct_parent_is_an_ancestor(self):
        with mock.patch.object(
            process_lock,
            "_parent_of",
            side_effect=lambda pid: 4242 if pid == os.getpid() else None,
        ):
            self.assertTrue(process_lock._is_ancestor(4242))

    def test_grandparent_is_an_ancestor(self):
        chain = {os.getpid(): 100, 100: 200}
        with mock.patch.object(
            process_lock, "_parent_of", side_effect=lambda pid: chain.get(pid)
        ):
            self.assertTrue(process_lock._is_ancestor(200))
            self.assertFalse(process_lock._is_ancestor(300))

    def test_no_parent_is_not_an_ancestor(self):
        with mock.patch.object(process_lock, "_parent_of", return_value=None):
            self.assertFalse(process_lock._is_ancestor(1))

    def test_non_positive_parent_is_not_an_ancestor(self):
        for parent in (0, -1):
            with (
                self.subTest(parent=parent),
                mock.patch.object(process_lock, "_parent_of", return_value=parent),
            ):
                self.assertFalse(process_lock._is_ancestor(1))

    def test_a_cycle_terminates_false(self):
        with mock.patch.object(process_lock, "_parent_of", return_value=999):
            self.assertFalse(process_lock._is_ancestor(1))

    def test_walk_is_bounded_at_64_hops(self):
        with mock.patch.object(
            process_lock, "_parent_of", side_effect=lambda pid: pid + 1
        ):
            self.assertFalse(process_lock._is_ancestor(os.getpid() + 1000))

    def test_ancestry_walk_reaches_a_grandparent_across_processes(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "test.lock"
            self.addCleanup(process_lock.release, path)
            self.assertTrue(process_lock.acquire(path, 0))
            grandchild = (
                "import pathlib,sys,process_lock; "
                "print(process_lock.parent_holds(pathlib.Path(sys.argv[1])))"
            )
            child = (
                "import subprocess,sys; "
                "r = subprocess.run([sys.executable, '-c', sys.argv[2], sys.argv[1]], "
                "capture_output=True, text=True, timeout=60); "
                "print(r.stdout.strip() or r.stderr.strip())"
            )
            env = {**os.environ, "ZTT_FUNNEL_PARENT": str(os.getpid())}
            try:
                result = subprocess.run(
                    [sys.executable, "-c", child, str(path), grandchild],
                    cwd=ROOT,
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=120,
                    check=True,
                )
            finally:
                process_lock.release(path)
            self.assertEqual(result.stdout.strip(), "True")


@unittest.skipUnless(os.name == "nt", "the Toolhelp snapshot exists only on Windows")
class TestWindowsParentMap(unittest.TestCase):
    def _fake_kernel32(self, rows, snapshot=1):
        state = {"index": 0}
        close = mock.Mock()

        def first(_snap, entry_ref):
            if not rows:
                return 0
            state["index"] = 0
            entry_ref._obj.th32ProcessID = rows[0][0]
            entry_ref._obj.th32ParentProcessID = rows[0][1]
            return 1

        def next_(_snap, entry_ref):
            state["index"] += 1
            if state["index"] >= len(rows):
                return 0
            entry_ref._obj.th32ProcessID = rows[state["index"]][0]
            entry_ref._obj.th32ParentProcessID = rows[state["index"]][1]
            return 1

        k32 = types.SimpleNamespace(
            CreateToolhelp32Snapshot=lambda flags, pid: snapshot,
            Process32FirstW=first,
            Process32NextW=next_,
            CloseHandle=close,
        )
        return k32, close

    def test_entries_are_read_until_next_returns_zero(self):
        k32, close = self._fake_kernel32([(10, 4), (20, 10)])
        with mock.patch("ctypes.WinDLL", return_value=k32):
            self.assertEqual(process_lock._windows_parent_map(), {10: 4, 20: 10})
        close.assert_called_once_with(1)

    def test_failed_snapshot_returns_empty_without_closing(self):
        import ctypes
        from ctypes import wintypes

        for snapshot in (0, wintypes.HANDLE(-1).value):
            k32, close = self._fake_kernel32([(10, 4)], snapshot=snapshot)
            with (
                self.subTest(snapshot=snapshot),
                mock.patch("ctypes.WinDLL", return_value=k32),
            ):
                self.assertEqual(process_lock._windows_parent_map(), {})
            close.assert_not_called()
        self.assertIsNotNone(ctypes)

    def test_empty_snapshot_closes_the_handle(self):
        k32, close = self._fake_kernel32([])
        with mock.patch("ctypes.WinDLL", return_value=k32):
            self.assertEqual(process_lock._windows_parent_map(), {})
        close.assert_called_once_with(1)

    def test_parent_of_reads_the_windows_map(self):
        with mock.patch.object(
            process_lock, "_windows_parent_map", return_value={4242: 7}
        ):
            self.assertEqual(process_lock._parent_of(4242), 7)
            self.assertIsNone(process_lock._parent_of(1))

    def test_real_snapshot_lists_the_current_process(self):
        parent_map = process_lock._windows_parent_map()
        self.assertEqual(parent_map.get(os.getpid()), os.getppid())


if __name__ == "__main__":
    unittest.main()
