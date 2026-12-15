"""Telemetry helpers: progress curves, local EMA store, throttler, milestones, and lazy HF hooks."""

from __future__ import annotations

import contextlib
import json
import logging
import math
import os
import re
import threading
import time
from typing import Any, Callable, Dict, Optional, Tuple

logger = logging.getLogger("focal_node.critique_telemetry")

UNIPERCEPT_DISPLAY_NAME = "UniPercept 14B"
GEMMA_DISPLAY_NAME = "Gemma 4 12B"

EMA_KEY_UNIPERCEPT_VQA = "unipercept_vqa_tokens"
EMA_KEY_GEMMA_OUTPUT = "gemma_output_tokens"
DEFAULT_EMA_TOKENS: Dict[str, int] = {
    EMA_KEY_UNIPERCEPT_VQA: 220,
    EMA_KEY_GEMMA_OUTPUT: 1400,
}

EMA_ALPHA = 0.3
EMA_MIN_TOKENS = 20
EMA_MAX_TOKENS = 8192
DEFAULT_THROTTLE_INTERVAL_SEC = 0.18
EMA_FILENAME = "critique_telemetry_ema.json"

_MILESTONE_BUFFER_LIMIT = 512
_INITIAL_MILESTONE: Tuple[str, int] = ("비평 작성 준비 중", 55)
_SECTION_MILESTONES: Tuple[Tuple[re.Pattern[str], str, int], ...] = (
    (re.compile(r"한\s*줄\s*총평"), "한 줄 총평 정리 중", 58),
    (re.compile(r"##\s*1\."), "[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중", 64),
    (re.compile(r"##\s*2\."), "[2/3] 구도 및 화질 결함·왜곡 분석 작성 중", 76),
    (re.compile(r"##\s*3\."), "[3/3] 현장 재촬영 및 보정 솔루션 작성 중", 86),
)


def compute_loading_progress(
    loaded_items: int,
    total_items: int,
    start_pct: int = 5,
    end_pct: int = 15,
) -> int:
    """Linearly maps weight loading ratio into [start_pct, end_pct]."""
    if total_items <= 0:
        return start_pct
    ratio = min(1.0, max(0.0, loaded_items / total_items))
    mapped = int(round(start_pct + (end_pct - start_pct) * ratio))
    return min(end_pct, max(start_pct, mapped))


def compute_asymptotic_token_progress(
    generated_tokens: int,
    expected_tokens: int,
    start_pct: int,
    hard_cap_pct: int,
) -> int:
    """Computes monotonic progress approaching hard_cap_pct asymptotically past expected_tokens."""
    if generated_tokens <= 0 or expected_tokens <= 0:
        return start_pct
    soft_cap = max(start_pct, hard_cap_pct - 2)
    ratio = generated_tokens / expected_tokens
    if ratio <= 1.0:
        raw_pct = start_pct + (soft_cap - start_pct) * ratio
    else:
        raw_pct = soft_cap + (hard_cap_pct - soft_cap) * (1.0 - math.exp(-(ratio - 1.0)))
    return min(hard_cap_pct, max(start_pct, int(round(raw_pct))))


def compute_vqa_progress(generated_tokens: int, expected_tokens: int) -> int:
    """Maps UniPercept VQA token count into [30, 49]."""
    return compute_asymptotic_token_progress(
        generated_tokens, expected_tokens, start_pct=30, hard_cap_pct=49
    )


def compute_gemma_progress(
    generated_tokens: int,
    expected_tokens: int,
    milestone_floor: int = 55,
) -> int:
    """Maps Gemma 4 output token count into [milestone_floor, 96]."""
    token_pct = compute_asymptotic_token_progress(
        generated_tokens, expected_tokens, start_pct=55, hard_cap_pct=96
    )
    return min(96, max(milestone_floor, token_pct))


def _parse_valid_token_estimate(raw_value: Any) -> Optional[int]:
    """Validates finite non-boolean numeric EMA entry within [EMA_MIN_TOKENS, EMA_MAX_TOKENS]."""
    if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
        return None
    numeric_value = float(raw_value)
    if not math.isfinite(numeric_value):
        return None
    if numeric_value < EMA_MIN_TOKENS or numeric_value > EMA_MAX_TOKENS:
        return None
    return int(round(numeric_value))


