import os
import re
import time
import json
import logging
import threading
from typing import Dict, Any, Optional

logger = logging.getLogger("focal_node.model_downloader")

_WEIGHT_EXTENSIONS = (".safetensors", ".bin", ".npz", ".pth", ".pt")
_INDEX_SUFFIXES = (".safetensors.index.json", ".bin.index.json", ".npz.index.json")
_SHARD_FILENAME_RE = re.compile(r"-\d+-of-\d+\.(?:safetensors|bin|npz|pth|pt)$", re.IGNORECASE)
_MIN_WEIGHT_BYTES = 1024 * 1024

KNOWN_MODEL_SIZES: Dict[str, int] = {
    "google/siglip2-base-patch16-224": 1539458338,
    "mlx-community/gemma-4-12B-it-8bit": 12748518855,
    "widegather/unipercept-mirror": 24952254453,
}

KNOWN_MODEL_LABELS: Dict[str, str] = {
    "google/siglip2-base-patch16-224": "SigLIP 2 (검색 엔진)",
    "mlx-community/gemma-4-12B-it-8bit": "Gemma 4 (비전 분석 엔진)",
    "widegather/unipercept-mirror": "UniPercept (전문가 비평 엔진)",
}

_size_cache: Dict[str, tuple[float, int]] = {}
_size_cache_lock = threading.RLock()

def get_repo_downloaded_bytes(repo_id: str, ttl: float = 1.5) -> int:
    now = time.time()
    with _size_cache_lock:
        if repo_id in _size_cache:
            ts, cached_val = _size_cache[repo_id]
            if now - ts < ttl:
                return cached_val

    folder_name = "models--" + repo_id.replace("/", "--")
    hub_path = os.path.expanduser(f"~/.cache/huggingface/hub/{folder_name}")
    if not os.path.isdir(hub_path):
        with _size_cache_lock:
            _size_cache[repo_id] = (now, 0)
        return 0
    blobs_path = os.path.join(hub_path, "blobs")
    target_dir = blobs_path if os.path.isdir(blobs_path) else hub_path
    total = 0
    for root, _, files in os.walk(target_dir):
        for f in files:
            f_path = os.path.join(root, f)
            if not os.path.islink(f_path):
                try:
                    total += os.path.getsize(f_path)
                except OSError as e:
                    logger.debug(f"[Downloader] Failed to get size for {f_path}: {e}")
    with _size_cache_lock:
        _size_cache[repo_id] = (now, total)
    return total

