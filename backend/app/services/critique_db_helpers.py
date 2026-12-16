"""Database lookup, score normalization, and persistence helpers for critique service."""

from contextlib import contextmanager
import datetime
import threading
from typing import Any, Callable, Dict, Iterator, List, Optional

from database import sanitize_finite_float
from repositories.photo_repository import PhotoRepository
from services.critique_status import CritiqueCancelledException, critique_status_manager


class PhotoNotFoundError(ValueError):
    """Raised when the requested photo ID does not exist in the database."""


class _CritiqueMutationRWLock:
    """Reentrant reader-preferring-active RWLock coordinating per-photo writes and batch folder deletes."""

    def __init__(self) -> None:
        self._cond = threading.Condition()
        self._reader_counts: Dict[int, int] = {}
        self._total_readers = 0
        self._writer_active = False
        self._writer_thread: Optional[int] = None
        self._writer_depth = 0
        self._waiting_writers = 0

    def acquire_read(self) -> None:
        tid = threading.get_ident()
        with self._cond:
            if self._reader_counts.get(tid, 0) > 0 or self._writer_thread == tid:
                self._reader_counts[tid] = self._reader_counts.get(tid, 0) + 1
                self._total_readers += 1
                return
            while self._writer_active or self._waiting_writers > 0:
                self._cond.wait()
            self._reader_counts[tid] = 1
            self._total_readers += 1

    def release_read(self) -> None:
        tid = threading.get_ident()
        with self._cond:
            remaining = self._reader_counts.get(tid, 0) - 1
            if remaining <= 0:
                self._reader_counts.pop(tid, None)
            else:
                self._reader_counts[tid] = remaining
            self._total_readers = max(0, self._total_readers - 1)
            if self._total_readers == 0:
                self._cond.notify_all()

    def acquire_write(self) -> None:
        tid = threading.get_ident()
        with self._cond:
            if self._writer_thread == tid:
                self._writer_depth += 1
                return
            if self._reader_counts.get(tid, 0) > 0:
                raise RuntimeError("Cannot upgrade critique mutation read lock to write lock on the same thread.")
            self._waiting_writers += 1
            acquired = False
            try:
                while self._writer_active or self._total_readers > 0:
                    self._cond.wait()
                self._writer_active = True
                self._writer_thread = tid
                self._writer_depth = 1
                acquired = True
            finally:
                self._waiting_writers -= 1
                if not acquired and not self._writer_active and self._waiting_writers == 0:
                    self._cond.notify_all()

    def release_write(self) -> None:
        with self._cond:
            self._writer_depth -= 1
            if self._writer_depth > 0:
                return
            self._writer_active = False
            self._writer_thread = None
            self._cond.notify_all()


_critique_mutation_rwlock = _CritiqueMutationRWLock()
_photo_locks_guard = threading.Lock()
_photo_locks: Dict[str, tuple[threading.RLock, int]] = {}


def _acquire_photo_lock_entry(photo_id: str) -> threading.RLock:
    with _photo_locks_guard:
        entry = _photo_locks.get(photo_id)
        if entry is None:
            lock = threading.RLock()
            _photo_locks[photo_id] = (lock, 1)
            return lock
        lock, ref_count = entry
        _photo_locks[photo_id] = (lock, ref_count + 1)
        return lock


def _release_photo_lock_entry(photo_id: str, lock: threading.RLock) -> None:
    with _photo_locks_guard:
        entry = _photo_locks.get(photo_id)
        if entry is None:
            return
        stored_lock, ref_count = entry
        if stored_lock is not lock:
            return
        if ref_count <= 1:
            _photo_locks.pop(photo_id, None)
        else:
            _photo_locks[photo_id] = (stored_lock, ref_count - 1)


@contextmanager
def critique_mutation_read_lock() -> Iterator[None]:
    """Acquires shared read lock allowing concurrent per-photo mutations across distinct photos."""
    _critique_mutation_rwlock.acquire_read()
    try:
        yield
    finally:
        _critique_mutation_rwlock.release_read()


@contextmanager
def critique_mutation_write_lock() -> Iterator[None]:
    """Acquires exclusive write lock serializing batch folder/photo deletions with critique saves."""
    _critique_mutation_rwlock.acquire_write()
    try:
        yield
    finally:
        _critique_mutation_rwlock.release_write()


@contextmanager
def photo_critique_mutation_lock(photo_id: str) -> Iterator[None]:
    """Serializes DB critique saves and deletions for a single photo without blocking other photos."""
    with critique_mutation_read_lock():
        photo_lock = _acquire_photo_lock_entry(photo_id)
        locked = False
        try:
            photo_lock.acquire()
            locked = True
            yield
        finally:
            try:
                if locked:
                    photo_lock.release()
            finally:
                _release_photo_lock_entry(photo_id, photo_lock)


def _coerce_score_float(score_val: Any) -> Optional[float]:
    return sanitize_finite_float(score_val)