class CritiqueTelemetryEmaStore:
    """Thread-safe local JSON store for EMA-calibrated expected output token counts."""

    def __init__(self, storage_path: Optional[str] = None) -> None:
        self._storage_path = storage_path
        self._lock = threading.Lock()

    def _resolve_storage_path(self) -> str:
        if self._storage_path is not None:
            return self._storage_path
        # Resolve dynamically so tests monkeypatching config.CONFIG_DIR take effect immediately.
        import config

        return os.path.join(config.CONFIG_DIR, EMA_FILENAME)

    @staticmethod
    def _default_for_key(key: str) -> int:
        return DEFAULT_EMA_TOKENS.get(key, EMA_MIN_TOKENS)

    @staticmethod
    def _load_payload_locked(target_path: str) -> Dict[str, Any]:
        if not os.path.exists(target_path):
            return {}
        try:
            with open(target_path, "r", encoding="utf-8") as file_handle:
                parsed = json.load(file_handle)
        except (OSError, json.JSONDecodeError, ValueError) as read_err:
            print(f"[CritiqueTelemetry] EMA read fallback ({read_err})", flush=True)
            return {}
        if not isinstance(parsed, dict):
            print("[CritiqueTelemetry] EMA store payload is not a JSON object; ignoring.", flush=True)
            return {}
        return parsed

    @staticmethod
    def _write_payload_atomic_locked(target_path: str, payload: Dict[str, Any]) -> None:
        parent_dir = os.path.dirname(target_path) or "."
        tmp_path = f"{target_path}.tmp.{os.getpid()}.{threading.get_ident()}"
        try:
            os.makedirs(parent_dir, exist_ok=True)
            with open(tmp_path, "w", encoding="utf-8") as file_handle:
                json.dump(payload, file_handle, ensure_ascii=False, indent=2)
                file_handle.flush()
            os.replace(tmp_path, target_path)
        except OSError as write_err:
            print(f"[CritiqueTelemetry] EMA write skipped ({write_err})", flush=True)
            if os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError as cleanup_err:
                    print(f"[CritiqueTelemetry] EMA temp cleanup note: {cleanup_err}", flush=True)

    def get_expected_tokens(self, key: str) -> int:
        """Returns persisted EMA estimate or built-in default without ever raising."""
        with self._lock:
            try:
                target_path = self._resolve_storage_path()
                payload = self._load_payload_locked(target_path)
                parsed = _parse_valid_token_estimate(payload.get(key))
                return parsed if parsed is not None else self._default_for_key(key)
            except Exception as err:
                print(f"[CritiqueTelemetry] Unexpected EMA read note: {err}", flush=True)
                return self._default_for_key(key)

    def record_token_count(self, key: str, observed_tokens: int) -> int:
        """Updates EMA for key when observed_tokens >= EMA_MIN_TOKENS and persists atomically."""
        with self._lock:
            try:
                target_path = self._resolve_storage_path()
                payload = self._load_payload_locked(target_path)
                current = _parse_valid_token_estimate(payload.get(key)) or self._default_for_key(key)
                if (
                    isinstance(observed_tokens, bool)
                    or not isinstance(observed_tokens, int)
                    or observed_tokens < EMA_MIN_TOKENS
                ):
                    return current
                clamped_observed = min(EMA_MAX_TOKENS, observed_tokens)
                updated = int(round((1.0 - EMA_ALPHA) * current + EMA_ALPHA * clamped_observed))
                updated = min(EMA_MAX_TOKENS, max(EMA_MIN_TOKENS, updated))
                payload[key] = updated
                self._write_payload_atomic_locked(target_path, payload)
                return updated
            except Exception as err:
                print(f"[CritiqueTelemetry] Unexpected EMA record note: {err}", flush=True)
                return self._default_for_key(key)


telemetry_ema_store = CritiqueTelemetryEmaStore()


