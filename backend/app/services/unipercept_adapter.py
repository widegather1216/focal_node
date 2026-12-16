"""UniPercept 8B PyTorch MPS adapter for 3-way VR scoring and single-pass VQA anchor."""

from __future__ import annotations

import gc
import math
import os
import threading
import time
from typing import Any, Dict, Optional, Tuple


class _LazyTorchProxy:
    """Lazily loads heavy torch module on first access to satisfy Rule 2.5."""

    def __getattr__(self, name: str) -> Any:
        import torch

        globals()["torch"] = torch
        return getattr(torch, name)


torch = _LazyTorchProxy()

from services.base_model import (
    BaseKeepAliveModel,
    GPU_LOCK,
    clear_active_exception_frames,
    clear_mps_cache,
)
from services.critique_status import DEFAULT_TOTAL_STEPS, invoke_with_optional_kwargs
from services.scoring import (
    _coerce_finite_optic,
    calculate_aesthetic_bonus,
    calculate_overall_vr_score,
    resolve_perceptual_weights,
)
from services.unipercept_runtime import (
    build_vqa_query,
    build_vr_score_query,
    clean_vqa_response,
    format_score_guidance_desc,
    format_unipercept_exif_desc,
    load_unipercept_components,
    prepare_pixel_values_tensor,
    resolve_conversation_template,
    resolve_unipercept_model_source,
)
from services.unipercept_utils import AESTHETICS_TOKEN_LIST, score2aestoken


def _get_loaded_gemma_peer() -> Optional[BaseKeepAliveModel]:
    import sys

    ai_factory_mod = sys.modules.get("services.ai_factory") or sys.modules.get("app.services.ai_factory")
    return getattr(ai_factory_mod, "_gemma_adapter", None) if ai_factory_mod is not None else None


class NonFiniteScoreError(RuntimeError):
    """Raised when VR logit expectation yields NaN, Inf, or non-numeric output."""


def _coerce_optional_float(value: Any) -> Optional[float]:
    return _coerce_finite_optic(value)


def _validate_vr_domain_score(raw_score: Any, label: str) -> float:
    """Validates a domain VR score is a finite real number and rounds to 2 decimals."""
    if raw_score is None or isinstance(raw_score, bool):
        raise NonFiniteScoreError(f"Invalid non-numeric VR score for {label}: {raw_score!r}")
    try:
        numeric_score = float(raw_score)
    except (TypeError, ValueError) as err:
        raise NonFiniteScoreError(f"Invalid VR score for {label}: {raw_score!r}") from err
    if not math.isfinite(numeric_score):
        raise NonFiniteScoreError(f"Non-finite VR score for {label}: {raw_score!r}")
    return round(numeric_score, 2)


