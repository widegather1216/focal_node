"""Thread-safe critique status tracker and generation-isolated cancellation registry."""

import contextvars
import inspect
import math
import threading
import time
from typing import Any, Callable, Dict, FrozenSet, List, Optional, Set, Tuple

DEFAULT_TOTAL_STEPS: int = 3
MIN_ACTIVE_SECTION: int = 0
MAX_ACTIVE_SECTION: int = 3
MIN_SKIPPABLE_STEP: int = 1
MAX_SKIPPABLE_STEP: int = DEFAULT_TOTAL_STEPS

VALID_SUB_PHASES: FrozenSet[str] = frozenset({
    "loading_model",
    "vision_encode",
    "scoring",
    "prefill",
    "generating",
    "polishing",
    "saving",
})
TERMINAL_STATUSES: FrozenSet[str] = frozenset({"completed", "cancelled", "error"})
LIVE_SCORE_KEYS: Tuple[str, ...] = ("iaa", "iqa", "ista", "overall")
STEP_DURATION_KEYS: Tuple[str, ...] = ("1", "2", "3")


_active_run_context: contextvars.ContextVar[Optional[Tuple[str, int]]] = contextvars.ContextVar(
    "critique_active_run", default=None
)


class CritiqueCancelledException(Exception):
    """Raised when photo critique generation is cancelled by user request."""


def invoke_with_optional_kwargs(
    target_fn: Callable[..., Any],
    *args: Any,
    optional_kwargs: Dict[str, Any],
    **required_kwargs: Any,
) -> Any:
    """Calls target_fn forwarding only optional_kwargs accepted by its signature."""
    try:
        params = inspect.signature(target_fn).parameters
        accepts_var_kw = any(param.kind == inspect.Parameter.VAR_KEYWORD for param in params.values())
        filtered_kwargs = {
            key: opt_value
            for key, opt_value in optional_kwargs.items()
            if opt_value is not None and (accepts_var_kw or key in params)
        }
    except (TypeError, ValueError):
        filtered_kwargs = {}
    return target_fn(*args, **required_kwargs, **filtered_kwargs)


def _empty_telemetry_fields() -> Dict[str, Any]:
    return {
        "sub_phase": None,
        "model_name": None,
        "loaded_items": None,
        "total_items": None,
        "generated_tokens": None,
        "expected_tokens": None,
        "tokens_per_sec": None,
        "prompt_tokens": None,
        "prompt_tps": None,
        "elapsed_sec": None,
        "live_scores": None,
        "active_section": None,
        "skipped_steps": None,
        "step_durations": None,
        "model_cache_hit": None,
    }


def _sanitize_non_negative_int(value: Any) -> Optional[int]:
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    return None


def _sanitize_non_negative_float(value: Any) -> Optional[float]:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0:
        return float(value)
    return None


def _sanitize_finite_float(value: Any) -> Optional[float]:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return float(value)
    return None


def _sanitize_sub_phase(value: Any) -> Optional[str]:
    if isinstance(value, str) and value in VALID_SUB_PHASES:
        return value
    return None


def _sanitize_model_name(value: Any) -> Optional[str]:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def _sanitize_optional_bool(value: Any) -> Optional[bool]:
    return value if isinstance(value, bool) else None


def _sanitize_step_durations(raw_durations: Any) -> Optional[Dict[str, float]]:
    if not isinstance(raw_durations, dict):
        return None
    cleaned: Dict[str, float] = {}
    for key in STEP_DURATION_KEYS:
        duration_sec = _sanitize_non_negative_float(raw_durations.get(key))
        if duration_sec is not None:
            cleaned[key] = round(duration_sec, 1)
    return cleaned or None


def _normalize_trackable_step(step: Any) -> Optional[int]:
    if isinstance(step, int) and not isinstance(step, bool) and MIN_SKIPPABLE_STEP <= step <= DEFAULT_TOTAL_STEPS:
        return step
    return None


def _prune_skipped_durations(durations: Dict[str, float], skipped_steps: Optional[List[int]]) -> None:
    if not skipped_steps:
        return
    for skipped_step in skipped_steps:
        durations.pop(str(skipped_step), None)