class TelemetryThrottler:
    """Time-window throttler supporting forced immediate emissions."""

    def __init__(
        self,
        interval_sec: float = DEFAULT_THROTTLE_INTERVAL_SEC,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._interval_sec = max(0.0, float(interval_sec))
        self._clock = clock
        self._last_emit_at: Optional[float] = None

    def should_emit(self, *, force: bool = False) -> bool:
        """Returns True and updates emit timestamp on first call, force, or elapsed interval."""
        now = self._clock()
        if force or self._last_emit_at is None or (now - self._last_emit_at) >= self._interval_sec:
            self._last_emit_at = now
            return True
        return False

    def reset(self) -> None:
        """Clears last emission timestamp."""
        self._last_emit_at = None


class CritiqueSectionMilestoneDetector:
    """Detects 4 monotonic markdown section headers without exposing raw draft text."""

    def __init__(self) -> None:
        self._buffer = ""
        self._milestone_index = -1

    @property
    def current_section_index(self) -> Optional[int]:
        """Returns 0..3 once a section header is detected, or None before the first match."""
        return self._milestone_index if self._milestone_index >= 0 else None

    def _current_state(self) -> Tuple[str, int]:
        if self._milestone_index < 0:
            return _INITIAL_MILESTONE
        _, message, floor_pct = _SECTION_MILESTONES[self._milestone_index]
        return message, floor_pct

    def feed(self, chunk_text: str) -> Tuple[str, int, bool]:
        """Consumes generated chunk into rolling buffer and returns (message, floor, did_advance)."""
        if not chunk_text:
            message, floor_pct = self._current_state()
            return message, floor_pct, False

        self._buffer = (self._buffer + chunk_text)[-_MILESTONE_BUFFER_LIMIT:]
        previous_index = self._milestone_index
        for idx in range(self._milestone_index + 1, len(_SECTION_MILESTONES)):
            pattern, _, _ = _SECTION_MILESTONES[idx]
            if pattern.search(self._buffer):
                self._milestone_index = idx
        message, floor_pct = self._current_state()
        return message, floor_pct, self._milestone_index > previous_index


def _resolve_positive_int(raw_value: Any) -> Optional[int]:
    if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
        return None
    if not math.isfinite(float(raw_value)) or raw_value <= 0:
        return None
    return int(raw_value)


def _resolve_tqdm_total(args: Tuple[Any, ...], kwargs: Dict[str, Any], inner: Any) -> int:
    kw_total = _resolve_positive_int(kwargs.get("total"))
    if kw_total is not None:
        return kw_total
    if args and not isinstance(args[0], (str, bytes)) and hasattr(args[0], "__len__"):
        try:
            iterable_len = len(args[0])
            if iterable_len > 0:
                return iterable_len
        except TypeError as len_err:
            logger.debug("Iterable length unavailable for tqdm total resolution (%s)", len_err)
    inner_total = _resolve_positive_int(getattr(inner, "total", None))
    return inner_total if inner_total is not None else 0


class _TqdmTelemetryProxy:
    """Wraps tqdm or EmptyTqdm to emit throttled (loaded, total, desc) weight progress."""

    def __init__(
        self,
        factory: Callable[..., Any],
        args: Tuple[Any, ...],
        kwargs: Dict[str, Any],
        on_progress: Callable[[int, int, str], None],
        interval_sec: float,
        clock: Callable[[], float],
    ) -> None:
        self._inner = factory(*args, **kwargs)
        self._total = _resolve_tqdm_total(args, kwargs, self._inner)
        self._desc = str(kwargs.get("desc") or getattr(self._inner, "desc", "") or "")
        self._loaded = 0
        self._closed = False
        self._on_progress = on_progress
        self._throttler = TelemetryThrottler(interval_sec=interval_sec, clock=clock)

    def _emit(self, *, force: bool = False) -> None:
        if self._total <= 0:
            return
        clamped = min(self._total, max(0, self._loaded))
        is_complete = clamped >= self._total
        if self._throttler.should_emit(force=force or is_complete):
            self._on_progress(clamped, self._total, self._desc)

    def __iter__(self):
        # Iterate inner directly rather than calling self.update() to avoid double counting when tqdm.__iter__ updates inner.
        for item in self._inner:
            self._loaded += 1
            self._emit()
            yield item
        self._emit(force=True)

    def update(self, n: int | float = 1) -> Any:
        # Match tqdm.tqdm.update(self, n=1) signature for keyword callers (e.g. pbar.update(n=...)).
        is_numeric = not isinstance(n, bool) and isinstance(n, (int, float))
        is_finite_numeric = is_numeric and (isinstance(n, int) or math.isfinite(float(n)))
        if is_numeric and not is_finite_numeric:
            logger.debug("Ignoring non-finite tqdm update increment: %r", n)
            return None
        result = self._inner.update(n)
        if is_finite_numeric and n > 0:
            self._loaded += int(n)
            self._emit()
        return result

    def close(self) -> Any:
        result = None
        if not self._closed:
            self._closed = True
            if hasattr(self._inner, "close"):
                result = self._inner.close()
            self._emit(force=True)
        return result

    def __enter__(self) -> "_TqdmTelemetryProxy":
        if hasattr(self._inner, "__enter__"):
            self._inner.__enter__()
        return self

    def __exit__(self, exc_type: Any, exc_val: Any, exc_tb: Any) -> Any:
        try:
            if hasattr(self._inner, "__exit__"):
                return self._inner.__exit__(exc_type, exc_val, exc_tb)
            return None
        finally:
            if not self._closed:
                self._closed = True
                self._emit(force=True)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)


