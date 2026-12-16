"""MLX-based Gemma 4 VLM adapter and SigLIP2Adapter compatibility re-export."""

from dataclasses import dataclass, field
import gc
import logging
import math
import os
import sys
import time
from typing import Any, Optional

from core.ports import ImageCaptioningPort
from services.base_model import (
    BaseKeepAliveModel,
    GPU_LOCK,
    acquire_gpu_excluding_peer,
    clear_exception_frames,
    clear_mlx_cache,
)
from services.critique_status import DEFAULT_TOTAL_STEPS
from services.siglip_adapter import SigLIP2Adapter

logger = logging.getLogger("focal_node.mlx_adapters")

__all__ = ["SigLIP2Adapter", "GemmaAdapter"]


def _configure_frozen_metal_path() -> None:
    """Resolves bundled mlx.metallib path in frozen PyInstaller builds."""
    if not getattr(sys, "frozen", False) or "MLX_METAL_PATH" in os.environ:
        return
    exe_dir = os.path.dirname(sys.executable)
    candidates = (
        os.path.join(exe_dir, "_internal", "mlx", "lib", "mlx.metallib"),
        os.path.join(exe_dir, "_internal", "mlx.metallib"),
        os.path.join(exe_dir, "mlx.metallib"),
        os.path.join(exe_dir, "..", "Resources", "_internal", "mlx", "lib", "mlx.metallib"),
        os.path.join(exe_dir, "..", "Resources", "binaries", "_internal", "mlx", "lib", "mlx.metallib"),
    )
    for candidate in candidates:
        if os.path.exists(candidate):
            os.environ["MLX_METAL_PATH"] = candidate
            return


def _link_single_safetensor(src_path: str, dst_path: str) -> None:
    """Delegates single safetensor linking with dangling-symlink and relative-path safety."""
    from services.model_downloader import _link_nested_safetensor

    _link_nested_safetensor(src_path, dst_path)


def _link_subfolder_safetensors(model_id: str) -> None:
    """Links nested *.safetensors files to top-level directory so mlx_vlm.load discovers them."""
    try:
        from huggingface_hub import snapshot_download
        from services.model_downloader import ensure_nested_safetensors_linked

        model_dir = model_id if os.path.exists(model_id) else snapshot_download(repo_id=model_id, local_files_only=True)
        ensure_nested_safetensors_linked(model_dir)
    except Exception as link_err:
        logger.warning("[GemmaAdapter] Subfolder safetensors link warning: %s", link_err)


def _get_loaded_unipercept_peer() -> Optional[BaseKeepAliveModel]:
    uni_mod = sys.modules.get("services.unipercept_adapter") or sys.modules.get("app.services.unipercept_adapter")
    return getattr(uni_mod, "_unipercept_adapter_instance", None) if uni_mod is not None else None


def _resolve_image_input(image_path: Any) -> Any:
    """Decodes RAW photos or passes standard images/PIL objects outside GPU_LOCK (Rule 2.4)."""
    from PIL import Image
    from utils.image import decode_raw_to_pil, is_raw_image

    if isinstance(image_path, Image.Image):
        return image_path
    if is_raw_image(image_path):
        return decode_raw_to_pil(image_path, min_dimension=1024)
    return image_path


def _extract_stream_positive_int(raw_value: Any) -> Optional[int]:
    if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
        return None
    if not math.isfinite(float(raw_value)) or raw_value <= 0:
        return None
    return int(raw_value)


def _extract_stream_non_negative_float(raw_value: Any) -> Optional[float]:
    if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
        return None
    numeric_value = float(raw_value)
    if not math.isfinite(numeric_value) or numeric_value < 0:
        return None
    return round(numeric_value, 1)


def _close_stream_safely(stream_iter: Any) -> None:
    close_fn = getattr(stream_iter, "close", None)
    if not callable(close_fn):
        return
    try:
        close_fn()
    except Exception as close_err:
        logger.debug("Stream close notice: %s", close_err)


def _extract_stream_chunk_text(chunk: Any) -> str:
    raw_text = chunk.text if hasattr(chunk, "text") else chunk
    return "" if raw_text is None else str(raw_text)


