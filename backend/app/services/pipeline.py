import logging
import os
from abc import ABC, abstractmethod
from typing import Any, Callable, Dict, Optional, Union
from utils.image import extract_metadata
from services.photo import generate_and_cache_thumbnail, get_thumbnail_path
from services.ai_factory import get_siglip_adapter, get_gemma_adapter

logger = logging.getLogger("focal_node.pipeline")


class PipelineContext:
    def __init__(self, file_path: str, image_id: Optional[str] = None):
        self.file_path: str = file_path
        self.file_size: int = os.path.getsize(file_path) if os.path.exists(file_path) else 0
        self.file_mtime: float = os.path.getmtime(file_path) if os.path.exists(file_path) else 0.0
        self.image_id: str = image_id or ""
        self.metadata: Dict[str, Any] = {}
        self.embedding: list[float] = []
        self.ai_result: Dict[str, Any] = {}
        self.status: str = "success"  # "success", "skipped", "error"
        self.error_message: Optional[str] = None
        self.created_thumbnail_path: Optional[str] = None


def _remove_file_if_present(file_path: Optional[str]) -> None:
    """Removes a newly created artifact file when pipeline execution fails or cancels."""
    if not file_path:
        return
    try:
        os.remove(file_path)
    except FileNotFoundError:
        logger.debug("[Pipeline] Cleanup skipped; file already absent: %s", file_path)
    except OSError as remove_err:
        logger.warning("[Pipeline] Failed to remove orphan thumbnail %s: %s", file_path, remove_err)


def _cleanup_created_thumbnail(ctx: PipelineContext) -> None:
    """Deletes any thumbnail created during the current pipeline run and clears tracking."""
    created_path = ctx.created_thumbnail_path
    if not created_path:
        return
    ctx.created_thumbnail_path = None
    _remove_file_if_present(created_path)


class PipelineStep(ABC):
    @abstractmethod
    def execute(self, ctx: PipelineContext) -> bool:
        """Executes step. Returns True to continue pipeline, False to stop early."""
        pass


class HashStep(PipelineStep):
    def execute(self, ctx: PipelineContext) -> bool:
        if not ctx.image_id:
            from services.indexing_service import calculate_sha256
            ctx.image_id = calculate_sha256(ctx.file_path)
        return True


class ThumbnailStep(PipelineStep):
    def execute(self, ctx: PipelineContext) -> bool:
        thumb_path = get_thumbnail_path(ctx.image_id) if ctx.image_id else None
        existed_before = bool(thumb_path and os.path.exists(thumb_path))
        try:
            generate_and_cache_thumbnail(ctx.file_path, ctx.image_id)
            if thumb_path and not existed_before and os.path.exists(thumb_path):
                ctx.created_thumbnail_path = thumb_path
            return True
        except Exception as thumb_err:
            if thumb_path and not existed_before:
                _remove_file_if_present(thumb_path)
            print(f"[Pipeline ThumbnailStep] Error for {ctx.file_path}: {thumb_err}", flush=True)
            ctx.status = "error"
            ctx.error_message = str(thumb_err) or type(thumb_err).__name__
            return False


class EXIFExtractStep(PipelineStep):
    def execute(self, ctx: PipelineContext) -> bool:
        try:
            ctx.metadata = extract_metadata(ctx.file_path)
            return True
        except Exception as exif_err:
            print(f"[Pipeline EXIFExtractStep] Error for {ctx.file_path}: {exif_err}", flush=True)
            ctx.metadata = {}
            return True


class AIInferenceStep(PipelineStep):
    def execute(self, ctx: PipelineContext) -> bool:
        try:
            siglip_adapter = get_siglip_adapter()
            ctx.embedding = siglip_adapter.get_image_embedding(ctx.file_path)
            siglip_hints = siglip_adapter.get_zero_shot_hints(ctx.embedding)
            ctx.ai_result = get_gemma_adapter().generate_caption_and_tags(
                ctx.file_path, ctx.metadata, siglip_hints=siglip_hints
            )
            return True
        except Exception as ai_err:
            print(f"[Pipeline AIInferenceStep] Error for {ctx.file_path}: {ai_err}", flush=True)
            ctx.status = "error"
            ctx.error_message = str(ai_err) or type(ai_err).__name__
            return False


def _build_pipeline_payload(ctx: PipelineContext) -> Dict[str, Any]:
    """Packages completed PipelineContext fields into an atomic DB registration payload."""
    image_payload = {
        "id": ctx.image_id,
        "parent_dir": os.path.dirname(ctx.file_path),
        "file_path": ctx.file_path,
        "file_name": os.path.basename(ctx.file_path),
        "file_size": ctx.file_size,
        "file_mtime": ctx.file_mtime,
        "mime_type": ctx.metadata.get("mime_type", "image/jpeg"),
    }
    metadata_payload = {
        "width": ctx.metadata.get("width"),
        "height": ctx.metadata.get("height"),
        "color_space": ctx.metadata.get("color_space"),
        "camera_model": ctx.metadata.get("camera_model"),
        "lens_model": ctx.metadata.get("lens_model"),
        "f_number": ctx.metadata.get("f_number"),
        "focal_length": ctx.metadata.get("focal_length"),
        "focal_length_35mm": ctx.metadata.get("focal_length_35mm"),
        "crop_factor": ctx.metadata.get("crop_factor"),
        "sensor_format": ctx.metadata.get("sensor_format"),
        "shutter_speed": ctx.metadata.get("shutter_speed"),
        "iso": ctx.metadata.get("iso"),
        "capture_date": ctx.metadata.get("capture_date"),
    }
    ai_payload = {
        "caption": ctx.ai_result.get("caption", ""),
        "tags": ctx.ai_result.get("tags", []),
        "aesthetic_tags": ctx.ai_result.get("aesthetic_tags", []),
        "is_user_edited": False,
    }
    payload: Dict[str, Any] = {
        "image_data": image_payload,
        "metadata_data": metadata_payload,
        "ai_data": ai_payload,
        "embedding": ctx.embedding,
    }
    if ctx.created_thumbnail_path:
        payload["_created_thumbnail_path"] = ctx.created_thumbnail_path
    return payload


class IndexingPipeline:
    def __init__(self):
        self.steps: list[PipelineStep] = [
            HashStep(),
            ThumbnailStep(),
            EXIFExtractStep(),
            AIInferenceStep(),
        ]
        self.last_error: Optional[str] = None

    def run(
        self,
        file_path: str,
        image_id: Optional[str] = None,
        should_cancel: Optional[Callable[[], bool]] = None,
    ) -> Union[Dict[str, Any], str]:
        self.last_error = None
        ctx = PipelineContext(file_path, image_id=image_id)
        try:
            for step in self.steps:
                if should_cancel is not None and should_cancel():
                    _cleanup_created_thumbnail(ctx)
                    return "cancelled"
                step_ok = step.execute(ctx)
                if not step_ok or ctx.status == "error":
                    self.last_error = ctx.error_message
                    _cleanup_created_thumbnail(ctx)
                    return "error"
            return _build_pipeline_payload(ctx)
        except BaseException:
            _cleanup_created_thumbnail(ctx)
            raise
