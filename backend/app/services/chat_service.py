"""Critique orchestration service coordinating UniPercept, Gemma 4, cancellation, and DB persistence."""

import asyncio
import gc
import logging
import threading
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

import models
import schemas
from database import SessionLocal
from services.ai_factory import get_gemma_adapter
from services.ai_parser import format_score_info_text
from services.base_model import GPU_LOCK, clear_exception_frames, clear_mlx_cache, clear_mps_cache
from services.critique_status import DEFAULT_TOTAL_STEPS
from services.critique_db_helpers import (
    PhotoNotFoundError,
    critique_mutation_write_lock,
    extract_score_floats,
    fetch_critiques_with_session,
    get_photo_and_metadata_with_session,
    photo_critique_mutation_lock,
    save_critique_with_session,
)

logger = logging.getLogger("focal_node.chat_service")

_extract_score_floats = extract_score_floats
_critique_tasks: Dict[str, asyncio.Task] = {}
_critique_tasks_lock = threading.Lock()


def _get_photo_and_metadata(photo_id: str) -> tuple[str, dict]:
    return get_photo_and_metadata_with_session(SessionLocal, photo_id)


def _check_image_exists_sync(photo_id: str) -> bool:
    from repositories.photo_repository import PhotoRepository

    with SessionLocal() as db:
        return PhotoRepository(db).get_by_id(photo_id) is not None


def _save_critique_to_db(
    photo_id: str,
    critique_text: str,
    updated_at: Any,
    scores_dict: Optional[Dict[str, Any]] = None,
    raw_en: Optional[str] = None,
    run_id: Optional[int] = None,
    require_existing_image: bool = False,
) -> None:
    save_critique_with_session(
        SessionLocal,
        photo_id,
        critique_text,
        updated_at,
        scores_dict,
        raw_en,
        run_id=run_id,
        require_existing_image=require_existing_image,
    )


def _clear_device_caches() -> None:
    gc.collect()
    with GPU_LOCK:
        clear_mps_cache(synchronize=True)
        clear_mlx_cache()


def _has_active_requests(model_adapter: Any) -> bool:
    active_reqs = getattr(model_adapter, "active_requests", 0)
    return isinstance(active_reqs, int) and not isinstance(active_reqs, bool) and active_reqs > 0


def _unload_critique_models(force: bool = False) -> None:
    """Safely unloads UniPercept and Gemma adapters and frees GPU caches."""
    uni_adapter = None
    gemma_adapter = None
    try:
        from services.unipercept_adapter import get_unipercept_adapter

        uni_adapter = get_unipercept_adapter()
        if hasattr(uni_adapter, "unload_model"):
            uni_adapter.unload_model()
    except Exception as unload_err:
        print(f"[ChatService] Error unloading UniPercept model: {unload_err}", flush=True)

    try:
        gemma_adapter = get_gemma_adapter()
        should_unload = force or not _has_active_requests(gemma_adapter)
        if should_unload and hasattr(gemma_adapter, "unload_model"):
            gemma_adapter.unload_model()
    except Exception as unload_err:
        print(f"[ChatService] Error unloading Gemma model: {unload_err}", flush=True)

    if not _has_active_requests(uni_adapter) and not _has_active_requests(gemma_adapter):
        _clear_device_caches()


def _fetch_critiques_from_db(photo_ids: Optional[List[str]]) -> List[Dict[str, Any]]:
    return fetch_critiques_with_session(SessionLocal, photo_ids)


def _run_full_ensemble_sync(
    adapter: Any,
    file_path: str,
    photo_metadata: dict,
    photo_id: str,
    run_id: Optional[int] = None,
) -> dict[str, Any]:
    from services.critique_status import invoke_with_optional_kwargs

    return invoke_with_optional_kwargs(
        adapter.generate_full_ensemble_critique,
        file_path,
        photo_metadata,
        photo_id,
        optional_kwargs={"run_id": run_id},
        f_number=photo_metadata.get("f_number") if photo_metadata else None,
        iso=photo_metadata.get("iso") if photo_metadata else None,
    )


def _generate_perceptual_critique_sync(
    critique_image: Any,
    perceptual_anchor: str,
    scores_dict: Optional[dict],
    metadata: dict,
    photo_id: str,
    run_id: Optional[int] = None,
) -> str:
    from services.critique_status import invoke_with_optional_kwargs

    return invoke_with_optional_kwargs(
        get_gemma_adapter().generate_perceptual_critique,
        optional_kwargs={"run_id": run_id},
        image_path=critique_image,
        perceptual_anchor=perceptual_anchor,
        scores_dict=scores_dict,
        metadata=metadata,
        photo_id=photo_id,
    )