def _advance_step_tracker(tracker: Dict[str, Any], step: int, status: str, now: float) -> None:
    prev_step = tracker["current_step"]
    prev_started = tracker["step_started_at"]
    if status == "completed":
        if prev_step is not None and prev_started is not None:
            tracker["durations"][str(prev_step)] = round(max(0.0, now - prev_started), 1)
        tracker["current_step"] = None
        tracker["step_started_at"] = None
        return
    incoming_step = _normalize_trackable_step(step)
    if incoming_step is None:
        return
    if prev_step is None:
        tracker["current_step"] = incoming_step
        tracker["step_started_at"] = now
        return
    if incoming_step > prev_step:
        if prev_started is not None:
            tracker["durations"][str(prev_step)] = round(max(0.0, now - prev_started), 1)
        tracker["current_step"] = incoming_step
        tracker["step_started_at"] = now


def _sanitize_live_scores(raw_scores: Any) -> Optional[Dict[str, float]]:
    if raw_scores is None:
        return None
    source = raw_scores.model_dump() if hasattr(raw_scores, "model_dump") else raw_scores
    if not isinstance(source, dict):
        return None
    cleaned: Dict[str, float] = {}
    for key in LIVE_SCORE_KEYS:
        score_value = _sanitize_finite_float(source.get(key))
        if score_value is not None:
            cleaned[key] = score_value
    return cleaned or None


def _sanitize_active_section(value: Any) -> Optional[int]:
    if isinstance(value, int) and not isinstance(value, bool) and MIN_ACTIVE_SECTION <= value <= MAX_ACTIVE_SECTION:
        return value
    return None


def _resolve_active_section(step: int, status: str, sub_phase: Optional[str], extra: Dict[str, Any]) -> Optional[int]:
    if status in TERMINAL_STATUSES or status == "idle":
        return None
    if isinstance(step, bool) or step != DEFAULT_TOTAL_STEPS:
        return None
    if extra.get("sub_phase") is not None and sub_phase != "generating":
        return None
    return _sanitize_active_section(extra.get("active_section"))


def _sanitize_skipped_steps(raw_steps: Any) -> Optional[List[int]]:
    if raw_steps is None or isinstance(raw_steps, (str, bytes)):
        return None
    if not isinstance(raw_steps, (list, tuple, set, frozenset)):
        return None
    cleaned = {
        item
        for item in raw_steps
        if isinstance(item, int) and not isinstance(item, bool) and MIN_SKIPPABLE_STEP <= item <= MAX_SKIPPABLE_STEP
    }
    return sorted(cleaned) or None


def _evict_inactive_run_entries(
    registry: Dict[int, Any], active_run_set: Set[int], limit: int, target_size: int
) -> None:
    if len(registry) <= limit:
        return
    inactive_runs = [run_key for run_key in registry if run_key not in active_run_set]
    for stale_run in inactive_runs[: len(registry) - target_size]:
        registry.pop(stale_run, None)


