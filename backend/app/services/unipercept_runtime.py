"""Runtime helpers for UniPercept checkpoint discovery, templates, queries, and tensor prep."""

from __future__ import annotations

import gc
import math
import os
import re
from typing import Any, Callable, Dict, Optional, Tuple

from services.base_model import GPU_LOCK, clear_exception_frames, clear_mps_cache
from services.critique_status import CritiqueCancelledException
from services.critique_telemetry import hf_tqdm_progress_hook
from services.unipercept_utils import build_transform, patch_transformers_tied_weights

IMG_START_TOKEN = "<img>"
IMG_END_TOKEN = "</img>"
IMG_CONTEXT_TOKEN = "<IMG_CONTEXT>"


def resolve_unipercept_model_source() -> tuple[str, bool]:
    """Resolves local UniPercept checkpoint directory or falls back to HuggingFace repo ID."""
    from config import CONFIG_DIR

    default_repo = "widegather/unipercept-mirror"
    local_candidates = (
        os.environ.get("UNIPERCEPT_MODEL_PATH"),
        os.path.abspath("checkpoints/UniPercept"),
        os.path.abspath("checkpoints/unipercept"),
        os.path.join(CONFIG_DIR, "models", "UniPercept"),
        os.path.join(CONFIG_DIR, "models", "unipercept"),
    )
    for candidate in local_candidates:
        if candidate and os.path.exists(candidate) and os.path.exists(os.path.join(candidate, "config.json")):
            print(f"[UniPerceptAdapter] Found local UniPercept checkpoint at: {candidate}", flush=True)
            return candidate, True
    return default_repo, False


def _load_required_tokenizer(
    model_id: str,
    extra_kwargs: Dict[str, Any],
    context_label: str = "tokenizer",
) -> Any:
    """Loads mandatory AutoTokenizer or raises RuntimeError before model weight allocation."""
    from transformers import AutoTokenizer

    try:
        tokenizer = AutoTokenizer.from_pretrained(model_id, trust_remote_code=True, **extra_kwargs)
    except Exception as tok_err:
        raise RuntimeError(f"UniPercept {context_label} failed to load for '{model_id}': {tok_err}") from tok_err
    if tokenizer is None:
        raise RuntimeError(f"UniPercept {context_label} returned None for '{model_id}'.")
    return tokenizer


def _load_optional_aux_components(
    model_id: str,
    extra_kwargs: Dict[str, Any],
) -> tuple[Any, Optional[Any]]:
    from transformers import AutoProcessor

    tokenizer = _load_required_tokenizer(model_id, extra_kwargs, context_label="tokenizer")
    processor = None
    try:
        processor = AutoProcessor.from_pretrained(model_id, trust_remote_code=True, **extra_kwargs)
    except Exception as proc_err:
        print(f"[UniPerceptAdapter] AutoProcessor load warning: {proc_err}", flush=True)
    return tokenizer, processor


def _release_failed_load_memory() -> None:
    """Runs GC and synchronizes MPS cache under GPU_LOCK without inverting self.lock -> GPU_LOCK."""
    gc.collect()
    is_owned_fn = getattr(GPU_LOCK, "_is_owned", None)
    if callable(is_owned_fn) and is_owned_fn() is True:
        clear_mps_cache(synchronize=True)
        return
    with GPU_LOCK:
        clear_mps_cache(synchronize=True)


def _load_auto_model(
    model_id: str,
    device: str,
    target_dtype: Any,
    extra_kwargs: Dict[str, Any],
    on_weight_progress: Optional[Callable[[int, int, str], None]] = None,
) -> Any:
    """Loads AutoModel onto device in eval mode while reporting tqdm weight progress."""
    from transformers import AutoModel

    loaded_model = None
    try:
        with hf_tqdm_progress_hook(on_weight_progress):
            loaded_model = AutoModel.from_pretrained(
                model_id,
                torch_dtype=target_dtype,
                trust_remote_code=True,
                low_cpu_mem_usage=True,
                **extra_kwargs,
            )
            loaded_model = loaded_model.to(device)
        if hasattr(loaded_model, "eval"):
            loaded_model.eval()
        return loaded_model
    except BaseException:
        loaded_model = None
        raise