def _generate_deep_critique_sync(
    file_path: str,
    photo_metadata: dict,
    photo_id: str,
    run_id: Optional[int] = None,
) -> str:
    from services.critique_status import invoke_with_optional_kwargs

    return invoke_with_optional_kwargs(
        get_gemma_adapter().generate_deep_critique,
        file_path,
        photo_metadata,
        photo_id,
        optional_kwargs={"run_id": run_id},
    )


def _format_critique_sync(
    critique_text: str,
    photo_metadata: dict,
    photo_id: str,
    run_id: Optional[int] = None,
) -> str:
    from services.critique_status import invoke_with_optional_kwargs

    return invoke_with_optional_kwargs(
        get_gemma_adapter().format_and_structure_critique,
        critique_text,
        photo_metadata,
        photo_id,
        optional_kwargs={"run_id": run_id},
    )


def _generate_critique_summary_sync(critiques_list: List[Dict[str, Any]]) -> str:
    return get_gemma_adapter().generate_critique_summary(critiques_list)


async def _run_unipercept_stage(
    file_path: str,
    photo_metadata: dict,
    photo_id: str,
    run_id: Optional[int] = None,
) -> dict[str, Any]:
    from services.critique_status import critique_status_manager
    from services.unipercept_adapter import get_unipercept_adapter

    adapter = await asyncio.to_thread(get_unipercept_adapter)
    try:
        ensemble_output = await asyncio.to_thread(
            _run_full_ensemble_sync,
            adapter,
            file_path,
            photo_metadata,
            photo_id,
            run_id,
        )
        critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        return ensemble_output
    finally:
        if critique_status_manager.is_active_run(photo_id, run_id):
            await asyncio.to_thread(adapter.unload_model)


def _normalize_scores_dict(ensemble_output: dict[str, Any]) -> tuple[str, Optional[dict]]:
    raw_en = ensemble_output.get("critique", "")
    scores_dict = ensemble_output.get("scores", {})
    quality_score = ensemble_output.get("quality_score")
    if scores_dict and scores_dict.get("overall") is None and quality_score is not None:
        scores_dict["overall"] = quality_score
    return raw_en, scores_dict


def _format_fallback_critique(raw_en: str, scores_dict: Optional[dict]) -> str:
    return f"{format_score_info_text(scores_dict)}{raw_en}" if scores_dict else raw_en


def _prepend_scoreboard_if_needed(critique_text: str, scores_dict: Optional[dict]) -> str:
    if scores_dict and "앙상블 비평 스코어보드" not in critique_text:
        return f"{format_score_info_text(scores_dict)}{critique_text}"
    return critique_text


async def _run_gemma_perceptual_stage(
    file_path: str,
    photo_metadata: dict,
    photo_id: str,
    ensemble_output: dict[str, Any],
    run_id: Optional[int] = None,
) -> tuple[str, Optional[dict], Optional[str]]:
    from services.critique_status import CritiqueCancelledException, critique_status_manager

    raw_en, scores_dict = _normalize_scores_dict(ensemble_output)
    try:
        critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        critique_image = ensemble_output.get("pil_img") or file_path
        critique_text = await asyncio.to_thread(
            _generate_perceptual_critique_sync,
            critique_image, raw_en, scores_dict, photo_metadata, photo_id, run_id,
        )
        critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        if not critique_text or not critique_text.strip():
            raise RuntimeError("Gemma perceptual critique returned empty output.")
        return _prepend_scoreboard_if_needed(critique_text, scores_dict), scores_dict, raw_en
    except CritiqueCancelledException:
        raise
    except Exception as gemma_err:
        print(f"[ChatService] ⚠️ Gemma perceptual critique failed ({gemma_err}), checking fallback...", flush=True)
        if raw_en and raw_en.strip():
            return _format_fallback_critique(raw_en, scores_dict), scores_dict, raw_en
        raise


def _release_unipercept_failure_memory() -> None:
    """Runs GC and synchronizes MPS cache under GPU_LOCK before Gemma 4 fallback."""
    gc.collect()
    with GPU_LOCK:
        clear_mps_cache(synchronize=True)


