"""Bounded, process-local admission limits; use shared limits at the proxy for multiple workers."""

from collections import OrderedDict
from contextlib import contextmanager
import threading
import time

from fastapi import HTTPException


class RequestLimits:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._windows = OrderedDict()
        self._active = {}

    def check(self, key: str, count: int, seconds: float) -> None:
        now = time.monotonic()
        with self._lock:
            start, used = self._windows.get(key, (now, 0))
            if now - start >= seconds:
                start, used = now, 0
            if used >= count:
                raise HTTPException(429, "Too many requests; retry later", headers={"Retry-After": str(max(1, int(seconds - (now - start)) + 1))})
            self._windows[key] = (start, used + 1)
            self._windows.move_to_end(key)
            if len(self._windows) > 1024:
                self._windows.popitem(last=False)

    @contextmanager
    def slot(self, key: str, maximum: int = 1, wait_s: float = 0.0, retry_after_s: int = 2):
        deadline = time.monotonic() + max(0.0, float(wait_s))
        with self._cond:
            while self._active.get(key, 0) >= maximum:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise HTTPException(
                        429,
                        "Service busy; retry later",
                        headers={"Retry-After": str(max(1, int(retry_after_s)))},
                    )
                self._cond.wait(timeout=remaining)
            self._active[key] = self._active.get(key, 0) + 1
        try:
            yield
        finally:
            with self._cond:
                self._active[key] -= 1
                self._cond.notify()


limits = RequestLimits()