def extract_score_floats(
    scores_dict: Optional[Dict[str, Any]],
    critique_text: Optional[str],
) -> tuple[Optional[float], Optional[float], Optional[float], Optional[float]]:
    """Resolves overall, iaa, iqa, and ista scores from dict or critique scoreboard."""
    from services.ai_parser import parse_scoreboard_scores

    overall = _coerce_score_float(scores_dict.get("overall")) if scores_dict else None
    iaa = _coerce_score_float(scores_dict.get("iaa")) if scores_dict else None
    iqa = _coerce_score_float(scores_dict.get("iqa")) if scores_dict else None
    ista = _coerce_score_float(scores_dict.get("ista")) if scores_dict else None

    needs_fallback = overall is None or iaa is None or iqa is None or ista is None
    if needs_fallback and critique_text:
        parsed_scores = parse_scoreboard_scores(critique_text)
        overall = overall if overall is not None else parsed_scores.get("overall")
        iaa = iaa if iaa is not None else parsed_scores.get("iaa")
        iqa = iqa if iqa is not None else parsed_scores.get("iqa")
        ista = ista if ista is not None else parsed_scores.get("ista")

    return overall, iaa, iqa, ista


def build_metadata_dict(meta: Any) -> dict[str, Any]:
    """Serializes ImageMetadata ORM row into critique pipeline metadata dict."""
    if not meta:
        return {
            "camera_model": None,
            "lens_model": None,
            "f_number": None,
            "focal_length": None,
            "focal_length_35mm": None,
            "sensor_format": None,
            "crop_factor": None,
            "shutter_speed": None,
            "iso": None,
        }
    return {
        "camera_model": meta.camera_model,
        "lens_model": meta.lens_model,
        "f_number": meta.f_number,
        "focal_length": meta.focal_length,
        "focal_length_35mm": meta.focal_length_35mm,
        "sensor_format": meta.sensor_format,
        "crop_factor": meta.crop_factor,
        "shutter_speed": meta.shutter_speed,
        "iso": meta.iso,
    }


def normalize_updated_at(updated_at: Any) -> Any:
    """Converts ISO datetime string (including trailing 'Z') to datetime object if needed."""
    if not isinstance(updated_at, str):
        return updated_at
    normalized_iso = updated_at.strip()
    if normalized_iso.endswith(("Z", "z")):
        normalized_iso = f"{normalized_iso[:-1]}+00:00"
    try:
        return datetime.datetime.fromisoformat(normalized_iso)
    except ValueError as date_err:
        print(f"[ChatService] Failed to parse updated_at string '{updated_at}': {date_err}", flush=True)
        return updated_at


def get_photo_and_metadata_with_session(session_factory: Callable[[], Any], photo_id: str) -> tuple[str, dict]:
    """Loads file path and optical metadata dict using caller-provided session factory."""
    with session_factory() as db:
        img = PhotoRepository(db).get_by_id(photo_id)
        if not img:
            raise PhotoNotFoundError("Photo not found")
        return img.file_path, build_metadata_dict(img.metadata_rel)


def _assert_persistence_allowed(
    db: Any,
    photo_id: str,
    run_id: Optional[int],
    require_existing_image: bool,
) -> None:
    if run_id is not None and not critique_status_manager.is_run_valid_for_persistence(photo_id, run_id):
        raise CritiqueCancelledException(
            f"Critique run {run_id} for photo '{photo_id}' was cancelled or superseded before commit."
        )
    if require_existing_image and PhotoRepository(db).get_by_id(photo_id) is None:
        raise CritiqueCancelledException(
            f"Photo '{photo_id}' no longer exists in database before critique commit."
        )


def save_critique_with_session(
    session_factory: Callable[[], Any],
    photo_id: str,
    critique_text: str,
    updated_at: Any,
    scores_dict: Optional[Dict[str, Any]] = None,
    raw_en: Optional[str] = None,
    run_id: Optional[int] = None,
    require_existing_image: bool = False,
) -> None:
    """Persists critique text, raw english anchor, and normalized 4-dim scores."""
    overall_score, iaa_score, iqa_score, ista_score = extract_score_floats(scores_dict, critique_text)
    critique_en = raw_en.strip() if (raw_en and isinstance(raw_en, str) and raw_en.strip()) else None
    normalized_updated_at = normalize_updated_at(updated_at)

    with photo_critique_mutation_lock(photo_id):
        if run_id is not None and not critique_status_manager.is_run_valid_for_persistence(photo_id, run_id):
            raise CritiqueCancelledException(
                f"Critique run {run_id} for photo '{photo_id}' was cancelled or deleted before DB save."
            )
        with session_factory() as db:
            _assert_persistence_allowed(db, photo_id, run_id, require_existing_image)
            PhotoRepository(db).upsert_critique(
                photo_id=photo_id,
                critique_text=critique_text,
                updated_at=normalized_updated_at,
                critique_en=critique_en,
                overall_score=overall_score,
                iaa_score=iaa_score,
                iqa_score=iqa_score,
                ista_score=ista_score,
            )


def fetch_critiques_with_session(session_factory: Callable[[], Any], photo_ids: Optional[List[str]]) -> List[Dict[str, Any]]:
    """Fetches stored critiques joined with image and camera metadata for portfolio summary."""
    with session_factory() as db:
        rows = PhotoRepository(db).list_critiques(sort_by="recent", photo_ids=photo_ids)
        if not rows:
            raise ValueError("요약할 AI 비평 데이터가 존재하지 않습니다.")
        return [
            {
                "photo_id": img.id,
                "file_name": img.file_name,
                "camera_model": meta.camera_model if meta else None,
                "lens_model": meta.lens_model if meta else None,
                "critique": ai.critique,
            }
            for ai, img, meta in rows
        ]