class ModelDownloadStatusTracker:
    _instance = None
    _lock = threading.RLock()

    def __new__(cls):
        with cls._lock:
            if cls._instance is None:
                cls._instance = super(ModelDownloadStatusTracker, cls).__new__(cls)
                cls._instance._statuses: Dict[str, Dict[str, Any]] = {}
                cls._instance._init_default_statuses()
            return cls._instance

    def _init_default_statuses(self):
        now = time.time()
        for repo_id, total_bytes in KNOWN_MODEL_SIZES.items():
            label = KNOWN_MODEL_LABELS.get(repo_id, repo_id)
            self._statuses[repo_id] = {
                "repo_id": repo_id,
                "label": label,
                "status": "pending",
                "downloaded_bytes": 0,
                "total_bytes": total_bytes,
                "progress": 0,
                "error_message": None,
                "updated_at": now
            }

    def reset_statuses(self):
        with self._lock:
            self._statuses = {}
            self._init_default_statuses()

    def update_status(
        self,
        repo_id: str,
        label: str,
        status: str,
        downloaded_bytes: Optional[int] = None,
        total_bytes: Optional[int] = None,
        progress: Optional[int] = None,
        error_message: Optional[str] = None
    ):
        with self._lock:
            cur_downloaded = downloaded_bytes if downloaded_bytes is not None else get_repo_downloaded_bytes(repo_id)
            cur_total = total_bytes if total_bytes is not None else KNOWN_MODEL_SIZES.get(repo_id, 10000000000)
            
            if progress is None:
                if status in ("cached", "completed"):
                    progress = 100
                    cur_downloaded = cur_total
                elif cur_total > 0:
                    progress = min(99, int((cur_downloaded / cur_total) * 100))
                else:
                    progress = 0

            self._statuses[repo_id] = {
                "repo_id": repo_id,
                "label": label,
                "status": status,  # "cached", "downloading", "completed", "error"
                "downloaded_bytes": cur_downloaded,
                "total_bytes": cur_total,
                "progress": progress,
                "error_message": error_message,
                "updated_at": time.time()
            }

    def get_all_statuses(self) -> Dict[str, Dict[str, Any]]:
        # 1. Quickly snapshot downloading items to compute disk usage outside lock
        with self._lock:
            downloading_targets = [
                (repo_id, item.get("total_bytes") or KNOWN_MODEL_SIZES.get(repo_id, 10000000000))
                for repo_id, item in self._statuses.items()
                if item.get("status") == "downloading"
            ]

        # 2. Disk I/O (os.walk) performed outside lock to prevent starvation
        refreshed_bytes = {
            repo_id: (get_repo_downloaded_bytes(repo_id), t_bytes)
            for repo_id, t_bytes in downloading_targets
        }

        # 3. Quickly update statuses under lock
        with self._lock:
            for repo_id, (d_bytes, t_bytes) in refreshed_bytes.items():
                if repo_id in self._statuses and self._statuses[repo_id].get("status") == "downloading":
                    self._statuses[repo_id]["downloaded_bytes"] = d_bytes
                    self._statuses[repo_id]["total_bytes"] = t_bytes
                    self._statuses[repo_id]["progress"] = min(99, int((d_bytes / t_bytes) * 100)) if t_bytes > 0 else 0
            return {k: dict(v) for k, v in self._statuses.items()}

def get_model_download_tracker() -> ModelDownloadStatusTracker:
    return ModelDownloadStatusTracker()

def _to_repo_relative_path(snapshot_dir: str, root: str, filename: str) -> str:
    rel_path = os.path.relpath(os.path.join(root, filename), snapshot_dir)
    return rel_path.replace(os.sep, "/")


def get_missing_sharded_files(snapshot_dir: str) -> list[str]:
    """Returns a list of missing or incomplete sharded weight filenames from model index."""
    if not snapshot_dir or not os.path.isdir(snapshot_dir):
        return []
    missing = []
    for root, _, files in os.walk(snapshot_dir):
        for idx_file in files:
            if not idx_file.endswith(_INDEX_SUFFIXES):
                continue
            idx_path = os.path.join(root, idx_file)
            idx_rel = _to_repo_relative_path(snapshot_dir, root, idx_file)
            try:
                with open(idx_path, "r", encoding="utf-8") as index_fp:
                    idx_data = json.load(index_fp)
                if not isinstance(idx_data, dict):
                    logger.warning(f"[Downloader] Corrupted index format in {idx_path}: expected dict, got {type(idx_data)}")
                    if idx_rel not in missing:
                        missing.append(idx_rel)
                    continue

                weight_map = idx_data.get("weight_map")
                if not isinstance(weight_map, dict) or not weight_map:
                    logger.warning(f"[Downloader] Corrupted or missing weight_map in {idx_path}")
                    if idx_rel not in missing:
                        missing.append(idx_rel)
                    continue

                sharded_files = set(weight_map.values())
                for s_file in sorted(sharded_files):
                    s_path = os.path.join(root, s_file)
                    s_rel = _to_repo_relative_path(snapshot_dir, root, s_file)
                    if not (os.path.exists(s_path) and os.path.getsize(s_path) > _MIN_WEIGHT_BYTES):
                        if s_rel not in missing:
                            missing.append(s_rel)
            except Exception as err:
                logger.warning(f"[Downloader] Error parsing index file {idx_path}: {err}")
                print(f"[Downloader] Error parsing index file {idx_path}: {err}", flush=True)
                if idx_rel not in missing:
                    missing.append(idx_rel)
    return missing