@contextlib.contextmanager
def hf_tqdm_progress_hook(
    on_progress: Optional[Callable[[int, int, str], None]],
    interval_sec: float = DEFAULT_THROTTLE_INTERVAL_SEC,
    clock: Callable[[], float] = time.monotonic,
):
    """Installs HuggingFace tqdm hook for weight loading and guarantees previous hook restoration."""
    if on_progress is None:
        yield
        return

    from transformers.utils import logging as hf_logging

    if not hasattr(hf_logging, "set_tqdm_hook"):
        yield
        return

    def _hook(factory: Callable[..., Any], args: Tuple[Any, ...], kwargs: Dict[str, Any]) -> Any:
        return _TqdmTelemetryProxy(factory, args, kwargs, on_progress, interval_sec, clock)

    previous_hook = hf_logging.set_tqdm_hook(_hook)
    try:
        yield
    finally:
        hf_logging.set_tqdm_hook(previous_hook)


def _resolve_value_ndim(value: Any) -> int:
    ndim = getattr(value, "ndim", None)
    if isinstance(ndim, int):
        return ndim
    if isinstance(value, (list, tuple)) and value and isinstance(value[0], (list, tuple)):
        return 2
    return 1


def _resolve_step_token_count(value: Any) -> int:
    if value is None:
        return 0
    if hasattr(value, "numel"):
        return max(0, int(value.numel()))
    if isinstance(value, (list, tuple)):
        return len(value)
    return 1


class _TokenStreamTracker:
    """Tracks generated token count and unbiased tok/s while skipping initial 2D prompt tensor."""

    def __init__(
        self,
        on_token_progress: Callable[[int, float], None],
        interval_sec: float,
        clock: Callable[[], float],
    ) -> None:
        self._on_token_progress = on_token_progress
        self._clock = clock
        self._throttler = TelemetryThrottler(interval_sec=interval_sec, clock=clock)
        self._seen_prompt = False
        self._first_token_at: Optional[float] = None
        self.generated_tokens = 0
        self.tokens_per_sec = 0.0

    def _refresh_tps(self, now: float) -> None:
        if self._first_token_at is None or self.generated_tokens < 2:
            self.tokens_per_sec = 0.0
            return
        elapsed = now - self._first_token_at
        self.tokens_per_sec = round((self.generated_tokens - 1) / elapsed, 1) if elapsed > 0 else 0.0

    def push(self, value: Any) -> None:
        if _resolve_value_ndim(value) >= 2 and not self._seen_prompt:
            self._seen_prompt = True
            return
        step_tokens = _resolve_step_token_count(value)
        if step_tokens <= 0:
            return
        now = self._clock()
        was_empty = self.generated_tokens == 0
        if self._first_token_at is None:
            self._first_token_at = now
        self.generated_tokens += step_tokens
        self._refresh_tps(now)
        if self._throttler.should_emit(force=was_empty):
            self._on_token_progress(self.generated_tokens, self.tokens_per_sec)

    def finish(self) -> None:
        if self.generated_tokens <= 0:
            return
        self._refresh_tps(self._clock())
        if self._throttler.should_emit(force=True):
            self._on_token_progress(self.generated_tokens, self.tokens_per_sec)


def create_vqa_token_streamer(
    on_token_progress: Callable[[int, float], None],
    interval_sec: float = DEFAULT_THROTTLE_INTERVAL_SEC,
    clock: Callable[[], float] = time.monotonic,
) -> Any:
    """Lazily builds a transformers BaseStreamer reporting VQA token count and unbiased tok/s."""
    from transformers.generation.streamers import BaseStreamer

    tracker = _TokenStreamTracker(on_token_progress, interval_sec, clock)

    class _VqaTokenStreamer(BaseStreamer):
        @property
        def generated_tokens(self) -> int:
            return tracker.generated_tokens

        @property
        def tokens_per_sec(self) -> float:
            return tracker.tokens_per_sec

        def put(self, value: Any) -> None:
            tracker.push(value)

        def end(self) -> None:
            tracker.finish()

    return _VqaTokenStreamer()


def create_cancellation_stopping_criteria(is_cancelled_fn: Callable[[], bool]) -> Any:
    """Lazily builds a transformers StoppingCriteriaList checking cancellation before each token."""
    import torch
    from transformers import StoppingCriteria, StoppingCriteriaList

    class _CancellationStoppingCriteria(StoppingCriteria):
        def __init__(self) -> None:
            self.was_cancelled = False

        def __call__(
            self,
            input_ids: torch.LongTensor,
            scores: torch.FloatTensor,
            **kwargs: Any,
        ) -> torch.BoolTensor:
            cancelled = bool(is_cancelled_fn())
            if cancelled:
                self.was_cancelled = True
            return torch.full(
                (input_ids.shape[0],), cancelled, dtype=torch.bool, device=input_ids.device
            )

    class _CancellationStoppingCriteriaList(StoppingCriteriaList):
        @property
        def was_cancelled(self) -> bool:
            return any(bool(getattr(item, "was_cancelled", False)) for item in self)

    return _CancellationStoppingCriteriaList([_CancellationStoppingCriteria()])