def _load_fallback_unipercept(
    model_id: str,
    device: str,
    extra_kwargs: Dict[str, Any],
    on_weight_progress: Optional[Callable[[int, int, str], None]] = None,
) -> tuple[Any, Any, Optional[Any], Any]:
    import torch

    tokenizer = _load_required_tokenizer(model_id, extra_kwargs, context_label="fallback tokenizer")
    try:
        loaded_model = _load_auto_model(
            model_id, device, torch.float32, extra_kwargs, on_weight_progress=on_weight_progress
        )
        print("[UniPerceptAdapter] UniPercept Fallback Model loaded successfully.", flush=True)
        return loaded_model, tokenizer, None, torch.float32
    except BaseException:
        tokenizer = None
        raise


def _has_cached_model_snapshot(model_id: str, is_local_path: bool) -> bool:
    """Checks whether a local path or model-specific HF snapshot config exists."""
    if is_local_path:
        return True
    try:
        from huggingface_hub import try_to_load_from_cache

        cached_config = try_to_load_from_cache(model_id, "config.json")
        return isinstance(cached_config, str) and bool(cached_config)
    except Exception as cache_err:
        print(f"[UniPerceptAdapter] Snapshot cache check failed ({cache_err}). Allowing remote lookup.", flush=True)
        return False


def _load_components_with_kwargs(
    model_id: str,
    device: str,
    preferred_dtype: Any,
    extra_kwargs: Dict[str, Any],
    on_weight_progress: Optional[Callable[[int, int, str], None]] = None,
) -> tuple[Any, Any, Optional[Any], Any]:
    tokenizer, processor = _load_optional_aux_components(model_id, extra_kwargs)
    primary_err_msg: Optional[str] = None
    try:
        loaded_model = _load_auto_model(
            model_id, device, preferred_dtype, extra_kwargs, on_weight_progress=on_weight_progress
        )
        print("[UniPerceptAdapter] UniPercept Model loaded successfully.", flush=True)
        return loaded_model, tokenizer, processor, preferred_dtype
    except CritiqueCancelledException:
        raise
    except Exception as primary_err:
        primary_err_msg = str(primary_err)
        clear_exception_frames(primary_err)
    finally:
        if primary_err_msg is not None:
            tokenizer, processor = None, None

    print(f"[UniPerceptAdapter] Primary load failed ({primary_err_msg}). Falling back to AutoModel default config...", flush=True)
    _release_failed_load_memory()
    return _load_fallback_unipercept(model_id, device, extra_kwargs, on_weight_progress=on_weight_progress)


def load_unipercept_components(
    model_id: str,
    device: str,
    preferred_dtype: Any,
    is_local_path: bool,
    on_weight_progress: Optional[Callable[[int, int, str], None]] = None,
) -> tuple[Any, Any, Optional[Any], Any]:
    """Loads UniPercept model/tokenizer/processor in eval mode with float32 fallback."""
    patch_transformers_tied_weights()
    use_local_only = _has_cached_model_snapshot(model_id, is_local_path)
    extra_kwargs: Dict[str, Any] = {"local_files_only": True} if use_local_only else {}
    local_err_msg: Optional[str] = None
    try:
        return _load_components_with_kwargs(
            model_id, device, preferred_dtype, extra_kwargs, on_weight_progress=on_weight_progress
        )
    except CritiqueCancelledException:
        raise
    except Exception as local_err:
        clear_exception_frames(local_err)
        if not use_local_only or is_local_path:
            raise
        local_err_msg = str(local_err)

    print(f"[UniPerceptAdapter] Local snapshot load failed ({local_err_msg}). Retrying with remote download...", flush=True)
    _release_failed_load_memory()
    return _load_components_with_kwargs(
        model_id, device, preferred_dtype, {}, on_weight_progress=on_weight_progress
    )


def _resolve_hf_hub_cache_dir() -> str:
    """Resolves HuggingFace Hub cache directory from env vars or huggingface_hub constants."""
    env_hub_cache = os.environ.get("HF_HUB_CACHE")
    if env_hub_cache:
        return os.path.expanduser(env_hub_cache)
    env_hf_home = os.environ.get("HF_HOME")
    if env_hf_home:
        return os.path.join(os.path.expanduser(env_hf_home), "hub")
    try:
        import huggingface_hub.constants as hf_constants

        hub_cache = getattr(hf_constants, "HF_HUB_CACHE", None)
        if isinstance(hub_cache, str) and hub_cache:
            return os.path.expanduser(hub_cache)
    except Exception as hub_err:
        print(f"[UniPerceptAdapter] HF_HUB_CACHE lookup fallback: {hub_err}", flush=True)
    return os.path.expanduser("~/.cache/huggingface/hub")