def _build_status_payload(
    photo_id: str,
    step: int,
    total_steps: int,
    message: str,
    progress: int,
    status: str,
    *,
    critique: Any = None,
    critique_en: Any = None,
    overall_score: Optional[float] = None,
    iaa_score: Optional[float] = None,
    iqa_score: Optional[float] = None,
    ista_score: Optional[float] = None,
    critique_updated_at: Any = None,
    telemetry_fields: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    resolved_telemetry = telemetry_fields if telemetry_fields is not None else _empty_telemetry_fields()
    return {
        "photo_id": photo_id,
        "step": step,
        "total_steps": total_steps,
        "message": message,
        "progress": progress,
        "status": status,
        "critique": critique,
        "critique_en": critique_en,
        "overall_score": overall_score,
        "iaa_score": iaa_score,
        "iqa_score": iqa_score,
        "ista_score": ista_score,
        "critique_updated_at": critique_updated_at,
        **resolved_telemetry,
    }


def _build_empty_status(
    photo_id: str,
    status: str,
    message: str,
    telemetry_fields: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    return _build_status_payload(
        photo_id,
        0,
        DEFAULT_TOTAL_STEPS,
        message,
        0,
        status,
        telemetry_fields=telemetry_fields,
    )


def _build_idle_status(photo_id: str) -> Dict[str, Any]:
    return _build_empty_status(photo_id, "idle", "준비 중...")


def _query_db_critique_fallback(photo_id: str) -> Optional[Dict[str, Any]]:
    try:
        from database import SessionLocal
        from repositories.photo_repository import PhotoRepository

        with SessionLocal() as db:
            ai_row = PhotoRepository(db).get_ai_analysis(photo_id)
            if not ai_row or not ai_row.critique:
                return None
            updated_at_str = ai_row.critique_updated_at.isoformat() if ai_row.critique_updated_at else None
            return _build_status_payload(
                photo_id,
                DEFAULT_TOTAL_STEPS,
                DEFAULT_TOTAL_STEPS,
                "비평 완료",
                100,
                "completed",
                critique=ai_row.critique,
                critique_en=ai_row.critique_en,
                overall_score=_sanitize_finite_float(ai_row.overall_score),
                iaa_score=_sanitize_finite_float(ai_row.iaa_score),
                iqa_score=_sanitize_finite_float(ai_row.iqa_score),
                ista_score=_sanitize_finite_float(ai_row.ista_score),
                critique_updated_at=updated_at_str,
            )
    except Exception as err:
        print(f"[CritiqueStatus] DB fallback query notice: {err}", flush=True)
        return None


class CritiqueStatusManager:
    """In-memory progress and generation-isolated cancellation status cache."""

    def __init__(self, max_history: int = 100):
        self._statuses: Dict[str, Dict[str, Any]] = {}
        self._cancelled_ids: Set[str] = set()
        self._active_run_ids: Dict[str, int] = {}
        self._run_cancel_events: Dict[int, threading.Event] = {}
        self._run_started_at: Dict[int, float] = {}
        self._run_step_tracking: Dict[int, Dict[str, Any]] = {}
        self._deletion_generations: Dict[str, int] = {}
        self._run_deletion_generations: Dict[int, int] = {}
        self._explicit_elapsed_photos: Set[str] = set()
        self._run_seq: int = 0
        self._lock = threading.Lock()
        self._max_history = max(1, max_history)

    @staticmethod
    def set_run_context(photo_id: str, run_id: int) -> contextvars.Token:
        return _active_run_context.set((photo_id, run_id))

    @staticmethod
    def reset_run_context(context_token: contextvars.Token) -> None:
        _active_run_context.reset(context_token)

    def _evict_stale_statuses_locked(self) -> None:
        """Evicts oldest terminal statuses when exceeding max_history."""
        while len(self._statuses) >= self._max_history:
            evict_key = next(
                (key for key, status_entry in self._statuses.items() if status_entry.get("status") in ("completed", "cancelled", "error")),
                next(iter(self._statuses)),
            )
            del self._statuses[evict_key]
            self._cancelled_ids.discard(evict_key)
            self._active_run_ids.pop(evict_key, None)
            self._explicit_elapsed_photos.discard(evict_key)

        if len(self._cancelled_ids) > self._max_history * 2:
            stale_cancel = next(iter(self._cancelled_ids))
            self._cancelled_ids.discard(stale_cancel)

    def _evict_stale_runs_locked(self) -> None:
        """Bounds generation registries without removing currently active runs."""
        if len(self._active_run_ids) > self._max_history * 2:
            evict_candidates = [key for key in self._active_run_ids if key not in self._statuses]
            for stale_key in evict_candidates[: len(self._active_run_ids) - self._max_history]:
                self._active_run_ids.pop(stale_key, None)

        active_run_set = set(self._active_run_ids.values())
        limit = self._max_history * 4
        keep = self._max_history * 2
        if len(self._run_cancel_events) > limit:
            inactive_runs = [run_key for run_key in self._run_cancel_events if run_key not in active_run_set]
            for stale_run in inactive_runs[: len(self._run_cancel_events) - keep]:
                self._run_cancel_events.pop(stale_run, None)
                self._run_started_at.pop(stale_run, None)
                self._run_step_tracking.pop(stale_run, None)
                self._run_deletion_generations.pop(stale_run, None)
        _evict_inactive_run_entries(self._run_started_at, active_run_set, limit, keep)
        _evict_inactive_run_entries(self._run_step_tracking, active_run_set, limit, keep)
        _evict_inactive_run_entries(self._run_deletion_generations, active_run_set, limit, keep)

    def _evict_stale_deletion_generations_locked(self) -> None:
        max_entries = self._max_history * 8
        if len(self._deletion_generations) <= max_entries:
            return
        protected = set(self._active_run_ids.keys()) | set(self._statuses.keys())
        evict_candidates = [key for key in self._deletion_generations if key not in protected]
        for stale_key in evict_candidates[: len(self._deletion_generations) - self._max_history * 4]:
            self._deletion_generations.pop(stale_key, None)

    @staticmethod
    def _resolve_context_run_id(photo_id: Optional[str], run_id: Optional[int]) -> Optional[int]:
        if run_id is not None:
            return run_id
        current_ctx = _active_run_context.get()
        if current_ctx is not None and current_ctx[0] == photo_id:
            return current_ctx[1]
        return None

    def resolve_run_id(self, photo_id: Optional[str], run_id: Optional[int] = None) -> Optional[int]:
        """Snapshots active run_id on adapter entry so stale workers stay isolated after retry reset."""
        effective_run_id = self._resolve_context_run_id(photo_id, run_id)
        if effective_run_id is not None or not photo_id:
            return effective_run_id
        with self._lock:
            return self._active_run_ids.get(photo_id)

    def is_active_run(self, photo_id: str, run_id: Optional[int]) -> bool:
        if run_id is None:
            return True
        with self._lock:
            return self._active_run_ids.get(photo_id) == run_id

    def is_active_processing(self, photo_id: str) -> bool:
        with self._lock:
            status_entry = self._statuses.get(photo_id)
            return bool(status_entry and status_entry.get("status") == "processing")

    def bump_deletion_generation(self, photo_id: str) -> int:
        with self._lock:
            next_gen = self._deletion_generations.get(photo_id, 0) + 1
            self._deletion_generations[photo_id] = next_gen
            self._evict_stale_deletion_generations_locked()
            return next_gen

    def is_run_valid_for_persistence(self, photo_id: str, run_id: Optional[int]) -> bool:
        """Checks run ownership, cancellation state, and deletion generation atomically."""
        with self._lock:
            if run_id is None:
                return photo_id not in self._cancelled_ids
            if self._is_run_cancelled_locked(photo_id, run_id):
                return False
            expected_gen = self._run_deletion_generations.get(run_id)
            if expected_gen is not None and self._deletion_generations.get(photo_id, 0) != expected_gen:
                return False
            return True

    def _is_run_cancelled_locked(self, photo_id: str, effective_run_id: Optional[int]) -> bool:
        if effective_run_id is not None:
            cancel_event = self._run_cancel_events.get(effective_run_id)
            if cancel_event is not None and cancel_event.is_set():
                return True
            if self._active_run_ids.get(photo_id) != effective_run_id:
                return True
        return photo_id in self._cancelled_ids

    def _can_apply_update_locked(self, photo_id: str, status: str, effective_run_id: Optional[int]) -> bool:
        if effective_run_id is not None and self._active_run_ids.get(photo_id) != effective_run_id:
            return False
        if self._is_run_cancelled_locked(photo_id, effective_run_id) and status != "cancelled":
            return False
        return True

    def set_run_started_at(
        self,
        photo_id: str,
        run_id: Optional[int] = None,
        started_at: Optional[float] = None,
    ) -> None:
        """Anchors monotonic start time for the active run to compute elapsed_sec."""
        effective_run_id = self.resolve_run_id(photo_id, run_id)
        if effective_run_id is None:
            return
        sanitized_start = _sanitize_non_negative_float(started_at)
        target_started_at = sanitized_start if sanitized_start is not None else time.monotonic()
        with self._lock:
            if self._active_run_ids.get(photo_id) != effective_run_id:
                return
            self._run_started_at[effective_run_id] = target_started_at

    def _compute_elapsed_sec_locked(self, photo_id: str, effective_run_id: Optional[int]) -> Optional[float]:
        target_run_id = effective_run_id if effective_run_id is not None else self._active_run_ids.get(photo_id)
        if target_run_id is None:
            return None
        started_at = self._run_started_at.get(target_run_id)
        if started_at is None:
            return None
        return round(max(0.0, time.monotonic() - started_at), 2)

    def _resolve_live_scores_locked(
        self, photo_id: str, status: str, extra: Dict[str, Any]
    ) -> Optional[Dict[str, float]]:
        prev_raw = (self._statuses.get(photo_id) or {}).get("live_scores")
        prev_scores = dict(prev_raw) if isinstance(prev_raw, dict) else None
        if "live_scores" not in extra:
            return None if status in ("cancelled", "error") else prev_scores
        incoming = extra["live_scores"]
        if incoming is None:
            return None
        sanitized = _sanitize_live_scores(incoming)
        if status in ("cancelled", "error") or not prev_scores:
            return sanitized
        merged = dict(prev_scores)
        if sanitized:
            merged.update(sanitized)
        return merged or None

    def _resolve_elapsed_sec_locked(
        self, photo_id: str, effective_run_id: Optional[int], extra: Dict[str, Any]
    ) -> Optional[float]:
        explicit_raw = extra.get("elapsed_sec")
        if explicit_raw is not None:
            explicit_val = _sanitize_non_negative_float(explicit_raw)
            if explicit_val is not None:
                self._explicit_elapsed_photos.add(photo_id)
                return round(explicit_val, 2)
        self._explicit_elapsed_photos.discard(photo_id)
        return self._compute_elapsed_sec_locked(photo_id, effective_run_id)

    def _resolve_skipped_steps_locked(
        self, photo_id: str, status: str, extra: Dict[str, Any]
    ) -> Optional[List[int]]:
        if status in ("cancelled", "error"):
            return None
        prev_raw = (self._statuses.get(photo_id) or {}).get("skipped_steps")
        prev_steps = list(prev_raw) if isinstance(prev_raw, list) else None
        if "skipped_steps" not in extra:
            return prev_steps
        return _sanitize_skipped_steps(extra["skipped_steps"])

    def _resolve_model_cache_hit_locked(
        self, photo_id: str, status: str, extra: Dict[str, Any]
    ) -> Optional[bool]:
        if status in ("cancelled", "error", "idle"):
            return None
        if "model_cache_hit" in extra:
            return _sanitize_optional_bool(extra["model_cache_hit"])
        prev_val = (self._statuses.get(photo_id) or {}).get("model_cache_hit")
        return prev_val if isinstance(prev_val, bool) else None

    def _resolve_step_durations_locked(
        self,
        photo_id: str,
        step: int,
        status: str,
        effective_run_id: Optional[int],
        skipped_steps: Optional[List[int]],
        extra: Dict[str, Any],
    ) -> Optional[Dict[str, float]]:
        if status in ("cancelled", "error", "idle"):
            return None
        target_run_id = effective_run_id if effective_run_id is not None else self._active_run_ids.get(photo_id)
        if "step_durations" in extra:
            sanitized = _sanitize_step_durations(extra["step_durations"]) or {}
            _prune_skipped_durations(sanitized, skipped_steps)
            if target_run_id is not None and target_run_id in self._run_step_tracking:
                self._run_step_tracking[target_run_id]["durations"] = dict(sanitized)
            return dict(sanitized) if sanitized else None
        if target_run_id is None:
            return None
        tracker = self._run_step_tracking.setdefault(
            target_run_id,
            {"current_step": None, "step_started_at": None, "durations": {}},
        )
        _advance_step_tracker(tracker, step, status, time.monotonic())
        _prune_skipped_durations(tracker["durations"], skipped_steps)
        return dict(tracker["durations"]) if tracker["durations"] else None

    def _build_telemetry_fields_locked(
        self, photo_id: str, step: int, status: str, effective_run_id: Optional[int], extra: Dict[str, Any]
    ) -> Dict[str, Any]:
        sub_phase = _sanitize_sub_phase(extra.get("sub_phase"))
        skipped_steps = self._resolve_skipped_steps_locked(photo_id, status, extra)
        step_durations = self._resolve_step_durations_locked(
            photo_id, step, status, effective_run_id, skipped_steps, extra
        )
        return {
            "sub_phase": sub_phase,
            "model_name": _sanitize_model_name(extra.get("model_name")),
            "loaded_items": _sanitize_non_negative_int(extra.get("loaded_items")),
            "total_items": _sanitize_non_negative_int(extra.get("total_items")),
            "generated_tokens": _sanitize_non_negative_int(extra.get("generated_tokens")),
            "expected_tokens": _sanitize_non_negative_int(extra.get("expected_tokens")),
            "tokens_per_sec": _sanitize_non_negative_float(extra.get("tokens_per_sec")),
            "prompt_tokens": _sanitize_non_negative_int(extra.get("prompt_tokens")),
            "prompt_tps": _sanitize_non_negative_float(extra.get("prompt_tps")),
            "elapsed_sec": self._resolve_elapsed_sec_locked(photo_id, effective_run_id, extra),
            "live_scores": self._resolve_live_scores_locked(photo_id, status, extra),
            "active_section": _resolve_active_section(step, status, sub_phase, extra),
            "skipped_steps": skipped_steps,
            "step_durations": step_durations,
            "model_cache_hit": self._resolve_model_cache_hit_locked(photo_id, status, extra),
        }

    def _snapshot_status_locked(self, photo_id: str) -> Dict[str, Any]:
        snapshot = dict(self._statuses[photo_id])
        if isinstance(snapshot.get("live_scores"), dict):
            snapshot["live_scores"] = dict(snapshot["live_scores"])
        if isinstance(snapshot.get("skipped_steps"), list):
            snapshot["skipped_steps"] = list(snapshot["skipped_steps"])
        if isinstance(snapshot.get("step_durations"), dict):
            snapshot["step_durations"] = dict(snapshot["step_durations"])
        status_val = snapshot.get("status")
        if status_val in TERMINAL_STATUSES or status_val == "idle" or photo_id in self._explicit_elapsed_photos:
            return snapshot
        live_elapsed = self._compute_elapsed_sec_locked(photo_id, None)
        if live_elapsed is not None:
            snapshot["elapsed_sec"] = live_elapsed
        return snapshot

    def update(
        self,
        photo_id: str,
        step: int,
        total_steps: int,
        message: str,
        progress: int,
        status: str = "processing",
        run_id: Optional[int] = None,
        **extra: Any,
    ) -> None:
        effective_run_id = self._resolve_context_run_id(photo_id, run_id)
        with self._lock:
            if not self._can_apply_update_locked(photo_id, status, effective_run_id):
                return
            if photo_id not in self._statuses:
                self._evict_stale_statuses_locked()
            telemetry_fields = self._build_telemetry_fields_locked(
                photo_id, step, status, effective_run_id, extra
            )
            self._statuses[photo_id] = _build_status_payload(
                photo_id,
                step,
                total_steps,
                message,
                progress,
                status,
                critique=extra.get("critique"),
                critique_en=extra.get("critique_en"),
                overall_score=_sanitize_finite_float(extra.get("overall_score")),
                iaa_score=_sanitize_finite_float(extra.get("iaa_score")),
                iqa_score=_sanitize_finite_float(extra.get("iqa_score")),
                ista_score=_sanitize_finite_float(extra.get("ista_score")),
                critique_updated_at=extra.get("critique_updated_at"),
                telemetry_fields=telemetry_fields,
            )

    def get(self, photo_id: str) -> Dict[str, Any]:
        with self._lock:
            if photo_id in self._statuses:
                return self._snapshot_status_locked(photo_id)
        db_fallback = _query_db_critique_fallback(photo_id)
        return db_fallback if db_fallback is not None else _build_idle_status(photo_id)

    def _mark_cancelled_locked(self, photo_id: str) -> None:
        if photo_id not in self._statuses:
            self._evict_stale_statuses_locked()
        self._cancelled_ids.add(photo_id)
        active_run_id = self._active_run_ids.get(photo_id)
        if active_run_id is not None:
            cancel_event = self._run_cancel_events.get(active_run_id)
            if cancel_event is not None:
                cancel_event.set()
        frozen_elapsed = self._compute_elapsed_sec_locked(photo_id, active_run_id)
        self._explicit_elapsed_photos.discard(photo_id)
        telemetry_fields = _empty_telemetry_fields()
        telemetry_fields["elapsed_sec"] = frozen_elapsed
        self._statuses[photo_id] = _build_empty_status(
            photo_id,
            "cancelled",
            "비평 생성이 사용자에 의해 중단되었습니다.",
            telemetry_fields=telemetry_fields,
        )

    def request_cancel(self, photo_id: str) -> None:
        with self._lock:
            self._mark_cancelled_locked(photo_id)

    def request_cancel_run(self, photo_id: str, run_id: Optional[int]) -> None:
        """Cancels a specific run generation without touching newer retries."""
        with self._lock:
            if run_id is not None:
                cancel_event = self._run_cancel_events.get(run_id)
                if cancel_event is not None:
                    cancel_event.set()
                if self._active_run_ids.get(photo_id) != run_id:
                    return
            self._mark_cancelled_locked(photo_id)

    def is_cancelled(self, photo_id: str, run_id: Optional[int] = None) -> bool:
        effective_run_id = self._resolve_context_run_id(photo_id, run_id)
        with self._lock:
            return self._is_run_cancelled_locked(photo_id, effective_run_id)

    def check_cancelled(self, photo_id: str, run_id: Optional[int] = None) -> None:
        if self.is_cancelled(photo_id, run_id=run_id):
            raise CritiqueCancelledException(f"Critique generation for photo '{photo_id}' was cancelled by user.")

    def start_run(self, photo_id: str) -> int:
        """Atomically registers a new run in 'processing' state so polling never hits stale DB fallback."""
        with self._lock:
            new_run_id = self._reset_locked(photo_id)
            if photo_id not in self._statuses:
                self._evict_stale_statuses_locked()
            self._statuses[photo_id] = _build_empty_status(photo_id, "processing", "비평 준비 중...")
            return new_run_id

    def _reset_locked(self, photo_id: str) -> int:
        previous_run_id = self._active_run_ids.get(photo_id)
        if previous_run_id is not None:
            previous_event = self._run_cancel_events.get(previous_run_id)
            if previous_event is not None:
                previous_event.set()
            self._run_step_tracking.pop(previous_run_id, None)
            self._run_deletion_generations.pop(previous_run_id, None)
        self._run_seq += 1
        new_run_id = self._run_seq
        self._active_run_ids[photo_id] = new_run_id
        self._run_cancel_events[new_run_id] = threading.Event()
        self._run_started_at[new_run_id] = time.monotonic()
        self._run_deletion_generations[new_run_id] = self._deletion_generations.get(photo_id, 0)
        self._run_step_tracking[new_run_id] = {
            "current_step": None,
            "step_started_at": None,
            "durations": {},
        }
        self._explicit_elapsed_photos.discard(photo_id)
        self._cancelled_ids.discard(photo_id)
        self._statuses.pop(photo_id, None)
        self._evict_stale_runs_locked()
        return new_run_id

    def reset(self, photo_id: str) -> int:
        with self._lock:
            return self._reset_locked(photo_id)

    def clear(self, photo_id: str) -> None:
        with self._lock:
            has_state = (
                photo_id in self._statuses
                or photo_id in self._cancelled_ids
                or photo_id in self._active_run_ids
            )
            if not has_state:
                return
            self._reset_locked(photo_id)

    def reset_all(self) -> None:
        """Clears all status, run, cancellation, and deletion-generation registries."""
        with self._lock:
            for cancel_event in self._run_cancel_events.values():
                cancel_event.set()
            self._statuses.clear()
            self._cancelled_ids.clear()
            self._active_run_ids.clear()
            self._run_cancel_events.clear()
            self._run_started_at.clear()
            self._run_step_tracking.clear()
            self._deletion_generations.clear()
            self._run_deletion_generations.clear()
            self._explicit_elapsed_photos.clear()


critique_status_manager = CritiqueStatusManager()