def _compute_stream_progress(
    generated_tokens: int,
    expected_tokens: int,
    milestone_floor: int,
    progress_start: int,
    progress_cap: int,
) -> int:
    from services.critique_telemetry import compute_asymptotic_token_progress, compute_gemma_progress

    if progress_start == 55 and progress_cap == 96:
        return compute_gemma_progress(generated_tokens, expected_tokens, milestone_floor=milestone_floor)
    asymptotic_pct = compute_asymptotic_token_progress(
        generated_tokens, expected_tokens, start_pct=progress_start, hard_cap_pct=progress_cap
    )
    return min(progress_cap, max(milestone_floor, asymptotic_pct))


@dataclass
class _GemmaStreamState:
    """Tracks monotonic telemetry and section milestones across stream_generate chunks."""

    progress_start: int
    progress_cap: int
    expected_tokens: int
    current_message: str
    stream_sub_phase: str = "generating"
    detector: Optional[Any] = None
    throttler: Optional[Any] = None
    chunks: list[str] = field(default_factory=list)
    generated_tokens: int = 0
    prompt_tokens: Optional[int] = None
    prompt_tps: Optional[float] = None
    tokens_per_sec: Optional[float] = None
    last_progress: int = 0

    def __post_init__(self) -> None:
        self.last_progress = self.progress_start


def _emit_gemma_loading_status(
    photo_id: Optional[str], run_id: Optional[int], step: int, progress: int
) -> None:
    if not photo_id:
        return
    from services.critique_status import critique_status_manager
    from services.critique_telemetry import GEMMA_DISPLAY_NAME

    critique_status_manager.update(
        photo_id,
        step,
        DEFAULT_TOTAL_STEPS,
        f"{GEMMA_DISPLAY_NAME} 메모리 적재 중",
        progress,
        run_id=run_id,
        sub_phase="loading_model",
        model_name=GEMMA_DISPLAY_NAME,
        model_cache_hit=False,
    )


def _emit_gemma_stream_status(
    photo_id: Optional[str],
    run_id: Optional[int],
    step: int,
    total_steps: int,
    sub_phase: str,
    state: _GemmaStreamState,
    model_cache_hit: Optional[bool] = None,
) -> None:
    if not photo_id:
        return
    from services.critique_status import critique_status_manager
    from services.critique_telemetry import GEMMA_DISPLAY_NAME

    is_generating = sub_phase == "generating"
    has_token_metrics = is_generating or (sub_phase == "polishing" and state.generated_tokens > 0)
    active_section = (
        state.detector.current_section_index
        if is_generating and state.detector is not None
        else None
    )
    extra_kwargs: dict[str, Any] = {"model_cache_hit": model_cache_hit} if model_cache_hit is not None else {}
    critique_status_manager.update(
        photo_id, step, total_steps, state.current_message, state.last_progress,
        run_id=run_id, sub_phase=sub_phase, model_name=GEMMA_DISPLAY_NAME,
        generated_tokens=state.generated_tokens if has_token_metrics else None,
        expected_tokens=state.expected_tokens,
        tokens_per_sec=state.tokens_per_sec if has_token_metrics else None,
        prompt_tokens=state.prompt_tokens, prompt_tps=state.prompt_tps,
        active_section=active_section, **extra_kwargs,
    )


def _update_stream_token_metrics(state: _GemmaStreamState, chunk: Any, chunk_text: str) -> bool:
    prev_tokens = state.generated_tokens
    chunk_gen_tokens = _extract_stream_positive_int(getattr(chunk, "generation_tokens", None))
    if chunk_gen_tokens is not None:
        state.generated_tokens = max(state.generated_tokens, chunk_gen_tokens)
    elif chunk_text:
        state.generated_tokens += 1
    chunk_prompt_tokens = _extract_stream_positive_int(getattr(chunk, "prompt_tokens", None))
    if chunk_prompt_tokens is not None:
        state.prompt_tokens = chunk_prompt_tokens
    chunk_prompt_tps = _extract_stream_non_negative_float(getattr(chunk, "prompt_tps", None))
    if chunk_prompt_tps is not None:
        state.prompt_tps = chunk_prompt_tps
    chunk_gen_tps = _extract_stream_non_negative_float(getattr(chunk, "generation_tps", None))
    if chunk_gen_tps is not None:
        state.tokens_per_sec = chunk_gen_tps
    return prev_tokens == 0 and state.generated_tokens > 0