def resolve_conversation_template(model: Any) -> Optional[Any]:
    """Dynamically loads conversation template from transformers_modules or HF snapshot cache."""
    template_name = getattr(model.config, "template", "internvl2_5") if hasattr(model, "config") else "internvl2_5"
    try:
        from transformers_modules.widegather.unipercept_hyphen_mirror.conversation import get_conv_template

        return get_conv_template(template_name)
    except Exception as direct_err:
        print(f"[UniPerceptAdapter] Direct template import fallback: {direct_err}", flush=True)

    import glob
    import importlib.util

    hf_cache = os.path.join(_resolve_hf_hub_cache_dir(), "models--widegather--unipercept-mirror")
    conv_files = glob.glob(os.path.join(hf_cache, "**", "conversation.py"), recursive=True)
    if not conv_files:
        return None
    spec = importlib.util.spec_from_file_location("unipercept_conv", conv_files[0])
    if spec is None or spec.loader is None:
        return None
    conv_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(conv_module)
    return conv_module.get_conv_template(template_name)


def build_vr_score_query(desc: str, template: Any, model: Any, num_patches: int) -> str:
    """Formats the official UniPercept VR question and injects image context tokens."""
    question = (
        f"<image>Rate the {desc} score of the image in 0-100. "
        f"In the output format, numbers are replaced by 2 corresponding letters, and the mapping relationship is: "
        f"score 0 to 25: 0-aa, 1-ab, 2-ac, 3-ad, ... , 25-az, \n"
        f"score 26 to 50: 26-ca, 27-cb, 28-cc, 29-cd, ..., 50-cy, \n"
        f"score 51 to 75: 51-da, 52-db, 53-dc, 54-dd, ..., 75-dy, \n"
        f"score 76 to 100: 76-ea, 77-eb, 73-ec, 74-ed, ..., 100-ey. \n"
        f"The answer only outputs 2 corresponding letters."
    )
    if template is not None:
        template.system_message = getattr(model.config, "system_message", "") if hasattr(model, "config") else ""
        template.append_message(template.roles[0], question)
        template.append_message(template.roles[1], None)
        query = template.get_prompt()
    else:
        query = f"<image>\n{question}"

    num_image_token = getattr(model, "num_image_token", 256)
    image_tokens = IMG_START_TOKEN + IMG_CONTEXT_TOKEN * num_image_token * num_patches + IMG_END_TOKEN
    return query.replace("<image>", image_tokens, 1)


def build_vqa_query(prompt_text: str, template: Any, model: Any, num_patches: int) -> Tuple[str, str]:
    """Formats VQA question with conversation template and image context tokens."""
    question = prompt_text if "<image>" in prompt_text else f"<image>\n{prompt_text}"
    sep_token = "<|im_end|>"
    if template is not None:
        sys_msg = getattr(model, "system_message", None)
        if sys_msg is None and hasattr(model, "config"):
            sys_msg = getattr(model.config, "system_message", None)
        if sys_msg is not None:
            template.system_message = sys_msg
        if getattr(template, "sep", None):
            sep_token = template.sep.strip()
        template.append_message(template.roles[0], question)
        template.append_message(template.roles[1], None)
        query = template.get_prompt()
    else:
        query = f"<|im_start|>user\n{question}<|im_end|>\n<|im_start|>assistant\n"

    num_image_token = getattr(model, "num_image_token", 256)
    image_tokens = IMG_START_TOKEN + (IMG_CONTEXT_TOKEN * num_image_token * num_patches) + IMG_END_TOKEN
    return query.replace("<image>", image_tokens, 1), sep_token


def clean_vqa_response(raw_text: str, sep_token: str) -> str:
    """Strips reasoning <think> blocks and conversation separator tokens from VQA output."""
    cleaned = raw_text.split(sep_token)[0] if sep_token else raw_text
    cleaned = cleaned.split("<|im_end|>")[0].split("<|endoftext|>")[0]
    cleaned = re.sub(r"<think>.*?</think>", "", cleaned, flags=re.DOTALL | re.IGNORECASE)
    cleaned = re.sub(r"</?think>", "", cleaned, flags=re.IGNORECASE)
    return cleaned.strip()