class UniPerceptAdapter(BaseKeepAliveModel):
    """Perceptual scoring and VQA visual diagnosis adapter with strict immediate unload."""

    def __init__(self):
        super().__init__("UniPerceptAdapter", keep_alive_timeout=0.0)
        self._cached_preferential_ids = None
        self._cached_weight_tensor = None
        self.model_id, self.is_local_path = resolve_unipercept_model_source()
        self.model = None
        self.processor = None
        self.tokenizer = None
        self._device = None
        self._torch_dtype = None
        self._thread_state = threading.local()

    @property
    def device(self) -> str:
        """Lazily resolves compute device (mps or cpu) per Rule 2.5."""
        if self._device is None:
            import torch

            self._device = "mps" if torch.backends.mps.is_available() else "cpu"
        return self._device

    @device.setter
    def device(self, device_name: str) -> None:
        self._device = device_name

    @property
    def torch_dtype(self):
        """Lazily resolves torch_dtype (bfloat16 for MPS stability) per Rule 2.5."""
        if self._torch_dtype is None:
            import torch

            self._torch_dtype = torch.bfloat16 if self.device == "mps" else torch.float32
        return self._torch_dtype

    @torch_dtype.setter
    def torch_dtype(self, dtype: Any) -> None:
        self._torch_dtype = dtype

    @staticmethod
    def _emit_weight_progress_status(
        photo_id: str, run_id: Optional[int], loaded_items: int, total_items: int
    ) -> None:
        from services.critique_status import critique_status_manager
        from services.critique_telemetry import UNIPERCEPT_DISPLAY_NAME, compute_loading_progress

        critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        loading_pct = compute_loading_progress(loaded_items, total_items, start_pct=5, end_pct=15)
        critique_status_manager.update(
            photo_id, 1, DEFAULT_TOTAL_STEPS,
            f"{UNIPERCEPT_DISPLAY_NAME} 모델 가중치 적재 중... ({loaded_items}/{total_items})",
            loading_pct, run_id=run_id, sub_phase="loading_model", model_name=UNIPERCEPT_DISPLAY_NAME,
            loaded_items=loaded_items, total_items=total_items,
        )

    def _build_weight_progress_callback(
        self, photo_id: Optional[str], run_id: Optional[int]
    ) -> Optional[Any]:
        if not photo_id:
            return None
        from services.critique_status import critique_status_manager
        from services.critique_telemetry import UNIPERCEPT_DISPLAY_NAME

        critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        critique_status_manager.update(
            photo_id, 1, DEFAULT_TOTAL_STEPS, f"{UNIPERCEPT_DISPLAY_NAME} 모델 가중치 적재 중...", 5,
            run_id=run_id, sub_phase="loading_model", model_name=UNIPERCEPT_DISPLAY_NAME,
        )
        return lambda loaded, total, _desc: self._emit_weight_progress_status(
            photo_id, run_id, loaded, total
        )

    def _load_model_locked(
        self, photo_id: Optional[str] = None, run_id: Optional[int] = None
    ) -> None:
        """Assumes caller holds GPU_LOCK -> self.lock in strict hierarchy order."""
        if self.model is not None:
            self.last_used_time = time.time()
            self._start_keep_alive_timer_locked()
            return

        gc.collect()
        clear_mps_cache(synchronize=False)
        progress_cb = self._build_weight_progress_callback(photo_id, run_id)
        print(f"[UniPerceptAdapter] Lazy loading UniPercept model ({self.model_id}) on {self.device} ({self.torch_dtype})...", flush=True)
        model, tokenizer, processor, resolved_dtype = invoke_with_optional_kwargs(
            load_unipercept_components,
            self.model_id,
            self.device,
            self.torch_dtype,
            self.is_local_path,
            optional_kwargs={"on_weight_progress": progress_cb},
        )
        self.model = model
        self.tokenizer = tokenizer
        self.processor = processor
        self.torch_dtype = resolved_dtype
        self.last_used_time = time.time()
        self._start_keep_alive_timer_locked()

    def load_model(self) -> None:
        with GPU_LOCK:
            with self.lock:
                self._load_model_locked()

    def _detach_model_submodules(self) -> None:
        if self.model is None:
            return
        for submodule_name in ("language_model", "vision_model", "mlp1"):
            if not hasattr(self.model, submodule_name):
                continue
            try:
                setattr(self.model, submodule_name, None)
            except Exception as detach_err:
                print(f"[UniPerceptAdapter] Submodule detach note ({submodule_name}): {detach_err}", flush=True)

    def _on_unload(self) -> None:
        """Clears cached MPS tensors and submodule references before model release."""
        self._cached_weight_tensor = None
        self._cached_preferential_ids = None
        self._detach_model_submodules()
        clear_mps_cache(synchronize=False)

    def _acquire_model_for_request(self, photo_id: Optional[str] = None, run_id: Optional[int] = None) -> None:
        """Acquires GPU_LOCK -> self.lock after unloading idle peer and checking cancellation."""
        self._acquire_with_peer_exclusion(_get_loaded_gemma_peer, photo_id=photo_id, run_id=run_id)

    def _release_model_for_request(self, photo_id: Optional[str] = None, run_id: Optional[int] = None) -> None:
        """Decrements active_requests and unloads model if cancelled or unload was deferred."""
        self._release_request_slot(photo_id, run_id=run_id)

    @staticmethod
    def _clear_mps_cache_locked(synchronize: bool = False) -> None:
        """Collects garbage and clears PyTorch MPS cache under GPU_LOCK."""
        gc.collect()
        with GPU_LOCK:
            clear_mps_cache(synchronize=synchronize)

    @staticmethod
    def _release_pixel_values(pixel_values: Any) -> None:
        if pixel_values is None or isinstance(pixel_values, bool):
            return
        del pixel_values
        UniPerceptAdapter._clear_mps_cache_locked(synchronize=False)

    @staticmethod
    def _resolve_conversation_template(model: Any) -> Optional[Any]:
        return resolve_conversation_template(model)

    @staticmethod
    def _build_vr_score_query(desc: str, template: Any, model: Any, num_patches: int) -> str:
        return build_vr_score_query(desc, template, model, num_patches)

    @classmethod
    def _build_vqa_query(cls, prompt_text: str, template: Any, model: Any, num_patches: int) -> Tuple[str, str]:
        return build_vqa_query(prompt_text, template, model, num_patches)

    @staticmethod
    def _clean_vqa_response(raw_text: str, sep_token: str) -> str:
        return clean_vqa_response(raw_text, sep_token)

    def _inject_visual_embeddings(
        self, input_ids: Any, pixel_values: Any, vit_embeds: Optional[Any] = None
    ) -> Any:
        img_context_token_id = self.tokenizer.convert_tokens_to_ids("<IMG_CONTEXT>")
        self.model.img_context_token_id = img_context_token_id
        resolved_vit_embeds = (
            vit_embeds if vit_embeds is not None else self.model.extract_feature(pixel_values)
        )
        input_embeds = self.model.language_model.get_input_embeddings()(input_ids)
        batch_size, seq_len, hidden_dim = input_embeds.shape
        flat_embeds = input_embeds.reshape(batch_size * seq_len, hidden_dim)
        selected = input_ids.reshape(batch_size * seq_len) == img_context_token_id
        flat_embeds[selected] = resolved_vit_embeds.reshape(-1, hidden_dim).to(
            device=flat_embeds.device, dtype=flat_embeds.dtype
        )
        return flat_embeds.reshape(batch_size, seq_len, hidden_dim)

    def _extract_shared_visual_embeddings(
        self,
        pixel_values: Any,
        photo_id: Optional[str] = None,
        run_id: Optional[int] = None,
    ) -> Any:
        if pixel_values is None or self.model is None or not hasattr(self.model, "extract_feature"):
            return None
        import torch
        from services.critique_status import critique_status_manager
        from services.critique_telemetry import UNIPERCEPT_DISPLAY_NAME

        if photo_id:
            critique_status_manager.check_cancelled(photo_id, run_id=run_id)
            critique_status_manager.update(
                photo_id,
                1,
                DEFAULT_TOTAL_STEPS,
                f"{UNIPERCEPT_DISPLAY_NAME} 이미지 특징 인코딩 중...",
                16,
                run_id=run_id,
                sub_phase="vision_encode",
                model_name=UNIPERCEPT_DISPLAY_NAME,
            )
        with GPU_LOCK:
            if photo_id:
                critique_status_manager.check_cancelled(photo_id, run_id=run_id)
            with torch.inference_mode():
                return self.model.extract_feature(pixel_values)

    def _compute_expected_vr_score(self, logits: Any) -> float:
        import torch

        if self._cached_preferential_ids is None:
            self._cached_preferential_ids = [self.tokenizer.convert_tokens_to_ids(word) for word in AESTHETICS_TOKEN_LIST]
        output_logits = logits[:, -1, self._cached_preferential_ids].detach()
        needs_weight_refresh = (
            self._cached_weight_tensor is None
            or self._cached_weight_tensor.device != self.device
            or self._cached_weight_tensor.dtype != output_logits.dtype
        )
        if needs_weight_refresh:
            self._cached_weight_tensor = torch.tensor(list(range(101))).to(device=self.device, dtype=output_logits.dtype)
        score = torch.softmax(output_logits, -1) @ self._cached_weight_tensor
        final_score = float(score.item())
        if not math.isfinite(final_score):
            raise NonFiniteScoreError(f"Non-finite expected VR score from logits: {final_score!r}")
        return final_score

    def _run_vr_forward_pass(
        self, desc: str, pixel_values: Any, vit_embeds: Optional[Any] = None
    ) -> float:
        import torch

        num_patches = pixel_values.shape[0] if pixel_values is not None else 1
        template = self._resolve_conversation_template(self.model)
        query = self._build_vr_score_query(desc, template, self.model, num_patches)
        model_inputs = self.tokenizer(query, return_tensors="pt")
        input_ids = model_inputs["input_ids"].to(self.device)
        attention_mask = model_inputs["attention_mask"].to(self.device)
        input_embeds = None
        outputs = None
        try:
            with torch.inference_mode():
                input_embeds = invoke_with_optional_kwargs(
                    self._inject_visual_embeddings,
                    input_ids,
                    pixel_values,
                    optional_kwargs={"vit_embeds": vit_embeds},
                )
                outputs = self.model.language_model(
                    inputs_embeds=input_embeds, attention_mask=attention_mask, return_dict=True
                )
                return self._compute_expected_vr_score(outputs.logits)
        finally:
            del model_inputs, input_ids, attention_mask, input_embeds, outputs
            clear_mps_cache(synchronize=False)

    def compute_official_vr_score(
        self,
        pixel_values: Any,
        desc: str,
        photo_id: Optional[str] = None,
        run_id: Optional[int] = None,
        vit_embeds: Optional[Any] = None,
    ) -> float:
        """Computes continuous score (0-100) via softmax expected value over AESTHETICS_TOKEN_LIST."""
        from services.critique_status import critique_status_manager

        with GPU_LOCK:
            if photo_id:
                critique_status_manager.check_cancelled(photo_id, run_id=run_id)
            if self.model is None or self.tokenizer is None:
                raise RuntimeError("UniPercept model/tokenizer is not loaded for VR scoring.")
            final_score = invoke_with_optional_kwargs(
                self._run_vr_forward_pass,
                desc,
                pixel_values,
                optional_kwargs={"vit_embeds": vit_embeds},
            )
            if not math.isfinite(final_score):
                raise NonFiniteScoreError(f"Non-finite VR score for '{desc}': {final_score!r}")
            return final_score

    @staticmethod
    def _load_pil_image(image_input: Any, min_dimension: Optional[int] = 1024):
        from PIL import Image
        from utils.image import load_pil_image

        if isinstance(image_input, Image.Image):
            return image_input
        return load_pil_image(image_input, min_dimension=min_dimension)

    @staticmethod
    def _format_exif_desc(metadata: Optional[Dict[str, Any]]) -> str:
        return format_unipercept_exif_desc(metadata)

    @staticmethod
    def _format_score_guidance_desc(scores_context: Optional[Dict[str, Any]]) -> str:
        return format_score_guidance_desc(scores_context)

    def _safe_load_pil_image(self, image_input: Any) -> Any:
        try:
            return self._load_pil_image(image_input, min_dimension=1024)
        except TypeError:
            return self._load_pil_image(image_input)

    def _safe_prepare_pixel_values(
        self,
        pil_img: Any,
        photo_id: Optional[str] = None,
        run_id: Optional[int] = None,
    ) -> Any:
        if pil_img is None:
            return None
        return invoke_with_optional_kwargs(
            self._prepare_pixel_values,
            pil_img,
            optional_kwargs={"photo_id": photo_id, "run_id": run_id},
        )

    def _prepare_pixel_values(
        self,
        pil_img: Any,
        photo_id: Optional[str] = None,
        run_id: Optional[int] = None,
        **kwargs: Any,
    ) -> Any:
        return prepare_pixel_values_tensor(
            pil_img, self.model, self.torch_dtype, self.device, photo_id=photo_id, run_id=run_id
        )

    @staticmethod
    def _resolve_perceptual_weights(f_number: Optional[float] = None, iso: Optional[float] = None) -> Tuple[float, float, float]:
        return resolve_perceptual_weights(f_number=f_number, iso=iso)

    @staticmethod
    def _calculate_aesthetic_bonus(iaa: float, iqa: float) -> float:
        return calculate_aesthetic_bonus(iaa=iaa, iqa=iqa)

    @staticmethod
    def _calculate_overall_vr_score(
        iaa: float,
        iqa: float,
        ista: float,
        f_number: Optional[float] = None,
        iso: Optional[float] = None,
    ) -> int:
        return calculate_overall_vr_score(iaa=iaa, iqa=iqa, ista=ista, f_number=f_number, iso=iso)

    @staticmethod
    def _report_vr_domain_progress(
        photo_id: Optional[str],
        run_id: Optional[int],
        step_idx: int,
        label: str,
        progress_pct: int,
    ) -> None:
        if not photo_id:
            return
        from services.critique_status import critique_status_manager
        from services.critique_telemetry import UNIPERCEPT_DISPLAY_NAME

        critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        critique_status_manager.update(
            photo_id,
            1,
            DEFAULT_TOTAL_STEPS,
            f"[{step_idx}/3] {label} 계산 중...",
            progress_pct,
            run_id=run_id,
            sub_phase="scoring",
            model_name=UNIPERCEPT_DISPLAY_NAME,
            loaded_items=step_idx - 1,
            total_items=3,
        )

    @staticmethod
    def _report_vr_domain_done(
        photo_id: Optional[str],
        run_id: Optional[int],
        step_idx: int,
        key: str,
        label: str,
        done_pct: int,
        domain_score: Optional[float],
    ) -> None:
        if not photo_id:
            return
        from services.critique_status import critique_status_manager
        from services.critique_telemetry import UNIPERCEPT_DISPLAY_NAME

        live_scores_kwargs = {"live_scores": {key: domain_score}} if domain_score is not None else {}
        critique_status_manager.update(
            photo_id,
            1,
            DEFAULT_TOTAL_STEPS,
            f"[{step_idx}/3] {label} 완료",
            done_pct,
            run_id=run_id,
            sub_phase="scoring",
            model_name=UNIPERCEPT_DISPLAY_NAME,
            loaded_items=step_idx,
            total_items=3,
            **live_scores_kwargs,
        )

    def _compute_single_vr_domain_score(
        self, pixel_values: Any, desc: str, label: str, step_idx: int, progress_pct: int,
        photo_id: Optional[str], run_id: Optional[int] = None, vit_embeds: Optional[Any] = None,
    ) -> tuple[float, float, Optional[str]]:
        from services.critique_status import CritiqueCancelledException

        self._report_vr_domain_progress(photo_id, run_id, step_idx, label, progress_pct)
        print(f"[UniPercept] ⏱️ [VR Step {step_idx}/3] {label} 계산 시작...", flush=True)
        started_at = time.time()
        failed_reason: Optional[str] = None
        try:
            raw_score = invoke_with_optional_kwargs(
                self.compute_official_vr_score, pixel_values, desc,
                optional_kwargs={"photo_id": photo_id, "run_id": run_id, "vit_embeds": vit_embeds},
            )
            domain_score = _validate_vr_domain_score(raw_score, label)
        except (CritiqueCancelledException, NonFiniteScoreError):
            raise
        except Exception as vr_err:
            failed_reason = str(vr_err)
            print(f"[UniPercept] ⚠️ [VR Step {step_idx}/3] {label} 오류 ({vr_err}), 70.0 부분 폴백", flush=True)
            domain_score = 70.0
        elapsed = time.time() - started_at
        print(f"[UniPercept] ✅ [VR Step {step_idx}/3] {label} 완료 ➔ {domain_score}점 (소요시간: {elapsed:.2f}초)", flush=True)
        return domain_score, elapsed, failed_reason

    @staticmethod
    def _track_vr_domain_failure(
        key: str,
        failed_reason: Optional[str],
        failed_keys: Optional[set[str]],
        failed_domains: list[str],
    ) -> None:
        if failed_reason is None:
            return
        if failed_keys is not None:
            failed_keys.add(key)
        failed_domains.append(f"{key}: {failed_reason}")
        if len(failed_domains) >= 2:
            raise RuntimeError(
                f"UniPercept VR scoring failed for {len(failed_domains)}/3 domains ({'; '.join(failed_domains)})"
            )

    def _run_vr_domains(
        self,
        pixel_values: Any,
        photo_id: Optional[str],
        run_id: Optional[int] = None,
        vit_embeds: Optional[Any] = None,
        failed_keys: Optional[set[str]] = None,
    ) -> tuple[dict[str, float], dict[str, float]]:
        domains = (
            ("iaa", "aesthetics", "미학 점수 (IAA)", 1, 18, 22),
            ("iqa", "quality", "화질 점수 (IQA)", 2, 22, 26),
            ("ista", "structure and texture richness", "텍스처 점수 (ISTA)", 3, 26, 30),
        )
        scores: dict[str, float] = {}
        timings: dict[str, float] = {}
        failed_domains: list[str] = []
        for key, desc, label, step_idx, start_pct, done_pct in domains:
            domain_score, elapsed, failed_reason = invoke_with_optional_kwargs(
                self._compute_single_vr_domain_score,
                pixel_values, desc, label, step_idx, start_pct, photo_id,
                optional_kwargs={"run_id": run_id, "vit_embeds": vit_embeds},
            )
            scores[key] = domain_score
            timings[key] = elapsed
            self._track_vr_domain_failure(key, failed_reason, failed_keys, failed_domains)
            reported_score = domain_score if failed_reason is None else None
            self._report_vr_domain_done(photo_id, run_id, step_idx, key, label, done_pct, reported_score)
        return scores, timings

    def _assemble_vr_result(
        self, scores: dict[str, float], timings: dict[str, float],
        metadata: Optional[Dict[str, Any]], f_number: Optional[float], iso: Optional[float], started_at: float,
    ) -> Dict[str, Any]:
        effective_f_number = _coerce_optional_float(f_number if f_number is not None else (metadata or {}).get("f_number"))
        effective_iso = _coerce_optional_float(iso if iso is not None else (metadata or {}).get("iso"))
        try:
            overall_score = self._calculate_overall_vr_score(
                scores["iaa"], scores["iqa"], scores["ista"], f_number=effective_f_number, iso=effective_iso,
            )
        except ValueError as score_err:
            raise NonFiniteScoreError(f"Failed to compute overall VR score: {score_err}") from score_err
        total_elapsed = time.time() - started_at
        raw_vr = f"IAA: {scores['iaa']}, IQA: {scores['iqa']}, ISTA: {scores['ista']} -> Overall: {overall_score}"
        print(f"[UniPercept] 📊 [VR 모드 종료] {raw_vr} ({total_elapsed:.2f}초)", flush=True)
        return {
            "overall": overall_score, "iaa": scores["iaa"], "iqa": scores["iqa"], "ista": scores["ista"],
            "raw_vr_text": raw_vr, "timings": timings, "total_elapsed": total_elapsed,
        }

    def _validate_vr_inputs(self, image_path: str, pil_img: Any) -> None:
        if self.model is None:
            raise RuntimeError("UniPercept model is not loaded for VR scoring.")
        if pil_img is None and not os.path.exists(image_path):
            raise FileNotFoundError(f"Image not found at path: {image_path}")

    @staticmethod
    def _report_vr_overall_done(
        photo_id: Optional[str],
        run_id: Optional[int],
        scores: dict[str, float],
        overall_score: Any,
        failed_keys: Optional[set[str]] = None,
    ) -> None:
        if not photo_id:
            return
        from services.critique_status import critique_status_manager
        from services.critique_telemetry import UNIPERCEPT_DISPLAY_NAME

        excluded_keys = failed_keys or set()
        live_scores = {key: scores[key] for key in ("iaa", "iqa", "ista") if key not in excluded_keys}
        live_scores["overall"] = float(overall_score)
        critique_status_manager.update(
            photo_id, 1, DEFAULT_TOTAL_STEPS, "3-Way 지각 점수 산출 완료", 30, run_id=run_id,
            sub_phase="scoring", model_name=UNIPERCEPT_DISPLAY_NAME,
            loaded_items=3, total_items=3,
            live_scores=live_scores,
        )

    def _enter_request_unless_outer(
        self, photo_id: Optional[str], run_id: Optional[int]
    ) -> tuple[Optional[int], bool]:
        from services.critique_status import critique_status_manager

        effective_run_id = critique_status_manager.resolve_run_id(photo_id, run_id) if photo_id else run_id
        held_by_outer = bool(getattr(self._thread_state, "ensemble_acquired", False))
        if held_by_outer and photo_id:
            critique_status_manager.check_cancelled(photo_id, run_id=effective_run_id)
        elif not held_by_outer:
            self._acquire_model_for_request(photo_id, run_id=effective_run_id)
        return effective_run_id, held_by_outer

    def _resolve_vr_pixel_values(
        self, image_path: str, pil_img: Any, pixel_values: Any, photo_id: Optional[str], run_id: Optional[int]
    ) -> tuple[Any, bool]:
        if pixel_values is not None:
            return pixel_values, False
        resolved_pil = pil_img if pil_img is not None else self._safe_load_pil_image(image_path)
        return self._safe_prepare_pixel_values(resolved_pil, photo_id=photo_id, run_id=run_id), True

    def generate_vr_scores(
        self, image_path: str, metadata: Optional[Dict[str, Any]] = None, photo_id: Optional[str] = None,
        f_number: Optional[float] = None, iso: Optional[float] = None,
        pil_img: Optional[Any] = None, pixel_values: Optional[Any] = None,
        run_id: Optional[int] = None, vit_embeds: Optional[Any] = None, **kwargs: Any,
    ) -> Dict[str, Any]:
        """Runs 3-way VR scoring (IAA/IQA/ISTA) and EXIF-adaptive overall score fusion."""
        effective_run_id, held_by_outer = self._enter_request_unless_outer(photo_id, run_id)
        should_release_pixels = False
        try:
            self._validate_vr_inputs(image_path, pil_img)
            started_at = time.time()
            print("[UniPercept] 🚀 [VR 모드 시작] 3단계 정밀 지각 점수 산출 파이프라인 가동...", flush=True)
            pixel_values, should_release_pixels = self._resolve_vr_pixel_values(
                image_path, pil_img, pixel_values, photo_id, effective_run_id
            )
            failed_keys: set[str] = set()
            scores, timings = invoke_with_optional_kwargs(
                self._run_vr_domains, pixel_values, photo_id,
                optional_kwargs={"run_id": effective_run_id, "vit_embeds": vit_embeds, "failed_keys": failed_keys},
            )
            result = self._assemble_vr_result(scores, timings, metadata, f_number, iso, started_at)
            self._report_vr_overall_done(photo_id, effective_run_id, scores, result["overall"], failed_keys=failed_keys)
            return result
        finally:
            had_owned_pixels = should_release_pixels and pixel_values is not None
            pixel_values = None
            pil_img = None
            vit_embeds = None
            clear_active_exception_frames()
            if had_owned_pixels:
                self._clear_mps_cache_locked(synchronize=False)
            if not held_by_outer:
                self._release_model_for_request(photo_id, run_id=effective_run_id)

    @staticmethod
    def _report_vqa_prefill_state(
        photo_id: Optional[str],
        run_id: Optional[int],
        message: str,
        expected_tokens: int,
        prompt_tokens: Optional[int] = None,
    ) -> None:
        if not photo_id:
            return
        from services.critique_status import critique_status_manager
        from services.critique_telemetry import UNIPERCEPT_DISPLAY_NAME

        critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        critique_status_manager.update(
            photo_id, 2, DEFAULT_TOTAL_STEPS, message, 30, run_id=run_id,
            sub_phase="prefill", model_name=UNIPERCEPT_DISPLAY_NAME,
            expected_tokens=expected_tokens, prompt_tokens=prompt_tokens,
        )

    @staticmethod
    def _emit_vqa_token_progress(
        photo_id: str,
        run_id: Optional[int],
        generated_tokens: int,
        tokens_per_sec: float,
        expected_tokens: int,
        prompt_token_count: int,
    ) -> None:
        from services.critique_status import critique_status_manager
        from services.critique_telemetry import UNIPERCEPT_DISPLAY_NAME, compute_vqa_progress

        progress_pct = compute_vqa_progress(generated_tokens, expected_tokens)
        critique_status_manager.update(
            photo_id, 2, DEFAULT_TOTAL_STEPS,
            f"{UNIPERCEPT_DISPLAY_NAME} 시각 지각 앵커 생성 중... ({generated_tokens} tok)",
            progress_pct, run_id=run_id, sub_phase="generating", model_name=UNIPERCEPT_DISPLAY_NAME,
            generated_tokens=generated_tokens, expected_tokens=expected_tokens,
            tokens_per_sec=tokens_per_sec, prompt_tokens=prompt_token_count,
        )

    @classmethod
    def _prepare_vqa_generation_hooks(
        cls, photo_id: Optional[str], run_id: Optional[int], prompt_token_count: int, gen_kwargs: Dict[str, Any]
    ) -> tuple[Optional[Any], Optional[Any]]:
        if not photo_id:
            return None, None
        from services.critique_status import critique_status_manager
        from services.critique_telemetry import (
            EMA_KEY_UNIPERCEPT_VQA, UNIPERCEPT_DISPLAY_NAME,
            create_cancellation_stopping_criteria, create_vqa_token_streamer, telemetry_ema_store,
        )

        expected_tokens = telemetry_ema_store.get_expected_tokens(EMA_KEY_UNIPERCEPT_VQA)
        cls._report_vqa_prefill_state(
            photo_id, run_id, f"{UNIPERCEPT_DISPLAY_NAME} 프롬프트 분석 중...",
            expected_tokens, prompt_tokens=prompt_token_count,
        )
        streamer = create_vqa_token_streamer(
            lambda gen_tok, tps: cls._emit_vqa_token_progress(
                photo_id, run_id, gen_tok, tps, expected_tokens, prompt_token_count
            )
        )
        stopping_criteria = create_cancellation_stopping_criteria(
            lambda: critique_status_manager.is_cancelled(photo_id, run_id=run_id)
        )
        gen_kwargs["streamer"] = streamer
        gen_kwargs["stopping_criteria"] = stopping_criteria
        return streamer, stopping_criteria

    @staticmethod
    def _finalize_vqa_generation(
        photo_id: Optional[str],
        run_id: Optional[int],
        streamer: Optional[Any],
        stopping_criteria: Optional[Any],
    ) -> None:
        if not photo_id:
            return
        from services.critique_status import CritiqueCancelledException, critique_status_manager
        from services.critique_telemetry import EMA_KEY_UNIPERCEPT_VQA, telemetry_ema_store

        was_stopped = bool(stopping_criteria is not None and getattr(stopping_criteria, "was_cancelled", False))
        if was_stopped or critique_status_manager.is_cancelled(photo_id, run_id=run_id):
            raise CritiqueCancelledException(f"Critique generation for photo '{photo_id}' was cancelled by user.")
        if streamer is not None and streamer.generated_tokens > 0:
            telemetry_ema_store.record_token_count(EMA_KEY_UNIPERCEPT_VQA, streamer.generated_tokens)

    @staticmethod
    def _build_vqa_gen_kwargs(generation_config: dict, eos_token_id: Any) -> dict[str, Any]:
        gen_kwargs = {key: value for key, value in (generation_config or {}).items() if key != "return_dict"}
        gen_kwargs.setdefault("eos_token_id", eos_token_id)
        gen_kwargs.setdefault("pad_token_id", eos_token_id)
        gen_kwargs.setdefault("use_cache", True)
        return gen_kwargs

    def _generate_with_language_model(
        self, prompt_text: str, pixel_values: Any, generation_config: dict,
        photo_id: Optional[str] = None, run_id: Optional[int] = None, vit_embeds: Optional[Any] = None,
    ) -> str:
        """Bypasses InternVLChatModel.chat() to prevent transformers 5.x return_dict collision."""
        num_patches = pixel_values.shape[0] if pixel_values is not None else 1
        query, sep_token = self._build_vqa_query(
            prompt_text, self._resolve_conversation_template(self.model), self.model, num_patches
        )
        eos_token_id = self.tokenizer.convert_tokens_to_ids(sep_token)
        model_inputs = self.tokenizer(query, return_tensors="pt")
        input_ids, attention_mask = model_inputs["input_ids"].to(self.device), model_inputs["attention_mask"].to(self.device)
        input_embeds, output_ids = None, None
        try:
            input_embeds = invoke_with_optional_kwargs(
                self._inject_visual_embeddings, input_ids, pixel_values, optional_kwargs={"vit_embeds": vit_embeds}
            )
            gen_kwargs = self._build_vqa_gen_kwargs(generation_config, eos_token_id)
            streamer, stopping_criteria = self._prepare_vqa_generation_hooks(
                photo_id, run_id, int(input_ids.shape[-1]), gen_kwargs
            )
            output_ids = self.model.language_model.generate(
                inputs_embeds=input_embeds, attention_mask=attention_mask, **gen_kwargs
            )
            self._finalize_vqa_generation(photo_id, run_id, streamer, stopping_criteria)
            return self._clean_vqa_response(self.tokenizer.batch_decode(output_ids, skip_special_tokens=True)[0], sep_token)
        finally:
            del model_inputs, input_ids, attention_mask, input_embeds, output_ids

    def _dispatch_vqa_model_call(
        self, prompt_text: str, pixel_values: Any, pil_img: Any, generation_config: dict,
        photo_id: Optional[str], run_id: Optional[int], vit_embeds: Optional[Any],
    ) -> str:
        has_lm_path = (
            hasattr(self.model, "language_model")
            and hasattr(self.model, "extract_feature")
            and self.tokenizer is not None
        )
        if has_lm_path:
            return invoke_with_optional_kwargs(
                self._generate_with_language_model, prompt_text, pixel_values, generation_config,
                optional_kwargs={"photo_id": photo_id, "run_id": run_id, "vit_embeds": vit_embeds},
            ).strip()
        if hasattr(self.model, "chat"):
            return self.model.chat(self.tokenizer, pixel_values, prompt_text, generation_config=generation_config).strip()
        inputs = self.processor(images=pil_img, text=prompt_text, return_tensors="pt").to(self.device, dtype=self.torch_dtype)
        outputs = self.model.generate(**inputs, max_new_tokens=1024)
        decoded_text = self.processor.decode(outputs[0], skip_special_tokens=True).strip()
        del inputs, outputs
        return decoded_text

    def _execute_vqa_inference_locked(
        self, prompt_text: str, pixel_values: Any, pil_img: Any, generation_config: dict,
        photo_id: Optional[str], run_id: Optional[int], vit_embeds: Optional[Any],
    ) -> str:
        import torch

        try:
            with torch.inference_mode():
                return self._dispatch_vqa_model_call(
                    prompt_text, pixel_values, pil_img, generation_config, photo_id, run_id, vit_embeds
                )
        finally:
            clear_mps_cache(synchronize=False)

    def _run_single_vqa_domain_inference(
        self, prompt_text: str, pixel_values: Any, pil_img: Any, generation_config: dict,
        photo_id: Optional[str] = None, run_id: Optional[int] = None, vit_embeds: Optional[Any] = None,
    ) -> str:
        from services.critique_status import critique_status_manager

        with GPU_LOCK:
            if photo_id:
                critique_status_manager.check_cancelled(photo_id, run_id=run_id)
            return self._execute_vqa_inference_locked(
                prompt_text, pixel_values, pil_img, generation_config, photo_id, run_id, vit_embeds
            )

    def _validate_vqa_inputs(self, image_path: str, pil_img: Any) -> None:
        if self.model is None:
            raise RuntimeError("UniPercept model is not loaded for VQA analysis.")
        if pil_img is None and not os.path.exists(image_path):
            raise FileNotFoundError(f"Image not found at path: {image_path}")

    def _prepare_vqa_inputs_and_prompt(
        self,
        image_path: str,
        pil_img: Any,
        pixel_values: Any,
        metadata: Optional[Dict[str, Any]],
        scores_context: Optional[Dict[str, Any]],
        photo_id: Optional[str],
        run_id: Optional[int],
    ) -> tuple[Any, Any, bool, str]:
        from services.ai_parser import UNIPERCEPT_VQA_SINGLE_PASS_PROMPT
        from services.critique_telemetry import EMA_KEY_UNIPERCEPT_VQA, UNIPERCEPT_DISPLAY_NAME, telemetry_ema_store

        expected_vqa_tokens = telemetry_ema_store.get_expected_tokens(EMA_KEY_UNIPERCEPT_VQA)
        self._report_vqa_prefill_state(
            photo_id, run_id, f"{UNIPERCEPT_DISPLAY_NAME} 지각 앵커 추론 준비 중...", expected_vqa_tokens
        )
        resolved_pil = pil_img if pil_img is not None else self._safe_load_pil_image(image_path)
        prompt_text = (
            f"{self._format_exif_desc(metadata)}"
            f"{self._format_score_guidance_desc(scores_context)}"
            f"{UNIPERCEPT_VQA_SINGLE_PASS_PROMPT}"
        )
        if pixel_values is not None:
            return resolved_pil, pixel_values, False, prompt_text
        prepared_pixels = self._safe_prepare_pixel_values(resolved_pil, photo_id=photo_id, run_id=run_id)
        return resolved_pil, prepared_pixels, True, prompt_text

    def generate_perceptual_anchor_vqa(
        self, image_path: str, metadata: Optional[Dict[str, Any]] = None,
        scores_context: Optional[Dict[str, Any]] = None, photo_id: Optional[str] = None,
        pil_img: Optional[Any] = None, pixel_values: Optional[Any] = None,
        run_id: Optional[int] = None, vit_embeds: Optional[Any] = None,
    ) -> str:
        """Runs single-pass integrated perceptual VQA to extract cohesive visual anchor."""
        effective_run_id, held_by_outer = self._enter_request_unless_outer(photo_id, run_id)
        should_release_pixels = False
        try:
            self._validate_vqa_inputs(image_path, pil_img)
            pil_img, pixel_values, should_release_pixels, prompt_text = self._prepare_vqa_inputs_and_prompt(
                image_path, pil_img, pixel_values, metadata, scores_context, photo_id, effective_run_id
            )
            generation_config = dict(
                max_new_tokens=512, do_sample=True, temperature=0.7, top_p=0.9, repetition_penalty=1.0
            )
            return invoke_with_optional_kwargs(
                self._run_single_vqa_domain_inference, prompt_text, pixel_values, pil_img, generation_config,
                optional_kwargs={"photo_id": photo_id, "run_id": effective_run_id, "vit_embeds": vit_embeds},
            )
        finally:
            had_owned_pixels = should_release_pixels and pixel_values is not None
            pixel_values = None
            pil_img = None
            vit_embeds = None
            clear_active_exception_frames()
            if had_owned_pixels:
                self._clear_mps_cache_locked(synchronize=False)
            if not held_by_outer:
                self._release_model_for_request(photo_id, run_id=effective_run_id)

    def _build_scores_summary(self, vr_result: Dict[str, Any]) -> Dict[str, Any]:
        overall = vr_result["overall"]
        return {
            "overall": overall, "iaa": vr_result["iaa"], "iqa": vr_result["iqa"], "ista": vr_result["ista"],
            "comp_direct": overall, "weighted_analysis": overall,
        }

    def _run_ensemble_stages(
        self, image_path: str, pil_img: Any, pixel_values: Any, metadata: Optional[Dict[str, Any]],
        photo_id: Optional[str], f_number: Optional[float], iso: Optional[float],
        run_id: Optional[int] = None, vit_embeds: Optional[Any] = None,
    ) -> Dict[str, Any]:
        from services.critique_status import critique_status_manager

        effective_f_number = f_number if f_number is not None else (metadata or {}).get("f_number")
        effective_iso = iso if iso is not None else (metadata or {}).get("iso")
        vr_result = invoke_with_optional_kwargs(
            self.generate_vr_scores, image_path, optional_kwargs={"run_id": run_id, "vit_embeds": vit_embeds},
            metadata=metadata, photo_id=photo_id, f_number=effective_f_number, iso=effective_iso,
            pil_img=pil_img, pixel_values=pixel_values,
        )
        if photo_id:
            critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        scores_summary = self._build_scores_summary(vr_result)
        anchor_text = invoke_with_optional_kwargs(
            self.generate_perceptual_anchor_vqa, image_path, optional_kwargs={"run_id": run_id, "vit_embeds": vit_embeds},
            metadata=metadata, scores_context=scores_summary, photo_id=photo_id, pil_img=pil_img, pixel_values=pixel_values,
        )
        if photo_id:
            critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        return {
            "critique": anchor_text, "quality_score": vr_result["overall"], "scores": scores_summary,
            "text_comp": anchor_text, "raw_vr_text": vr_result.get("raw_vr_text", ""), "pil_img": pil_img,
        }

    def _prepare_ensemble_visual_context(
        self, pil_img: Any, photo_id: Optional[str], run_id: Optional[int]
    ) -> tuple[Any, Any]:
        pixel_values = None
        if hasattr(self, "_prepare_pixel_values") and self.model is not None:
            pixel_values = self._safe_prepare_pixel_values(pil_img, photo_id=photo_id, run_id=run_id)
        vit_embeds = self._extract_shared_visual_embeddings(
            pixel_values, photo_id=photo_id, run_id=run_id
        )
        return pixel_values, vit_embeds

    def _cleanup_ensemble_resources(
        self,
        had_vit_embeds: bool,
        had_pixel_values: bool,
        acquired_model: bool,
        photo_id: Optional[str],
        run_id: Optional[int],
    ) -> None:
        if had_vit_embeds or had_pixel_values:
            self._clear_mps_cache_locked(synchronize=False)
        if acquired_model:
            self._release_model_for_request(photo_id, run_id=run_id)
        self.unload_model()

    def generate_full_ensemble_critique(
        self, image_path: str, metadata: Optional[Dict[str, Any]] = None, photo_id: Optional[str] = None,
        f_number: Optional[float] = None, iso: Optional[float] = None, run_id: Optional[int] = None, **kwargs: Any,
    ) -> Dict[str, Any]:
        """Executes ADR-05 2-stage pipeline (3-Way VR scoring + single-pass VQA anchor)."""
        from services.critique_status import critique_status_manager

        effective_run_id = critique_status_manager.resolve_run_id(photo_id, run_id) if photo_id else run_id
        pixel_values, vit_embeds, pil_img, acquired_model = None, None, None, False
        prev_ensemble_acquired = bool(getattr(self._thread_state, "ensemble_acquired", False))
        try:
            if photo_id:
                critique_status_manager.check_cancelled(photo_id, run_id=effective_run_id)
            pil_img = self._safe_load_pil_image(image_path)
            if pil_img is not None:
                self._acquire_model_for_request(photo_id, run_id=effective_run_id)
                acquired_model = True
                self._thread_state.ensemble_acquired = True
                pixel_values, vit_embeds = self._prepare_ensemble_visual_context(pil_img, photo_id, effective_run_id)
            return invoke_with_optional_kwargs(
                self._run_ensemble_stages, image_path, pil_img, pixel_values, metadata, photo_id,
                f_number, iso, optional_kwargs={"run_id": effective_run_id, "vit_embeds": vit_embeds},
            )
        finally:
            self._thread_state.ensemble_acquired = prev_ensemble_acquired
            had_vit_embeds = vit_embeds is not None
            had_pixel_values = pixel_values is not None
            vit_embeds = None
            pixel_values = None
            pil_img = None
            clear_active_exception_frames()
            self._cleanup_ensemble_resources(
                had_vit_embeds, had_pixel_values, acquired_model, photo_id, effective_run_id
            )


_unipercept_adapter_instance = None
_unipercept_lock = threading.RLock()


def get_unipercept_adapter() -> UniPerceptAdapter:
    global _unipercept_adapter_instance
    if _unipercept_adapter_instance is not None:
        return _unipercept_adapter_instance
    with _unipercept_lock:
        if _unipercept_adapter_instance is None:
            _unipercept_adapter_instance = UniPerceptAdapter()
    return _unipercept_adapter_instance