def _is_valid_single_weight_file(file_path: str, filename: str) -> bool:
    ext = os.path.splitext(filename)[1].lower()
    if ext not in _WEIGHT_EXTENSIONS:
        return False
    try:
        return os.path.getsize(file_path) > _MIN_WEIGHT_BYTES
    except OSError as err:
        logger.debug(f"[Downloader] Failed to inspect file size for {file_path}: {err}")
        return False


def _inspect_snapshot_directory(snapshot_dir: str) -> tuple[bool, bool, bool]:
    has_shard_file = False
    has_single_weight = False
    for root, _, files in os.walk(snapshot_dir):
        if any(name.endswith(_INDEX_SUFFIXES) for name in files):
            return True, has_shard_file, has_single_weight
        for filename in files:
            if _SHARD_FILENAME_RE.search(filename):
                has_shard_file = True
                continue
            file_path = os.path.join(root, filename)
            if not has_single_weight and _is_valid_single_weight_file(file_path, filename):
                has_single_weight = True
    return False, has_shard_file, has_single_weight


def is_snapshot_weights_valid(snapshot_dir: str) -> bool:
    """
    Validates if a snapshot directory contains complete model weight files.
    - If a weight index file (*.index.json) exists, checks that every sharded file is present and >1MB.
    - If sharded weight files (*-of-*) exist without an index file, returns False (incomplete snapshot).
    - Otherwise, checks that at least one valid weight file (.safetensors/.bin/.npz/.pth/.pt) >1MB exists.
    """
    if not snapshot_dir or not os.path.isdir(snapshot_dir):
        return False

    has_index, has_shard_file, has_single_weight = _inspect_snapshot_directory(snapshot_dir)
    if has_index:
        try:
            return len(get_missing_sharded_files(snapshot_dir)) == 0
        except Exception as err:
            logger.warning(f"[Downloader] Error validating sharded weights for {snapshot_dir}: {err}")
            return False

    if has_shard_file:
        return False

    return has_single_weight

def _is_dangling_symlink(path: str) -> bool:
    """Returns True when path is a symlink whose target does not exist."""
    return os.path.islink(path) and not os.path.exists(path)


def _is_stale_generated_safetensor_link(dst_path: str) -> bool:
    """Returns True when dst_path is a broken symlink pointing to a .safetensors path."""
    if not _is_dangling_symlink(dst_path):
        return False
    try:
        return os.readlink(dst_path).endswith(".safetensors")
    except OSError:
        return False


def _cleanup_stale_generated_links(dst_paths: tuple[str, ...]) -> None:
    """Removes broken generated top-level links so self-healing only repairs real repo files."""
    for dst_path in dst_paths:
        if _is_stale_generated_safetensor_link(dst_path):
            os.unlink(dst_path)


def _link_nested_safetensor(src_path: str, dst_path: str) -> None:
    """Creates a relative symlink (or copy fallback) from a valid nested safetensor to dst_path."""
    import shutil

    if not os.path.exists(src_path):
        return
    if _is_dangling_symlink(dst_path):
        os.unlink(dst_path)
    if os.path.lexists(dst_path):
        return
    rel_target = os.path.relpath(src_path, os.path.dirname(dst_path))
    try:
        os.symlink(rel_target, dst_path)
    except Exception as err:
        logger.debug(f"[Downloader] Symlink failed for {src_path} -> {dst_path}, falling back to copy: {err}")
        shutil.copy2(src_path, dst_path)


def ensure_nested_safetensors_linked(snapshot_dir: str) -> None:
    """Auto-link any subfolder safetensors (e.g. optiq/optiq_vision.safetensors) to top-level."""
    import glob

    if not snapshot_dir or not os.path.isdir(snapshot_dir):
        return
    sub_safetensors = glob.glob(os.path.join(snapshot_dir, "**", "*.safetensors"), recursive=True)
    for src_path in sub_safetensors:
        parent_dir = os.path.dirname(src_path)
        if os.path.relpath(parent_dir, snapshot_dir) == ".":
            continue
        dst_paths = (
            os.path.join(snapshot_dir, f"{os.path.basename(parent_dir)}_{os.path.basename(src_path)}"),
            os.path.join(snapshot_dir, os.path.basename(src_path)),
        )
        if not os.path.exists(src_path):
            _cleanup_stale_generated_links(dst_paths)
            continue
        for dst_path in dst_paths:
            _link_nested_safetensor(src_path, dst_path)