async def _execute_unipercept_critique_pipeline(
    file_path: str,
    photo_metadata: dict,
    photo_id: str,
    run_id: Optional[int] = None,
    engine_outcome: Optional[Dict[str, str]] = None,
) -> tuple[str, Optional[dict], Optional[str]]:
    from services.critique_status import CritiqueCancelledException

    ensemble_output: Optional[dict[str, Any]] = None
    uni_err_msg: Optional[str] = None
    try:
        ensemble_output = await _run_unipercept_stage(file_path, photo_metadata, photo_id, run_id=run_id)
    except CritiqueCancelledException:
        raise
    except Exception as uni_err:
        uni_err_msg = str(uni_err)
        clear_exception_frames(uni_err)

    if uni_err_msg is not None:
        print(
            f"[ChatService] ⚠️ UniPercept ensemble failed ({uni_err_msg}). Falling back to Gemma 4 direct critique...",
            flush=True,
        )
        await asyncio.to_thread(_release_unipercept_failure_memory)
        if engine_outcome is not None:
            engine_outcome["engine_used"] = "gemma4"
        return await _execute_gemma_critique_pipeline(file_path, photo_metadata, photo_id, run_id=run_id)

    print("[ChatService] UniPercept ensemble completed. Starting Gemma 4 direct perceptual critique...", flush=True)
    return await _run_gemma_perceptual_stage(file_path, photo_metadata, photo_id, ensemble_output, run_id=run_id)


async def _polish_gemma_critique_draft(
    critique_text: str,
    photo_metadata: dict,
    photo_id: str,
    run_id: Optional[int],
) -> str:
    from services.critique_status import CritiqueCancelledException, critique_status_manager

    try:
        structured = await asyncio.to_thread(
            _format_critique_sync, critique_text, photo_metadata, photo_id, run_id
        )
        critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        return structured
    except CritiqueCancelledException:
        raise
    except Exception as fmt_err:
        print(f"[ChatService] Document structuring fallback to draft: {fmt_err}", flush=True)
        return critique_text


async def _execute_gemma_critique_pipeline(
    file_path: str,
    photo_metadata: dict,
    photo_id: str,
    run_id: Optional[int] = None,
) -> tuple[str, Optional[dict], Optional[str]]:
    from services.critique_status import critique_status_manager
    from services.critique_telemetry import GEMMA_DISPLAY_NAME

    print("[ChatService] Starting Gemma 4 VLM direct critique generation...", flush=True)
    critique_status_manager.update(
        photo_id,
        3,
        DEFAULT_TOTAL_STEPS,
        "Gemma 4 비평 준비 중...",
        50,
        run_id=run_id,
        model_name=GEMMA_DISPLAY_NAME,
        live_scores=None,
        skipped_steps=[1, 2],
    )
    critique_text = await asyncio.to_thread(_generate_deep_critique_sync, file_path, photo_metadata, photo_id, run_id)
    critique_status_manager.check_cancelled(photo_id, run_id=run_id)

    print("[ChatService] Starting Gemma document structuring pass...", flush=True)
    critique_status_manager.update(
        photo_id,
        3,
        DEFAULT_TOTAL_STEPS,
        "리포트 문서 양식 다듬는 중...",
        85,
        run_id=run_id,
        sub_phase="polishing",
        model_name=GEMMA_DISPLAY_NAME,
    )
    final_text = await _polish_gemma_critique_draft(critique_text, photo_metadata, photo_id, run_id)
    return final_text, None, None


def _unpack_pipeline_result(pipeline_result: Any) -> tuple[str, Optional[dict], Optional[str]]:
    if isinstance(pipeline_result, tuple):
        critique_text = pipeline_result[0]
        scores_dict = pipeline_result[1] if len(pipeline_result) > 1 else None
        raw_en = pipeline_result[2] if len(pipeline_result) > 2 else None
        return critique_text, scores_dict, raw_en
    if isinstance(pipeline_result, dict):
        return pipeline_result.get("critique", ""), pipeline_result.get("scores"), pipeline_result.get("raw_en")
    return str(pipeline_result or ""), None, None


