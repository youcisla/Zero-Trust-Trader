"""Process-lifetime locks: the OS releases ownership even after a crash."""

from __future__ import annotations

import atexit
import json
import os
import tempfile
import threading
import time
from pathlib import Path

_HELD: dict[Path, int] = {}
_GUARD = threading.Lock()


def _lock(fd: int, unlock: bool = False) -> None:
    os.lseek(fd, 0, os.SEEK_SET)
    if os.name == "nt":
        import msvcrt
        msvcrt.locking(fd, msvcrt.LK_UNLCK if unlock else msvcrt.LK_NBLCK, 1)
    else:
        import fcntl
        fcntl.flock(fd, fcntl.LOCK_UN if unlock else fcntl.LOCK_EX | fcntl.LOCK_NB)


def acquire(path: Path, legacy_max_age_s: float) -> bool:
    path = path.resolve()
    with _GUARD:
        if path in _HELD:
            return False
        try:
            fd = os.open(path, os.O_RDWR)
        except FileNotFoundError:
            # Publish the marker atomically. An empty file between create and
            # flock can be mistaken for a fresh legacy lease by a contender.
            with tempfile.NamedTemporaryFile(dir=path.parent, delete_on_close=False) as seed:
                seed.write(b'{"process_lock": 1, "pid": 0}')
                seed.close()
                try:
                    os.link(seed.name, path)
                except FileExistsError:
                    pass
            fd = os.open(path, os.O_RDWR)
        try:
            _lock(fd)
        except OSError:
            os.close(fd)
            return False
        try:
            old = os.read(fd, 4096).decode("utf-8", errors="replace")
            if not old.startswith('{"process_lock":'):
                # Honor a fresh pre-upgrade lease; old programs do not hold an OS lock.
                if time.time() - os.fstat(fd).st_mtime < legacy_max_age_s:
                    _lock(fd, unlock=True)
                    os.close(fd)
                    return False
            os.lseek(fd, 0, os.SEEK_SET)
            os.ftruncate(fd, 0)
            os.write(fd, json.dumps({"process_lock": 1, "pid": os.getpid()}).encode())
            _HELD[path] = fd
            return True
        except BaseException:
            _lock(fd, unlock=True)
            os.close(fd)
            raise


def release(path: Path) -> None:
    with _GUARD:
        fd = _HELD.pop(path.resolve(), None)
        if fd is not None:
            try:
                _lock(fd, unlock=True)
            finally:
                os.close(fd)
    # The inode stays put: unlinking can split waiting processes across two locks.


def _windows_parent_map() -> dict[int, int]:
    """pid -> parent pid for every process, from one Toolhelp snapshot."""
    import ctypes
    from ctypes import wintypes

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", wintypes.WCHAR * 260),
        ]

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)  # pyright: ignore[reportAttributeAccessIssue]  (Windows-only; this runs only there)
    k32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    k32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    k32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    k32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    snap = k32.CreateToolhelp32Snapshot(0x00000002, 0)  # TH32CS_SNAPPROCESS
    if not snap or snap == wintypes.HANDLE(-1).value:
        return {}
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        out: dict[int, int] = {}
        ok = k32.Process32FirstW(snap, ctypes.byref(entry))
        while ok:
            out[int(entry.th32ProcessID)] = int(entry.th32ParentProcessID)
            ok = k32.Process32NextW(snap, ctypes.byref(entry))
        return out
    finally:
        k32.CloseHandle(snap)


def _parent_of(pid: int) -> int | None:
    """The OS parent of ``pid``, or None when it cannot be read."""
    if os.name == "nt":
        return _windows_parent_map().get(pid)
    try:
        stat = Path(f"/proc/{pid}/stat").read_text(encoding="utf-8")
        return int(stat.rsplit(")", 1)[1].split()[1])
    except (OSError, ValueError, IndexError):
        return os.getppid() if pid == os.getpid() else None


def _is_ancestor(candidate: int) -> bool:
    """Is ``candidate`` one of the processes that started this one?

    An ancestry walk, not ``os.getppid() == candidate``: a launcher between the
    parent and the child is a real process on this platform (the Windows venv
    ``python.exe`` is a launcher), so the pipeline child is a grandchild and a
    direct-parent comparison refuses a legitimate run.
    """
    seen: set[int] = set()
    pid = os.getpid()
    for _ in range(64):
        if pid in seen:
            return False
        seen.add(pid)
        parent = _parent_of(pid)
        if parent is None or parent <= 0:
            return False
        if parent == candidate:
            return True
        pid = parent
    return False


def parent_holds(path: Path) -> bool:
    """Allow a pipeline child to share its parent's held lock.

    The environment must name the pid recorded in the lock file, and that pid
    must be an ancestor of this process. The lock itself is the enforcement;
    this only decides whether a child may inherit it instead of failing.
    """
    claimed = os.environ.get("ZTT_FUNNEL_PARENT", "")
    if not claimed.isdecimal():
        return False
    try:
        fd = os.open(path, os.O_RDWR)
    except OSError:
        return False
    try:
        try:
            _lock(fd)
        except OSError:
            # Windows prevents reading the locked first byte; metadata follows it.
            os.lseek(fd, 1, os.SEEK_SET)
            owner = json.loads("{" + os.read(fd, 4096).decode())
            return (owner.get("process_lock") == 1
                    and str(owner.get("pid")) == claimed
                    and _is_ancestor(int(claimed)))
        _lock(fd, unlock=True)
        return False
    except (OSError, ValueError, UnicodeError):
        return False
    finally:
        os.close(fd)


def _release_all() -> None:
    for path in tuple(_HELD):
        release(path)


atexit.register(_release_all)