def _apply_stream_chunk(state: _GemmaStreamState, chunk: Any) -> tuple[bool, bool]:
    chunk_text = _extract_stream_chunk_text(chunk)
    state.chunks.append(chunk_text)
    was_first_token = _update_stream_token_metrics(state, chunk, chunk_text)
    did_advance = False
    current_floor = state.progress_start
    if state.detector is not None:
        milestone_msg, milestone_floor, did_advance = state.detector.feed(chunk_text)
        state.current_message = milestone_msg
        current_floor = max(state.progress_start, min(state.progress_cap, milestone_floor))
    computed_pct = _compute_stream_progress(
        state.generated_tokens, state.expected_tokens, current_floor, state.progress_start, state.progress_cap
    )
    state.last_progress = max(state.last_progress, computed_pct)
    return was_first_token, did_advance


def _build_stream_state(
    progress_start: int,
    progress_cap: int,
    initial_message: str,
    use_section_milestones: bool,
    stream_sub_phase: str = "generating",
) -> _GemmaStreamState:
    from services.critique_telemetry import (
        EMA_KEY_GEMMA_OUTPUT,
        CritiqueSectionMilestoneDetector,
        TelemetryThrottler,
        telemetry_ema_store,
    )

    return _GemmaStreamState(
        progress_start=progress_start,
        progress_cap=progress_cap,
        expected_tokens=telemetry_ema_store.get_expected_tokens(EMA_KEY_GEMMA_OUTPUT),
        current_message=initial_message,
        stream_sub_phase=stream_sub_phase,
        detector=CritiqueSectionMilestoneDetector() if use_section_milestones else None,
        throttler=TelemetryThrottler(),
    )


def _finalize_stream_telemetry(
    photo_id: Optional[str],
    run_id: Optional[int],
    step: int,
    total_steps: int,
    state: _GemmaStreamState,
    generated_tokens: int,
    record_ema: bool,
    output_text: str,
) -> None:
    if not photo_id:
        return
    from services.critique_status import critique_status_manager
    from services.critique_telemetry import EMA_KEY_GEMMA_OUTPUT, telemetry_ema_store

    critique_status_manager.check_cancelled(photo_id, run_id=run_id)
    _emit_gemma_stream_status(photo_id, run_id, step, total_steps, state.stream_sub_phase, state)
    if record_ema and generated_tokens > 0 and output_text.strip():
        telemetry_ema_store.record_token_count(EMA_KEY_GEMMA_OUTPUT, generated_tokens)


def _clear_mlx_cache_locked() -> None:
    """Collects garbage and clears MLX Metal cache under GPU_LOCK."""
    gc.collect()
    with GPU_LOCK:
        clear_mlx_cache()


def _recover_from_mlx_runtime_error(err: RuntimeError) -> None:
    """Clears exception traceback frames before GC and MLX cache release (GOTCHA-14)."""
    clear_exception_frames(err)
    _clear_mlx_cache_locked()


