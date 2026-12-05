"""A small sliding-window rate limiter.

Counts live in process memory, which suits the single-process deployment in the
Dockerfile. Running several processes would need a shared store such as Redis.
"""
from __future__ import annotations

import threading
import time
from collections import deque
from functools import wraps

from flask import current_app, request, session

from app.utils.validation import RateLimitError


MAX_KEYS = 10_000

_lock = threading.Lock()
_hits = {}


def reset():
    with _lock:
        _hits.clear()


def allow(key, limit, window, now=None):
    """Record one hit. Returns 0 if allowed, else the seconds until a retry."""
    now = time.monotonic() if now is None else now
    with _lock:
        if key not in _hits and len(_hits) >= MAX_KEYS:
            _hits.pop(next(iter(_hits)))
        bucket = _hits.setdefault(key, deque())
        while bucket and bucket[0] <= now - window:
            bucket.popleft()
        if len(bucket) >= limit:
            return max(1, int(bucket[0] + window - now) + 1)
        bucket.append(now)
        return 0


def rate_limit(name, limit, window, methods=("POST",)):
    """Limit a view per signed-in user, or per client address when anonymous."""
    def decorate(view):
        @wraps(view)
        def wrapped(*args, **kwargs):
            if current_app.config.get("RATELIMIT_ENABLED", True) and request.method in methods:
                who = session.get("user_id") or request.remote_addr
                retry = allow(f"{name}:{who}", limit, window)
                if retry:
                    raise RateLimitError(retry)
            return view(*args, **kwargs)
        return wrapped
    return decorate