def _build_completed_critique_response(
    critique_text: str,
    critique_en: Optional[str],
    scores_tuple: tuple[Optional[float], Optional[float], Optional[float], Optional[float]],
    updated_iso: str,
    engine_used: str,
) -> Dict[str, Any]:
    overall_score, iaa_score, iqa_score, ista_score = scores_tuple
    return {
        "critique": critique_text,
        "critique_en": critique_en,
        "overall_score": overall_score,
        "iaa_score": iaa_score,
        "iqa_score": iqa_score,
        "ista_score": ista_score,
        "critique_updated_at": updated_iso,
        "engine_used": engine_used,
        "status": "completed",
    }


def _emit_saving_critique_status(
    photo_id: str,
    run_id: Optional[int],
    live_scores_reset_kwargs: Dict[str, Any],
) -> None:
    from services.critique_status import critique_status_manager

    critique_status_manager.update(
        photo_id, DEFAULT_TOTAL_STEPS, DEFAULT_TOTAL_STEPS, "비평 결과 저장 중...", 98,
        status="processing", run_id=run_id, sub_phase="saving", **live_scores_reset_kwargs,
    )


def _emit_completed_critique_status(
    photo_id: str,
    run_id: Optional[int],
    critique_text: str,
    critique_en: Optional[str],
    scores_tuple: tuple[Optional[float], Optional[float], Optional[float], Optional[float]],
    updated_iso: str,
    live_scores_reset_kwargs: Dict[str, Any],
) -> None:
    from services.critique_status import critique_status_manager

    overall_score, iaa_score, iqa_score, ista_score = scores_tuple
    critique_status_manager.update(
        photo_id, DEFAULT_TOTAL_STEPS, DEFAULT_TOTAL_STEPS, "비평 완료", 100, status="completed", run_id=run_id,
        critique=critique_text, critique_en=critique_en,
        overall_score=overall_score, iaa_score=iaa_score, iqa_score=iqa_score, ista_score=ista_score,
        critique_updated_at=updated_iso, **live_scores_reset_kwargs,
    )


async def _finalize_critique_success(
    payload: schemas.CritiqueRequest,
    critique_text: str,
    scores_dict: Optional[dict],
    raw_en: Optional[str],
    run_id: Optional[int] = None,
    engine_used: Optional[str] = None,
    require_existing_image: bool = False,
) -> Dict[str, Any]:
    from services.critique_status import critique_status_manager, invoke_with_optional_kwargs

    scores_tuple = _extract_score_floats(scores_dict, critique_text)
    critique_en = raw_en.strip() if (raw_en and isinstance(raw_en, str) and raw_en.strip()) else None
    updated_iso = models.utcnow().isoformat()
    critique_status_manager.check_cancelled(payload.photo_id, run_id=run_id)
    live_scores_reset_kwargs: Dict[str, Any] = {"live_scores": None} if scores_dict is None else {}
    _emit_saving_critique_status(payload.photo_id, run_id, live_scores_reset_kwargs)
    await asyncio.to_thread(
        invoke_with_optional_kwargs,
        _save_critique_to_db,
        payload.photo_id,
        critique_text,
        updated_iso,
        scores_dict,
        raw_en,
        optional_kwargs={"run_id": run_id, "require_existing_image": require_existing_image},
    )
    critique_status_manager.check_cancelled(payload.photo_id, run_id=run_id)
    _emit_completed_critique_status(
        payload.photo_id, run_id, critique_text, critique_en, scores_tuple, updated_iso, live_scores_reset_kwargs
    )
    resolved_engine = engine_used or payload.engine or "unipercept"
    return _build_completed_critique_response(critique_text, critique_en, scores_tuple, updated_iso, resolved_engine)


def _build_cancelled_response(engine_used: Optional[str] = None) -> Dict[str, Any]:
    return {
        "critique": "",
        "critique_en": None,
        "overall_score": None,
        "iaa_score": None,
        "iqa_score": None,
        "ista_score": None,
        "critique_updated_at": None,
        "engine_used": engine_used or "unipercept",
        "status": "cancelled",
    }


async def _dispatch_engine_pipeline(
    payload: schemas.CritiqueRequest,
    file_path: str,
    photo_metadata: dict,
    run_id: Optional[int] = None,
    engine_outcome: Optional[Dict[str, str]] = None,
) -> Any:
    requested_engine = payload.engine or "unipercept"
    if engine_outcome is not None:
        engine_outcome["engine_used"] = requested_engine
    if requested_engine == "unipercept":
        from services.critique_status import invoke_with_optional_kwargs

        return await invoke_with_optional_kwargs(
            _execute_unipercept_critique_pipeline,
            file_path,
            photo_metadata,
            payload.photo_id,
            optional_kwargs={"run_id": run_id, "engine_outcome": engine_outcome},
        )
    return await _execute_gemma_critique_pipeline(file_path, photo_metadata, payload.photo_id, run_id=run_id)