class GemmaAdapter(BaseKeepAliveModel, ImageCaptioningPort):
    """Lazy-loaded Gemma 4 12B MLX VLM adapter with 60s keep-alive cache."""

    def __init__(self):
        super().__init__("GemmaAdapter", keep_alive_timeout=60.0)
        self.model_id = "mlx-community/gemma-4-12B-it-8bit"
        self.model = None
        self.processor = None

    def _load_model_locked(self) -> None:
        """Assumes caller holds GPU_LOCK -> self.lock in strict hierarchy order."""
        if self.model is not None and self.processor is not None:
            self.last_used_time = time.time()
            self._start_keep_alive_timer_locked()
            return

        print(f"[GemmaAdapter] Lazy loading model {self.model_id} via mlx_vlm...", flush=True)
        _configure_frozen_metal_path()
        _link_subfolder_safetensors(self.model_id)

        from mlx_vlm import load

        self.model, self.processor = load(self.model_id)
        print("[GemmaAdapter] Model loaded successfully.", flush=True)
        self.last_used_time = time.time()
        self._start_keep_alive_timer_locked()

    def _emit_cold_loading_if_needed(
        self, photo_id: Optional[str], run_id: Optional[int], step: int, progress: int
    ) -> None:
        if photo_id and (self.model is None or self.processor is None):
            _emit_gemma_loading_status(photo_id, run_id, step, progress)

    def _acquire_model_request(
        self,
        photo_id: Optional[str] = None,
        run_id: Optional[int] = None,
        loading_step: int = 3,
        loading_progress: int = 50,
    ) -> bool:
        """Acquires GPU_LOCK -> self.lock after unloading idle peer; returns True on cache hit."""
        cache_hit = [True]

        def _before_load() -> None:
            if self.model is None or self.processor is None:
                cache_hit[0] = False
                self._emit_cold_loading_if_needed(photo_id, run_id, loading_step, loading_progress)

        self._acquire_with_peer_exclusion(
            _get_loaded_unipercept_peer,
            photo_id=photo_id,
            run_id=run_id,
            on_before_load=_before_load,
        )
        return cache_hit[0]

    def _release_model_request(self, photo_id: Optional[str] = None, run_id: Optional[int] = None) -> None:
        """Decrements active_requests and unloads model if cancelled or unload was deferred."""
        self._release_request_slot(photo_id, run_id=run_id)

    def _ensure_model_ready_for_generation(
        self,
        photo_id: Optional[str],
        run_id: Optional[int] = None,
        loading_step: int = 3,
        loading_progress: int = 50,
    ) -> None:
        """Checks cancellation and ensures model/processor are loaded under GPU_LOCK -> self.lock."""
        from services.critique_status import critique_status_manager

        with self.lock:
            if photo_id:
                critique_status_manager.check_cancelled(photo_id, run_id=run_id)
            if self.model is not None and self.processor is not None:
                return
            self._emit_cold_loading_if_needed(photo_id, run_id, loading_step, loading_progress)
            self._load_model_locked()
            self._abort_if_cancelled_after_load_locked(photo_id, run_id=run_id)

    def _build_vlm_gen_kwargs(
        self, messages: list, image_input: Any = None, max_tokens: Optional[int] = None
    ) -> dict[str, Any]:
        tokenizer = self.processor.tokenizer if hasattr(self.processor, "tokenizer") else self.processor
        prompt = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        gen_kwargs: dict[str, Any] = {"prompt": prompt, "verbose": False}
        if image_input is not None:
            gen_kwargs["image"] = image_input
        if max_tokens is not None:
            gen_kwargs["max_tokens"] = max_tokens
        return gen_kwargs

    def _run_mlx_vlm_generation(
        self,
        messages: list,
        image_input: Any = None,
        max_tokens: Optional[int] = None,
        clear_cache_before: bool = False,
        photo_id: Optional[str] = None,
        run_id: Optional[int] = None,
    ) -> str:
        from mlx_vlm import generate

        with acquire_gpu_excluding_peer(_get_loaded_unipercept_peer, photo_id=photo_id, run_id=run_id):
            self._ensure_model_ready_for_generation(photo_id, run_id=run_id)
            if clear_cache_before:
                gc.collect()
                clear_mlx_cache()

            gen_kwargs = self._build_vlm_gen_kwargs(messages, image_input=image_input, max_tokens=max_tokens)
            generation_result = generate(self.model, self.processor, **gen_kwargs)
            return generation_result.text if hasattr(generation_result, "text") else str(generation_result)

    def _handle_stream_chunk(
        self,
        chunk: Any,
        state: _GemmaStreamState,
        photo_id: Optional[str],
        run_id: Optional[int],
        step: int,
        total_steps: int,
    ) -> None:
        if getattr(chunk, "is_draft", False):
            return
        was_first_token, did_advance = _apply_stream_chunk(state, chunk)
        if photo_id and state.throttler.should_emit(force=was_first_token or did_advance):
            _emit_gemma_stream_status(photo_id, run_id, step, total_steps, state.stream_sub_phase, state)

    def _iterate_mlx_stream_chunks(
        self,
        stream_iter: Any,
        state: _GemmaStreamState,
        photo_id: Optional[str],
        run_id: Optional[int],
        step: int,
        total_steps: int,
    ) -> tuple[str, int]:
        from services.critique_status import critique_status_manager

        for chunk in stream_iter:
            if photo_id and critique_status_manager.is_cancelled(photo_id, run_id=run_id):
                _close_stream_safely(stream_iter)
                critique_status_manager.check_cancelled(photo_id, run_id=run_id)
            self._handle_stream_chunk(chunk, state, photo_id, run_id, step, total_steps)
        return "".join(state.chunks), state.generated_tokens

    def _consume_mlx_stream(
        self,
        gen_kwargs: dict[str, Any],
        state: _GemmaStreamState,
        photo_id: Optional[str],
        run_id: Optional[int],
        step: int,
        total_steps: int,
    ) -> tuple[str, int]:
        from mlx_vlm import stream_generate

        stream_iter = stream_generate(self.model, self.processor, **gen_kwargs)
        try:
            return self._iterate_mlx_stream_chunks(
                stream_iter, state, photo_id, run_id, step, total_steps
            )
        finally:
            _close_stream_safely(stream_iter)

    def _prepare_stream_execution_locked(
        self,
        messages: list,
        image_input: Any,
        max_tokens: Optional[int],
        clear_cache_before: bool,
        photo_id: Optional[str],
        run_id: Optional[int],
        step: int,
        progress_start: int,
    ) -> dict[str, Any]:
        loading_progress = 50 if progress_start <= 55 else progress_start
        self._ensure_model_ready_for_generation(
            photo_id, run_id=run_id, loading_step=step, loading_progress=loading_progress
        )
        if clear_cache_before:
            gc.collect()
            clear_mlx_cache()
        return self._build_vlm_gen_kwargs(messages, image_input=image_input, max_tokens=max_tokens)

    def _run_mlx_vlm_stream_generation(
        self, messages: list, image_input: Any = None, max_tokens: Optional[int] = None,
        clear_cache_before: bool = False, photo_id: Optional[str] = None, run_id: Optional[int] = None,
        step: int = 3, total_steps: int = DEFAULT_TOTAL_STEPS, use_section_milestones: bool = False,
        record_ema: bool = False, progress_start: int = 55, progress_cap: int = 96,
        initial_message: str = "비평 작성 준비 중", stream_sub_phase: str = "generating",
        model_cache_hit: Optional[bool] = None,
    ) -> str:
        from services.critique_status import critique_status_manager

        with acquire_gpu_excluding_peer(_get_loaded_unipercept_peer, photo_id=photo_id, run_id=run_id):
            gen_kwargs = self._prepare_stream_execution_locked(
                messages, image_input, max_tokens, clear_cache_before, photo_id, run_id, step, progress_start
            )
            state = _build_stream_state(
                progress_start, progress_cap, initial_message, use_section_milestones, stream_sub_phase=stream_sub_phase
            )
            if photo_id:
                critique_status_manager.check_cancelled(photo_id, run_id=run_id)
                initial_sub_phase = "polishing" if stream_sub_phase == "polishing" else "prefill"
                _emit_gemma_stream_status(
                    photo_id, run_id, step, total_steps, initial_sub_phase, state, model_cache_hit=model_cache_hit
                )
            output_text, generated_tokens = self._consume_mlx_stream(
                gen_kwargs, state, photo_id, run_id, step, total_steps
            )
            _finalize_stream_telemetry(
                photo_id, run_id, step, total_steps, state, generated_tokens, record_ema, output_text
            )
            return output_text

    def generate_caption_and_tags(
        self,
        image_path: str,
        metadata: Optional[dict] = None,
        siglip_hints: Optional[list[str]] = None,
    ) -> dict:
        from services.ai_parser import GEMMA_SYSTEM_PROMPT, format_exif_text, format_siglip_hints_text, parse_gemma_json_output

        prompt_text = f"{format_exif_text(metadata)}{format_siglip_hints_text(siglip_hints)}이 사진을 정밀 분석하여 JSON으로 출력하십시오."
        messages = [
            {"role": "system", "content": GEMMA_SYSTEM_PROMPT},
            {"role": "user", "content": [{"type": "image"}, {"type": "text", "text": prompt_text}]},
        ]
        image_input = _resolve_image_input(image_path)

        self._acquire_model_request()
        try:
            raw_output = self._run_mlx_vlm_generation(messages, image_input=image_input)
        except RuntimeError as err:
            logger.error("[GemmaAdapter] MLX OOM or RuntimeError during inference: %s", err)
            _recover_from_mlx_runtime_error(err)
            raise
        except Exception as err:
            logger.error("[GemmaAdapter] Unexpected inference error: %s", err, exc_info=True)
            raise
        finally:
            self._release_model_request()
        return parse_gemma_json_output(raw_output)

    @staticmethod
    def _build_deep_critique_messages(metadata: Optional[dict]) -> list:
        from services.ai_parser import GEMMA_CRITIQUE_SYSTEM_PROMPT, format_exif_text

        prompt_text = f"{format_exif_text(metadata)}이 사진을 전문가의 시각에서 비평해주십시오."
        return [
            {"role": "system", "content": GEMMA_CRITIQUE_SYSTEM_PROMPT},
            {"role": "user", "content": [{"type": "image"}, {"type": "text", "text": prompt_text}]},
        ]

    def _execute_deep_critique_generation(
        self,
        messages: list,
        image_input: Any,
        photo_id: Optional[str],
        run_id: Optional[int],
        model_cache_hit: Optional[bool] = None,
    ) -> str:
        from services.ai_parser import sanitize_critique_summary_line
        from services.critique_status import CritiqueCancelledException, critique_status_manager

        try:
            if photo_id:
                critique_status_manager.check_cancelled(photo_id, run_id=run_id)
            raw_output = self._run_mlx_vlm_stream_generation(
                messages, image_input=image_input, photo_id=photo_id, run_id=run_id,
                step=3, total_steps=DEFAULT_TOTAL_STEPS, use_section_milestones=True, record_ema=True,
                progress_start=55, progress_cap=84, initial_message="비평 작성 준비 중",
                model_cache_hit=model_cache_hit,
            )
            cleaned_output = sanitize_critique_summary_line((raw_output or "").strip())
            if not cleaned_output:
                raise RuntimeError("Gemma deep critique returned empty output.")
            return cleaned_output
        except CritiqueCancelledException:
            raise
        except RuntimeError as err:
            logger.error("[GemmaAdapter] MLX OOM or RuntimeError during deep critique: %s", err)
            _recover_from_mlx_runtime_error(err)
            raise

    def generate_deep_critique(
        self,
        image_path: str,
        metadata: Optional[dict] = None,
        photo_id: Optional[str] = None,
        run_id: Optional[int] = None,
    ) -> str:
        from services.critique_status import critique_status_manager

        effective_run_id = critique_status_manager.resolve_run_id(photo_id, run_id) if photo_id else run_id
        if photo_id:
            critique_status_manager.check_cancelled(photo_id, run_id=effective_run_id)
        messages = self._build_deep_critique_messages(metadata)
        image_input = _resolve_image_input(image_path)
        if photo_id:
            critique_status_manager.check_cancelled(photo_id, run_id=effective_run_id)

        was_cache_hit = self._acquire_model_request(
            photo_id, run_id=effective_run_id, loading_step=3, loading_progress=50
        )
        try:
            return self._execute_deep_critique_generation(
                messages, image_input, photo_id, effective_run_id, model_cache_hit=was_cache_hit
            )
        finally:
            self._release_model_request(photo_id, run_id=effective_run_id)

    @staticmethod
    def _build_perceptual_critique_messages(
        metadata: Optional[dict],
        scores_dict: Optional[dict],
        perceptual_anchor: Optional[str],
    ) -> list:
        from services.ai_parser import GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT, format_perceptual_critique_user_prompt

        user_prompt = format_perceptual_critique_user_prompt(
            perceptual_anchor=perceptual_anchor or "",
            scores_dict=scores_dict,
            metadata=metadata,
        )
        return [
            {"role": "system", "content": GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT},
            {"role": "user", "content": [{"type": "image"}, {"type": "text", "text": user_prompt}]},
        ]

    @staticmethod
    def _format_perceptual_output(output: str, scores_dict: Optional[dict]) -> str:
        from services.ai_parser import format_score_info_text, sanitize_critique_summary_line

        if not output:
            raise RuntimeError("Gemma perceptual critique returned empty output.")
        cleaned_output = sanitize_critique_summary_line(output)
        if scores_dict and "앙상블 비평 스코어보드" not in cleaned_output:
            return f"{format_score_info_text(scores_dict)}{cleaned_output}"
        return cleaned_output

    def _execute_perceptual_critique_generation(
        self, messages: list, image_input: Any, scores_dict: Optional[dict],
        photo_id: Optional[str], run_id: Optional[int] = None,
        model_cache_hit: Optional[bool] = None,
    ) -> str:
        from services.critique_status import CritiqueCancelledException, critique_status_manager

        if photo_id:
            critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        try:
            output = self._run_mlx_vlm_stream_generation(
                messages, image_input=image_input, max_tokens=3072, clear_cache_before=True,
                photo_id=photo_id, run_id=run_id, step=3, total_steps=DEFAULT_TOTAL_STEPS,
                use_section_milestones=True, record_ema=True,
                progress_start=55, progress_cap=96, initial_message="비평 작성 준비 중",
                model_cache_hit=model_cache_hit,
            ).strip()
            return self._format_perceptual_output(output, scores_dict)
        except CritiqueCancelledException:
            raise
        except RuntimeError as err:
            logger.error("[GemmaAdapter] MLX OOM during perceptual critique: %s", err)
            _recover_from_mlx_runtime_error(err)
            raise
        except Exception as err:
            logger.error("[GemmaAdapter] Unexpected perceptual critique inference error: %s", err, exc_info=True)
            raise

    def generate_perceptual_critique(
        self, image_path: Any, perceptual_anchor: str, scores_dict: Optional[dict] = None,
        metadata: Optional[dict] = None, photo_id: Optional[str] = None, run_id: Optional[int] = None,
    ) -> str:
        """Generates Korean deep critique grounded in UniPercept perceptual anchor + EXIF."""
        from services.critique_status import critique_status_manager

        effective_run_id = critique_status_manager.resolve_run_id(photo_id, run_id) if photo_id else run_id
        if photo_id:
            critique_status_manager.check_cancelled(photo_id, run_id=effective_run_id)
        image_input = _resolve_image_input(image_path)
        if photo_id:
            critique_status_manager.check_cancelled(photo_id, run_id=effective_run_id)
        messages = self._build_perceptual_critique_messages(metadata, scores_dict, perceptual_anchor)
        was_cache_hit = self._acquire_model_request(
            photo_id, run_id=effective_run_id, loading_step=3, loading_progress=50
        )
        try:
            if photo_id:
                critique_status_manager.check_cancelled(photo_id, run_id=effective_run_id)
            started_at = time.time()
            output = self._execute_perceptual_critique_generation(
                messages, image_input, scores_dict, photo_id, run_id=effective_run_id, model_cache_hit=was_cache_hit
            )
            print(f"[GemmaAdapter] ✅ Direct perceptual critique generated ({len(output)} chars, {time.time() - started_at:.2f}s)", flush=True)
            return output
        finally:
            self._release_model_request(photo_id, run_id=effective_run_id)

    @staticmethod
    def _build_critique_summary_messages(critiques_list: list[dict]) -> list:
        from services.ai_parser import GEMMA_CRITIQUE_SUMMARY_SYSTEM_PROMPT

        critique_blocks = []
        for i, item in enumerate(critiques_list, 1):
            cam_label = ""
            if item.get("camera_model"):
                cam_label = f" (카메라: {item.get('camera_model', 'N/A')}, 렌즈: {item.get('lens_model', 'N/A')})"
            critique_blocks.append(f"[사진 {i}: {item.get('file_name', '무제')}{cam_label}]\n비평: {item.get('critique', '')}")

        combined = "\n\n".join(critique_blocks)
        user_prompt = (
            f"다음은 사용자가 수집한 총 {len(critiques_list)}개의 사진 비평 데이터입니다:\n\n"
            f"{combined}\n\n"
            "위 비평 데이터를 바탕으로 작성자의 사진 촬영 스타일, 주요 강점, 개선점, 촬영 습관 및 종합 조언을 리포트 형태로 작성해주십시오."
        )
        return [
            {"role": "system", "content": GEMMA_CRITIQUE_SUMMARY_SYSTEM_PROMPT},
            {"role": "user", "content": [{"type": "text", "text": user_prompt}]},
        ]

    def generate_critique_summary(self, critiques_list: list[dict]) -> str:
        from services.ai_parser import sanitize_critique_summary_line

        messages = self._build_critique_summary_messages(critiques_list)
        self._acquire_model_request()
        try:
            output = self._run_mlx_vlm_generation(messages, max_tokens=1024)
        except RuntimeError as err:
            logger.error("[GemmaAdapter] MLX OOM during critique summary: %s", err)
            _recover_from_mlx_runtime_error(err)
            raise
        except Exception as err:
            logger.error("[GemmaAdapter] Unexpected critique summary error: %s", err, exc_info=True)
            raise
        finally:
            self._release_model_request()
        return sanitize_critique_summary_line(output.strip())

    @staticmethod
    def _build_document_structuring_messages(critique_draft: str, metadata: Optional[dict]) -> list:
        from services.ai_parser import GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT, format_critique_document_structuring_user_prompt

        user_prompt = format_critique_document_structuring_user_prompt(critique_draft, metadata)
        return [
            {"role": "system", "content": GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT},
            {"role": "user", "content": [{"type": "text", "text": user_prompt}]},
        ]

    @staticmethod
    def _preserve_scoreboard_header(critique_draft: str, output: str) -> str:
        """Preserves ensemble scoreboard header if present in draft but omitted in LLM output."""
        if "앙상블 비평 스코어보드" in critique_draft and "앙상블 비평 스코어보드" not in output:
            header_candidate = critique_draft.split("\n\n## 1.")[0].split("\n\n1. ")[0]
            if "앙상블 비평 스코어보드" in header_candidate:
                return f"{header_candidate.strip()}\n\n{output}"
        return output

    def _run_document_structuring_stream(
        self, messages: list, photo_id: Optional[str], run_id: Optional[int]
    ) -> str:
        return self._run_mlx_vlm_stream_generation(
            messages,
            max_tokens=2048,
            clear_cache_before=True,
            photo_id=photo_id,
            run_id=run_id,
            step=3,
            total_steps=DEFAULT_TOTAL_STEPS,
            use_section_milestones=False,
            record_ema=False,
            progress_start=85,
            progress_cap=96,
            initial_message="리포트 문서 양식 다듬는 중...",
            stream_sub_phase="polishing",
        ).strip()

    def _execute_document_structuring_generation(
        self,
        messages: list,
        critique_draft: str,
        started_at: float,
        photo_id: Optional[str],
        run_id: Optional[int] = None,
    ) -> str:
        from services.ai_parser import sanitize_critique_summary_line
        from services.critique_status import CritiqueCancelledException

        sanitized_draft = sanitize_critique_summary_line(critique_draft)
        try:
            output = self._run_document_structuring_stream(messages, photo_id, run_id)
            if not output or len(output) <= 30:
                return sanitized_draft
            elapsed = time.time() - started_at
            print(f"[GemmaAdapter] ✅ [Gemma Document Polish] 문서 양식 정돈 완료 ({len(output)}자, 소요시간: {elapsed:.2f}초)", flush=True)
            return self._preserve_scoreboard_header(sanitized_draft, sanitize_critique_summary_line(output))
        except CritiqueCancelledException:
            raise
        except RuntimeError as err:
            logger.warning("[GemmaAdapter] MLX OOM during document structuring: %s. Falling back to draft...", err)
            _recover_from_mlx_runtime_error(err)
            return sanitized_draft
        except Exception as err:
            logger.warning("[GemmaAdapter] Unexpected document structuring error: %s. Falling back to draft...", err)
            return sanitized_draft

    def format_and_structure_critique(
        self,
        critique_draft: str,
        metadata: Optional[dict] = None,
        photo_id: Optional[str] = None,
        run_id: Optional[int] = None,
    ) -> str:
        """Restructures and polishes draft critique into official magazine report format."""
        from services.critique_status import critique_status_manager

        effective_run_id = critique_status_manager.resolve_run_id(photo_id, run_id) if photo_id else run_id
        if photo_id:
            critique_status_manager.check_cancelled(photo_id, run_id=effective_run_id)
        if not critique_draft or len(critique_draft.strip()) < 20:
            return critique_draft

        messages = self._build_document_structuring_messages(critique_draft, metadata)
        self._acquire_model_request(photo_id, run_id=effective_run_id, loading_step=3, loading_progress=85)
        try:
            if photo_id:
                critique_status_manager.check_cancelled(photo_id, run_id=effective_run_id)
            print("[GemmaAdapter] ⏱️ [Gemma Document Polish] 비평 문서 구조화 및 양식 정돈 시작...", flush=True)
            return self._execute_document_structuring_generation(
                messages, critique_draft, time.time(), photo_id, run_id=effective_run_id
            )
        finally:
            self._release_model_request(photo_id, run_id=effective_run_id)