def _clean_exif_text(raw_value: Any) -> Optional[str]:
    if raw_value is None or isinstance(raw_value, bool):
        return None
    cleaned = str(raw_value).strip()
    if not cleaned or cleaned.lower() == "none":
        return None
    return cleaned


def _format_exif_number(raw_value: Any) -> Optional[str]:
    if raw_value is None or isinstance(raw_value, bool):
        return None
    if isinstance(raw_value, (int, float)):
        numeric = float(raw_value)
        return f"{numeric:g}" if math.isfinite(numeric) else None
    cleaned = _clean_exif_text(raw_value)
    if not cleaned:
        return None
    try:
        numeric = float(cleaned)
    except ValueError:
        return cleaned
    return f"{numeric:g}" if math.isfinite(numeric) else None


def _format_unipercept_focal_desc(metadata: Dict[str, Any]) -> Optional[str]:
    focal_mm = _format_exif_number(metadata.get("focal_length"))
    focal_35mm = _format_exif_number(metadata.get("focal_length_35mm"))
    if focal_mm and focal_35mm and focal_mm != focal_35mm:
        return f"Focal: {focal_mm}mm (35mm eq. {focal_35mm}mm)"
    if focal_mm:
        return f"Focal: {focal_mm}mm"
    if focal_35mm:
        return f"Focal: 35mm eq. {focal_35mm}mm"
    return None


def format_unipercept_exif_desc(metadata: Optional[Dict[str, Any]]) -> str:
    """Formats EXIF attributes into concise English descriptor header for UniPercept."""
    if not metadata or not isinstance(metadata, dict):
        return ""
    parts: list[str] = []
    camera = _clean_exif_text(metadata.get("camera_model"))
    lens = _clean_exif_text(metadata.get("lens_model"))
    focal_desc = _format_unipercept_focal_desc(metadata)
    f_number = _format_exif_number(metadata.get("f_number"))
    shutter = _clean_exif_text(metadata.get("shutter_speed"))
    iso_value = _format_exif_number(metadata.get("iso"))

    if camera:
        parts.append(f"Camera: {camera}")
    if lens:
        parts.append(f"Lens: {lens}")
    if focal_desc:
        parts.append(focal_desc)
    if f_number:
        parts.append(f"F/{f_number}")
    if shutter:
        parts.append(f"Shutter: {shutter}")
    if iso_value:
        parts.append(f"ISO {iso_value}")
    return f"[EXIF: {', '.join(parts)}]\n" if parts else ""


def format_score_guidance_desc(scores_context: Optional[Dict[str, Any]]) -> str:
    """Formats target VR scores into VQA grounding guidance block."""
    if not scores_context or not isinstance(scores_context, dict):
        return ""
    return (
        f"[Target Perceptual Metric Scores]\n"
        f"- Overall Photo Rating: {scores_context.get('overall')}/100\n"
        f"- Aesthetics & Composition (IAA): {scores_context.get('iaa')}/100\n"
        f"- Technical Quality & Clarity (IQA): {scores_context.get('iqa')}/100\n"
        f"- Structure & Textural Details (ISTA): {scores_context.get('ista')}/100\n"
        f"Instruction: Analyze this photo reflecting these exact scores. If any score is under 70, strictly focus on identifying the specific visual defects, noise, blur, lighting imbalance, or compositional flaws. Do NOT use inflated praise words like 'masterpiece', 'flawless', or 'impeccable' unless scores exceed 90.\n\n"
    )


def prepare_pixel_values_tensor(
    pil_img: Any,
    model: Any,
    default_dtype: Any,
    device: str,
    photo_id: Optional[str] = None,
    run_id: Optional[int] = None,
) -> Any:
    """Preprocesses PIL image into target dtype tensor and moves it to device under GPU_LOCK."""
    if pil_img is None:
        return None
    target_dtype = default_dtype
    if model is not None and hasattr(model, "parameters"):
        try:
            target_dtype = next(model.parameters()).dtype
        except Exception as param_err:
            print(f"[UniPerceptAdapter] Parameter dtype inspection note: {param_err}", flush=True)
    transform = build_transform(input_size=448)
    transformed = transform(pil_img).unsqueeze(0).to(dtype=target_dtype)
    with GPU_LOCK:
        if photo_id:
            from services.critique_status import critique_status_manager

            critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        return transformed.to(device)