async def _unload_on_active_cancellation(photo_id: str, run_id: Optional[int]) -> None:
    from services.critique_status import critique_status_manager

    if not critique_status_manager.is_active_run(photo_id, run_id):
        return
    try:
        await asyncio.to_thread(_unload_critique_models, force=False)
    except asyncio.CancelledError:
        if not critique_status_manager.is_cancelled(photo_id, run_id=run_id):
            raise


async def _handle_pipeline_cancellation(
    photo_id: str,
    run_id: Optional[int],
) -> None:
    from services.critique_status import critique_status_manager

    critique_status_manager.request_cancel_run(photo_id, run_id)
    critique_status_manager.update(
        photo_id, 0, DEFAULT_TOTAL_STEPS, "비평 생성이 사용자에 의해 중단되었습니다.", 0, status="cancelled", run_id=run_id
    )
    await _unload_on_active_cancellation(photo_id, run_id)


async def _load_photo_metadata_or_clear(photo_id: str, run_id: int) -> tuple[str, dict, bool]:
    from services.critique_status import critique_status_manager

    try:
        file_path, photo_metadata = await asyncio.to_thread(_get_photo_and_metadata, photo_id)
        image_existed = await asyncio.to_thread(_check_image_exists_sync, photo_id)
        return file_path, photo_metadata, image_existed
    except ValueError as lookup_err:
        if critique_status_manager.is_active_run(photo_id, run_id):
            critique_status_manager.clear(photo_id)
        raise (
            lookup_err
            if isinstance(lookup_err, PhotoNotFoundError)
            else PhotoNotFoundError(str(lookup_err))
        ) from lookup_err


async def _execute_and_finalize_pipeline(
    payload: schemas.CritiqueRequest,
    effective_run_id: int,
    engine_outcome: Dict[str, str],
) -> Dict[str, Any]:
    from services.critique_status import critique_status_manager

    file_path, photo_metadata, image_existed = await _load_photo_metadata_or_clear(
        payload.photo_id, effective_run_id
    )
    critique_status_manager.check_cancelled(payload.photo_id, run_id=effective_run_id)
    if engine_outcome["engine_used"] == "unipercept":
        critique_status_manager.update(
            payload.photo_id, 1, DEFAULT_TOTAL_STEPS, "점수 산출 중", 5, run_id=effective_run_id
        )
    print(f"[ChatService] Generating photo critique for {payload.photo_id} (Engine: {payload.engine})...", flush=True)
    pipeline_result = await _dispatch_engine_pipeline(
        payload, file_path, photo_metadata, run_id=effective_run_id, engine_outcome=engine_outcome
    )
    critique_status_manager.check_cancelled(payload.photo_id, run_id=effective_run_id)
    critique_text, scores_dict, raw_en = _unpack_pipeline_result(pipeline_result)
    if not critique_text or not critique_text.strip():
        raise RuntimeError("Critique generation resulted in empty or invalid critique.")
    return await _finalize_critique_success(
        payload,
        critique_text,
        scores_dict,
        raw_en,
        run_id=effective_run_id,
        engine_used=engine_outcome["engine_used"],
        require_existing_image=image_existed,
    )


async def _handle_pipeline_error(photo_id: str, effective_run_id: int, pipeline_err: Exception) -> None:
    from services.critique_status import critique_status_manager

    critique_status_manager.update(
        photo_id, 0, DEFAULT_TOTAL_STEPS, f"오류 발생: {str(pipeline_err)}", 0, status="error", run_id=effective_run_id
    )
    if critique_status_manager.is_active_run(photo_id, effective_run_id):
        await asyncio.to_thread(_unload_critique_models, force=True)


