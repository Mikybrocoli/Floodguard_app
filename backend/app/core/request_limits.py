"""Bounded, process-local admission limits; use shared limits at the proxy for multiple workers."""

from collections import OrderedDict
from contextlib import contextmanager
import threading
import time

from fastapi import HTTPException


class RequestLimits:
    def __init__(self) -> None:
        self._lock = threading.Lock()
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
    def slot(self, key: str, maximum: int = 1):
        with self._lock:
            if self._active.get(key, 0) >= maximum:
                raise HTTPException(429, "Service busy; retry later", headers={"Retry-After": "2"})
            self._active[key] = self._active.get(key, 0) + 1
        try:
            yield
        finally:
            with self._lock:
                self._active[key] -= 1


limits = RequestLimits()