def download_hf_smart(repo_id: str, filename: Optional[str] = None, **kwargs):
    """
    Attempts ultra-fast Rust hf_transfer first. If hf_transfer encounters any macOS C-extension
    session error (e.g. 'client has been closed' on partial resumes), seamlessly falls back to
    standard multi-worker Python HTTP streaming without failing.
    """
    from huggingface_hub import snapshot_download, hf_hub_download
    
    try:
        import hf_transfer
        os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "1"
        use_hf_transfer = True
    except ImportError:
        os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "0"
        use_hf_transfer = False

    file_kwargs = {k: v for k, v in kwargs.items() if k not in ["max_workers", "ignore_patterns"]}

    try:
        if filename:
            return hf_hub_download(repo_id=repo_id, filename=filename, **file_kwargs)
        else:
            return snapshot_download(repo_id=repo_id, **kwargs)
    except Exception as err:
        err_str = str(err)
        if use_hf_transfer and ("client has been closed" in err_str or "hf_transfer" in err_str or "RuntimeError" in err_str):
            print(f"[Downloader] hf_transfer session conflict detected ({err_str}). Smart fallback to standard Python HTTP download...", flush=True)
            os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "0"
            if filename:
                return hf_hub_download(repo_id=repo_id, filename=filename, **file_kwargs)
            else:
                return snapshot_download(repo_id=repo_id, **kwargs)
        raise err

def clear_stale_hf_locks(repo_id: str):
    """Cleans up stale file locks in HuggingFace cache directory to prevent filelock deadlock loops."""
    folder_name = "models--" + repo_id.replace("/", "--")
    locks_dir = os.path.expanduser(f"~/.cache/huggingface/hub/.locks/{folder_name}")
    if os.path.isdir(locks_dir):
        for f in os.listdir(locks_dir):
            if f.endswith(".lock"):
                lock_file = os.path.join(locks_dir, f)
                try:
                    os.remove(lock_file)
                    print(f"[Downloader] Removed stale HF lock file: {f}", flush=True)
                except Exception as e:
                    logger.warning(f"[Downloader] Failed to remove stale lock file {lock_file}: {e}")

def _is_internal_snapshot_symlink(snapshot_dir: str, file_path: str) -> bool:
    if not os.path.islink(file_path):
        return False
    try:
        link_target = os.readlink(file_path)
    except OSError as err:
        logger.debug(f"[Downloader] Failed to read symlink {file_path}: {err}")
        return False
    abs_snapshot = os.path.abspath(snapshot_dir)
    resolved_target = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(file_path)), link_target))
    return resolved_target == abs_snapshot or resolved_target.startswith(abs_snapshot + os.sep)


def _find_undersized_weight_files(snapshot_dir: str) -> list[str]:
    if not snapshot_dir or not os.path.isdir(snapshot_dir):
        return []
    undersized: list[str] = []
    for root, _, files in os.walk(snapshot_dir):
        for filename in files:
            if _SHARD_FILENAME_RE.search(filename):
                continue
            if os.path.splitext(filename)[1].lower() not in _WEIGHT_EXTENSIONS:
                continue
            file_path = os.path.join(root, filename)
            if _is_internal_snapshot_symlink(snapshot_dir, file_path):
                continue
            if not _is_valid_single_weight_file(file_path, filename):
                undersized.append(_to_repo_relative_path(snapshot_dir, root, filename))
    return undersized