async def _run_critique_pipeline(
    payload: schemas.CritiqueRequest,
    run_id: Optional[int] = None,
) -> Dict[str, Any]:
    from services.critique_status import CritiqueCancelledException, critique_status_manager

    effective_run_id = run_id if run_id is not None else critique_status_manager.start_run(payload.photo_id)
    context_token = critique_status_manager.set_run_context(payload.photo_id, effective_run_id)
    critique_status_manager.set_run_started_at(payload.photo_id, run_id=effective_run_id)
    engine_outcome: Dict[str, str] = {"engine_used": payload.engine or "unipercept"}
    try:
        return await _execute_and_finalize_pipeline(payload, effective_run_id, engine_outcome)
    except CritiqueCancelledException:
        await _handle_pipeline_cancellation(payload.photo_id, effective_run_id)
        return _build_cancelled_response(engine_outcome["engine_used"])
    except asyncio.CancelledError:
        if not critique_status_manager.is_cancelled(payload.photo_id, run_id=effective_run_id):
            raise
        await _handle_pipeline_cancellation(payload.photo_id, effective_run_id)
        return _build_cancelled_response(engine_outcome["engine_used"])
    except PhotoNotFoundError:
        raise
    except Exception as pipeline_err:
        await _handle_pipeline_error(payload.photo_id, effective_run_id, pipeline_err)
        raise
    finally:
        critique_status_manager.reset_run_context(context_token)


class ChatService:
    """Public critique service facade preserving task tracking and cancellation contracts."""

    @staticmethod
    def _save_critique_to_db(
        photo_id: str,
        critique_text: str,
        updated_at: Any,
        scores_dict: Optional[Dict[str, Any]] = None,
        raw_en: Optional[str] = None,
        run_id: Optional[int] = None,
        require_existing_image: bool = False,
    ) -> None:
        return _save_critique_to_db(
            photo_id=photo_id,
            critique_text=critique_text,
            updated_at=updated_at,
            scores_dict=scores_dict,
            raw_en=raw_en,
            run_id=run_id,
            require_existing_image=require_existing_image,
        )

    @staticmethod
    def _cancel_task_threadsafe(task: asyncio.Task) -> None:
        loop = task.get_loop() if hasattr(task, "get_loop") else None
        if isinstance(loop, asyncio.AbstractEventLoop) and loop.is_running():
            loop.call_soon_threadsafe(task.cancel)
        else:
            task.cancel()

    @staticmethod
    def unload_critique_models(force: bool = True) -> None:
        """Exposes safe model unload outside task/status locks."""
        _unload_critique_models(force=force)

    @staticmethod
    def critique_deletion_write_lock():
        """Returns the exclusive RWLock context for batch photo/folder deletion."""
        return critique_mutation_write_lock()

    @staticmethod
    def photo_deletion_write_lock(photo_id: str):
        """Returns the per-photo critique mutation lock context for single-photo deletion."""
        return photo_critique_mutation_lock(photo_id)

    @classmethod
    def _invalidate_single_deleted_photo(cls, photo_id: str, status_manager: Any) -> bool:
        try:
            status_manager.bump_deletion_generation(photo_id)
            return cls.cancel_active_critique_if_running(photo_id, unload=False)
        except Exception as cancel_err:
            logger.warning("Failed to cancel active critique for %s: %s", photo_id, cancel_err)
            return False

    @classmethod
    def invalidate_critiques_for_deleted_photos_locked(cls, photo_ids: List[str]) -> bool:
        """Bumps deletion generation and cancels active critiques right after SQLite commit."""
        from services.critique_status import critique_status_manager

        cancelled_any = False
        for photo_id in photo_ids:
            if cls._invalidate_single_deleted_photo(photo_id, critique_status_manager):
                cancelled_any = True
        return cancelled_any

    @classmethod
    def _clear_single_deleted_photo(cls, photo_id: str, status_manager: Any) -> bool:
        was_running = False
        try:
            was_running = cls.cancel_active_critique_if_running(photo_id, unload=False)
            status_manager.clear(photo_id)
        except Exception as clear_err:
            logger.warning("Failed to clear critique status for %s: %s", photo_id, clear_err)
        return was_running

    @classmethod
    def _unload_critique_models_safely(cls) -> None:
        try:
            cls.unload_critique_models(force=True)
        except Exception as unload_err:
            logger.warning("Failed to unload critique models after deletion: %s", unload_err)

    @classmethod
    def finalize_deleted_photo_critiques(
        cls,
        photo_ids: List[str],
        *,
        pre_cancelled_unload: bool = False,
    ) -> None:
        """Cancels remaining active critiques, clears statuses, and guarantees model unload."""
        from services.critique_status import critique_status_manager

        needs_unload = pre_cancelled_unload
        try:
            for photo_id in photo_ids:
                if cls._clear_single_deleted_photo(photo_id, critique_status_manager):
                    needs_unload = True
        finally:
            if needs_unload:
                cls._unload_critique_models_safely()

    @classmethod
    def delete_critique(cls, photo_id: str, db: Session) -> None:
        """Cancels active critique, clears stored DB critique/status, and guarantees model unload."""
        from repositories.photo_repository import PhotoRepository
        from services.critique_status import critique_status_manager

        was_running = False
        try:
            with photo_critique_mutation_lock(photo_id):
                was_running = cls.cancel_active_critique_if_running(photo_id, unload=False)
                critique_status_manager.bump_deletion_generation(photo_id)
                PhotoRepository(db).delete_critique(photo_id)
                critique_status_manager.clear(photo_id)
        finally:
            if was_running:
                cls.unload_critique_models(force=True)

    @staticmethod
    def cancel_active_critique_if_running(photo_id: str, *, unload: bool = True) -> bool:
        """Cancels an active critique task for photo_id without touching idle Gemma keep-alive."""
        from services.critique_status import critique_status_manager

        with _critique_tasks_lock:
            task = _critique_tasks.get(photo_id)
            has_live_task = task is not None and not task.done()
            has_processing_status = critique_status_manager.is_active_processing(photo_id)
            if not has_live_task and not has_processing_status:
                return False

            critique_status_manager.request_cancel(photo_id)
            popped_task = _critique_tasks.pop(photo_id, None)
            if popped_task and not popped_task.done():
                ChatService._cancel_task_threadsafe(popped_task)

        if unload:
            _unload_critique_models(force=True)
        return True

    @staticmethod
    def cancel_critique(photo_id: str) -> None:
        """Cancels critique task for photo_id and immediately frees model memory from RAM."""
        from services.critique_status import critique_status_manager

        with _critique_tasks_lock:
            critique_status_manager.request_cancel(photo_id)
            task = _critique_tasks.pop(photo_id, None)
            if task and not task.done():
                ChatService._cancel_task_threadsafe(task)
        _unload_critique_models(force=True)

    @staticmethod
    def _get_or_create_critique_task(payload: schemas.CritiqueRequest) -> asyncio.Task:
        from services.critique_status import critique_status_manager

        photo_id = payload.photo_id
        with _critique_tasks_lock:
            existing_task = _critique_tasks.get(photo_id)
            if existing_task and not existing_task.done():
                return existing_task

            run_id = critique_status_manager.start_run(photo_id)
            task = asyncio.create_task(_run_critique_pipeline(payload, run_id=run_id))
            setattr(task, "_critique_run_id", run_id)
            _critique_tasks[photo_id] = task

            if hasattr(task, "add_done_callback"):
                task.add_done_callback(
                    lambda finished_task: ChatService._cleanup_done_task(photo_id, finished_task)
                )
            return task

    @staticmethod
    def _cleanup_done_task(photo_id: str, finished_task: asyncio.Task) -> None:
        with _critique_tasks_lock:
            if _critique_tasks.get(photo_id) is finished_task:
                del _critique_tasks[photo_id]

    @staticmethod
    async def generate_photo_critique(payload: schemas.CritiqueRequest) -> Dict[str, Any]:
        """Generates deep photo critique shielded against client sleep/disconnect."""
        from services.critique_status import critique_status_manager

        photo_id = payload.photo_id
        task = ChatService._get_or_create_critique_task(payload)
        run_id = getattr(task, "_critique_run_id", None)
        try:
            return await asyncio.shield(task)
        except asyncio.CancelledError:
            if task.cancelled() and critique_status_manager.is_cancelled(photo_id, run_id=run_id):
                await _handle_pipeline_cancellation(photo_id, run_id)
                return _build_cancelled_response(payload.engine or "unipercept")
            raise
        finally:
            if task.done():
                ChatService._cleanup_done_task(photo_id, task)

    @staticmethod
    async def generate_critique_summary(payload: Optional[schemas.CritiqueSummaryRequest] = None) -> Dict[str, Any]:
        """Generates an aggregated summary report for photo critiques using Gemma LLM."""
        critiques_list = await asyncio.to_thread(
            _fetch_critiques_from_db,
            payload.photo_ids if payload else None,
        )
        summary_text = await asyncio.to_thread(_generate_critique_summary_sync, critiques_list)
        now_utc = models.utcnow()
        return {
            "summary": summary_text,
            "total_critiques_analyzed": len(critiques_list),
            "created_at": now_utc.isoformat(),
        }