def _remove_corrupted_snapshot_pointer(snapshot_dir: str, rel_filename: str) -> None:
    pointer_path = os.path.join(snapshot_dir, *rel_filename.split("/"))
    if not os.path.lexists(pointer_path):
        return
    if not (os.path.islink(pointer_path) or os.path.isfile(pointer_path)):
        return
    try:
        # Remove stale/corrupted pointer so huggingface_hub refreshes the symlink even if a regular file existed
        os.remove(pointer_path)
    except OSError as err:
        logger.warning(f"[Downloader] Failed to remove corrupted snapshot pointer {pointer_path}: {err}")


def _force_redownload_files(
    repo_id: str,
    snapshot_dir: str,
    filenames: list[str],
    ignore_patterns: list,
    **kwargs,
) -> None:
    forced_kwargs = {**kwargs, "force_download": True}
    for rel_filename in filenames:
        print(f"[Downloader] Force-downloading incomplete/corrupted file: {rel_filename} for {repo_id}...", flush=True)
        _remove_corrupted_snapshot_pointer(snapshot_dir, rel_filename)
        download_hf_smart(
            repo_id=repo_id,
            filename=rel_filename,
            ignore_patterns=ignore_patterns,
            **forced_kwargs,
        )


def _repair_sharded_files(repo_id: str, snapshot_dir: str, ignore_patterns: list, **kwargs) -> None:
    missing_shards = get_missing_sharded_files(snapshot_dir)
    if not missing_shards:
        return
    _force_redownload_files(repo_id, snapshot_dir, missing_shards, ignore_patterns, **kwargs)
    ensure_nested_safetensors_linked(snapshot_dir)

    if any(name.endswith(_INDEX_SUFFIXES) for name in missing_shards):
        remaining_shards = get_missing_sharded_files(snapshot_dir)
        if remaining_shards:
            _force_redownload_files(repo_id, snapshot_dir, remaining_shards, ignore_patterns, **kwargs)
            ensure_nested_safetensors_linked(snapshot_dir)


def _is_model_cached(repo_id: str, label: str, ignore_patterns: list, tracker, **kwargs) -> bool:
    if kwargs.get("force_download"):
        return False
    cache_kwargs = {key: val for key, val in kwargs.items() if key != "force_download"}
    try:
        local_path = download_hf_smart(
            repo_id=repo_id,
            local_files_only=True,
            ignore_patterns=ignore_patterns,
            **cache_kwargs,
        )
        ensure_nested_safetensors_linked(local_path)
        if is_snapshot_weights_valid(local_path):
            tracker.update_status(repo_id, label, status="cached")
            return True
    except Exception as err:
        logger.debug(f"[Downloader] Model {repo_id} ({label}) not cached or validation failed: {err}")
    return False


def _download_snapshot_and_shards(repo_id: str, label: str, ignore_patterns: list, tracker, **kwargs) -> bool:
    local_path = download_hf_smart(
        repo_id=repo_id,
        ignore_patterns=ignore_patterns,
        max_workers=8,
        etag_timeout=30,
        **kwargs,
    )
    ensure_nested_safetensors_linked(local_path)
    _repair_sharded_files(repo_id, local_path, ignore_patterns, **kwargs)

    if not is_snapshot_weights_valid(local_path):
        undersized_weights = _find_undersized_weight_files(local_path)
        if undersized_weights:
            _force_redownload_files(repo_id, local_path, undersized_weights, ignore_patterns, **kwargs)
            ensure_nested_safetensors_linked(local_path)

    if not is_snapshot_weights_valid(local_path) and not kwargs.get("force_download"):
        logger.warning(f"[Downloader] Snapshot weights incomplete for {repo_id}; retrying snapshot with force_download=True.")
        forced_kwargs = {**kwargs, "force_download": True}
        local_path = download_hf_smart(
            repo_id=repo_id,
            ignore_patterns=ignore_patterns,
            max_workers=8,
            etag_timeout=30,
            **forced_kwargs,
        )
        ensure_nested_safetensors_linked(local_path)
        _repair_sharded_files(repo_id, local_path, ignore_patterns, **forced_kwargs)

    if not is_snapshot_weights_valid(local_path):
        raise RuntimeError(f"Snapshot weights incomplete for {repo_id}")

    tracker.update_status(repo_id, label, status="completed")
    print(f"[Downloader] Successfully downloaded {label}.", flush=True)
    return True


def download_with_retry(repo_id: str, label: str, max_retries: int = 3, **kwargs) -> bool:
    clear_stale_hf_locks(repo_id)
    tracker = get_model_download_tracker()
    ignore_patterns = ["*.pth", "*.pt", "*.h5", "*.msgpack", "*.onnx", "*.ot"]

    if _is_model_cached(repo_id, label, ignore_patterns, tracker, **kwargs):
        return True

    tracker.update_status(repo_id, label, status="downloading")
    print(f"[Downloader] Downloading {label} ({repo_id})...", flush=True)

    try:
        for attempt in range(max_retries):
            try:
                return _download_snapshot_and_shards(repo_id, label, ignore_patterns, tracker, **kwargs)
            except Exception as e:
                err_str = str(e)
                if any(x in err_str for x in ("401 Client Error", "restricted", "gated repo")):
                    print(f"[Downloader] Note: {repo_id}는 Hugging Face Gated 모델입니다. HF_TOKEN이 설정되거나 로컬 파일이 있을 때 활성화됩니다.", flush=True)
                    tracker.update_status(repo_id, label, status="error", error_message="Gated repository access required")
                    return False

                print(f"[Downloader] Error on attempt {attempt+1} for {repo_id}: {e}", flush=True)
                if attempt < max_retries - 1:
                    backoff_delay = 5 * (2 ** attempt)
                    print(f"[Downloader] Retrying {repo_id} in {backoff_delay} seconds...", flush=True)
                    time.sleep(backoff_delay)
                else:
                    print(f"[Downloader] Failed to download {repo_id} after {max_retries} attempts.", flush=True)
                    tracker.update_status(repo_id, label, status="error", error_message=str(e))
                    return False
    finally:
        os.environ.pop("HF_HUB_ENABLE_HF_TRANSFER", None)

    return False

def download_models_background() -> bool:
    try:
        results = []
        # 1. SigLIP 2
        res_siglip = download_with_retry("google/siglip2-base-patch16-224", "SigLIP 2 (검색 엔진)")
        results.append(res_siglip)

        # 2. Gemma 4
        res_gemma = download_with_retry("mlx-community/gemma-4-12B-it-8bit", "Gemma 4 (비전 분석 엔진)")
        results.append(res_gemma)

        # 3. UniPercept
        local_unipercept = os.path.abspath("checkpoints/UniPercept")
        if not (os.path.exists(local_unipercept) and is_snapshot_weights_valid(local_unipercept)):
            # Download UniPercept public mirror seamlessly without tokens
            res_unipercept = download_with_retry("widegather/unipercept-mirror", "UniPercept (전문가 비평 엔진)")
            results.append(res_unipercept)
        else:
            tracker = get_model_download_tracker()
            tracker.update_status("widegather/unipercept-mirror", "UniPercept (전문가 비평 엔진)", status="cached")
            results.append(True)

        if all(results):
            print("[Downloader] Completed all model downloads.", flush=True)
            return True
        else:
            print("[Downloader] Download process finished with errors.", flush=True)
            return False
    except Exception as e:
        logger.error(f"[Downloader] Unexpected error during background model download: {e}", exc_info=True)
        print(f"[Downloader] Download process finished with errors: {e}", flush=True)
        return False

_downloader_thread: Optional[threading.Thread] = None
_downloader_lock = threading.RLock()

def start_background_model_downloader(force: bool = False) -> bool:
    global _downloader_thread
    with _downloader_lock:
        if _downloader_thread is not None and _downloader_thread.is_alive():
            logger.info("[Downloader] Background model downloader thread is already running.")
            return False

        if force or _downloader_thread is None:
            print("[Downloader] Starting background model downloader thread...", flush=True)
            _downloader_thread = threading.Thread(target=download_models_background, daemon=True)
            _downloader_thread.start()
            return True
        return False
