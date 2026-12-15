"""Unit and integration tests for Step 2 telemetry core and UniPercept telemetry (TC-CRT-24/25/26/28)."""

import json
import os
import subprocess
import sys

import pytest
import torch

from services.critique_status import CritiqueCancelledException, critique_status_manager
from services.critique_telemetry import (
    EMA_ALPHA,
    EMA_KEY_GEMMA_OUTPUT,
    EMA_KEY_UNIPERCEPT_VQA,
    CritiqueSectionMilestoneDetector,
    CritiqueTelemetryEmaStore,
    TelemetryThrottler,
    compute_gemma_progress,
    compute_loading_progress,
    compute_vqa_progress,
    create_cancellation_stopping_criteria,
    create_vqa_token_streamer,
    hf_tqdm_progress_hook,
)
from services.unipercept_adapter import UniPerceptAdapter
from services.unipercept_runtime import load_unipercept_components


@pytest.fixture(autouse=True)
def cleanup_global_critique_status():
    """Ensures zero residual state leaks in global critique_status_manager between tests."""
    yield
    with critique_status_manager._lock:
        photo_ids = (
            set(critique_status_manager._statuses.keys())
            | set(critique_status_manager._cancelled_ids)
            | set(critique_status_manager._active_run_ids.keys())
        )
    for photo_id in photo_ids:
        critique_status_manager.clear(photo_id)
    with critique_status_manager._lock:
        critique_status_manager._statuses.clear()
        critique_status_manager._cancelled_ids.clear()
        critique_status_manager._active_run_ids.clear()
        critique_status_manager._run_cancel_events.clear()
        critique_status_manager._run_started_at.clear()
        critique_status_manager._run_step_tracking.clear()
        critique_status_manager._explicit_elapsed_photos.clear()


def test_rule_2_5_critique_telemetry_lazy_imports_in_subprocess():
    """Verifies importing services.critique_telemetry does not eagerly load torch or transformers."""
    backend_app_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
    code = (
        "import sys; "
        f"sys.path.insert(0, {backend_app_dir!r}); "
        "import services.critique_telemetry; "
        "loaded = [m for m in ('torch', 'transformers', 'mlx', 'mlx_vlm') if m in sys.modules]; "
        "assert not loaded, f'Eager heavy imports found: {loaded}'; "
        "print('LAZY_TELEMETRY_OK')"
    )
    proc = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert "LAZY_TELEMETRY_OK" in proc.stdout


def test_tc_crt_24_hf_tqdm_hook_iter_update_emptytqdm_and_restore(monkeypatch):
    """TC-CRT-24: hf_tqdm_progress_hook handles iter, update, EmptyTqdm, and restores hook on error."""
    from transformers.utils import logging as hf_logging

    sentinel_prev_hook = lambda factory, args, kwargs: factory(*args, **kwargs)
    hf_logging.set_tqdm_hook(sentinel_prev_hook)
    try:
        clock = [0.0]
        events = []

        def on_progress(loaded, total, desc):
            events.append((loaded, total, desc))

        # 1. Iterator mode + EmptyTqdm (no .total/.n on inner)
        was_active = hf_logging.is_progress_bar_enabled()
        hf_logging.disable_progress_bar()
        try:
            with hf_tqdm_progress_hook(on_progress, interval_sec=0.18, clock=lambda: clock[0]):
                shards = ["s1", "s2", "s3", "s4"]
                for idx, _ in enumerate(hf_logging.tqdm(shards, desc="Loading shards")):
                    clock[0] += 0.2 if idx > 0 else 0.05
        finally:
            if was_active:
                hf_logging.enable_progress_bar()

        assert events[0] == (1, 4, "Loading shards")
        assert events[-1] == (4, 4, "Loading shards")
        assert hf_logging._tqdm_hook is sentinel_prev_hook

        # 2. .update() mode with EmptyTqdm and exception restoration
        update_events = []
        clock[0] = 10.0
        hf_logging.disable_progress_bar()
        try:
            with pytest.raises(RuntimeError, match="boom"):
                with hf_tqdm_progress_hook(
                    lambda l, t, d: update_events.append((l, t, d)),
                    interval_sec=0.5,
                    clock=lambda: clock[0],
                ):
                    with hf_logging.tqdm(total=10, desc="Loading weights") as pbar:
                        pbar.update(2)
                        clock[0] += 0.1  # throttled
                        pbar.update(3)
                        clock[0] += 0.6  # emitted
                        pbar.update(2)
                        raise RuntimeError("boom")
        finally:
            if was_active:
                hf_logging.enable_progress_bar()

        assert update_events[0] == (2, 10, "Loading weights")
        assert (7, 10, "Loading weights") in update_events
        assert hf_logging._tqdm_hook is sentinel_prev_hook
    finally:
        hf_logging.set_tqdm_hook(None)


def test_tc_crt_24_load_unipercept_components_reports_status_and_cancels(monkeypatch):
    """TC-CRT-24: load_unipercept_components reports loaded_items/total_items and propagates cancellation."""
    import transformers
    from transformers.utils import logging as hf_logging

    photo_id = "tc_crt_24_load_photo"
    run_id = critique_status_manager.reset(photo_id)
    recorded_updates = []
    orig_update = critique_status_manager.update

    def capture_update(pid, step, total_steps, message, progress, status="processing", **extra):
        if pid == photo_id:
            recorded_updates.append((progress, dict(extra)))
        return orig_update(pid, step, total_steps, message, progress, status=status, **extra)

    monkeypatch.setattr(critique_status_manager, "update", capture_update)

    class DummyModel:
        def to(self, device):
            return self

        def eval(self):
            return self

    def fake_from_pretrained(model_id, *args, **kwargs):
        with hf_logging.tqdm(total=4, desc="Loading weights") as pbar:
            for _ in range(4):
                pbar.update(1)
        return DummyModel()

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", lambda *a, **kw: object())
    monkeypatch.setattr(transformers.AutoProcessor, "from_pretrained", lambda *a, **kw: object())
    monkeypatch.setattr(transformers.AutoModel, "from_pretrained", fake_from_pretrained)
    monkeypatch.setattr("services.unipercept_runtime._has_cached_model_snapshot", lambda *a: False)

    adapter = UniPerceptAdapter()
    adapter.device = "cpu"
    adapter.torch_dtype = torch.float32
    adapter._acquire_model_for_request(photo_id, run_id=run_id)
    try:
        loading_updates = [item for item in recorded_updates if item[1].get("sub_phase") == "loading_model"]
        assert loading_updates[0][0] == 5
        assert loading_updates[-1][0] == 15
        assert loading_updates[-1][1]["loaded_items"] == 4
        assert loading_updates[-1][1]["total_items"] == 4
        assert loading_updates[-1][1]["model_name"] == "UniPercept 14B"
        assert hf_logging._tqdm_hook is None
    finally:
        adapter._release_model_for_request(photo_id, run_id=run_id)
        adapter.unload_model()

    # Cancellation during weight loading must NOT fall back or retry remote download
    fallback_calls = []
    monkeypatch.setattr(
        "services.unipercept_runtime._load_fallback_unipercept",
        lambda *a, **kw: fallback_calls.append(1),
    )

    def cancel_during_load(*a, **kw):
        raise CritiqueCancelledException("cancelled mid-load")

    monkeypatch.setattr(transformers.AutoModel, "from_pretrained", cancel_during_load)
    monkeypatch.setattr("services.unipercept_runtime._has_cached_model_snapshot", lambda *a: True)
    with pytest.raises(CritiqueCancelledException):
        load_unipercept_components("widegather/unipercept-mirror", "cpu", torch.float32, False)
    assert fallback_calls == []


def test_tc_crt_25_vit_embeds_reused_once_live_scores_and_cleanup_on_error(monkeypatch):
    """TC-CRT-25: extract_feature called once, VR live_scores step 1..3, and cleanup on error."""
    from PIL import Image

    photo_id = "tc_crt_25_vit_photo"
    run_id = critique_status_manager.reset(photo_id)
    recorded_updates = []
    orig_update = critique_status_manager.update

    def capture_update(pid, step, total_steps, message, progress, status="processing", **extra):
        if pid == photo_id:
            recorded_updates.append((progress, message, dict(extra)))
        return orig_update(pid, step, total_steps, message, progress, status=status, **extra)

    monkeypatch.setattr(critique_status_manager, "update", capture_update)

    extract_calls = []

    class DummyLM:
        def get_input_embeddings(self):
            return lambda ids: torch.zeros((ids.shape[0], ids.shape[1], 8), dtype=torch.float32)

        def __call__(self, inputs_embeds=None, attention_mask=None, return_dict=True):
            logits = torch.zeros((1, 2, 101), dtype=torch.float32)
            logits[0, -1, 80] = 20.0
            return type("Out", (), {"logits": logits})()

        def generate(self, **kwargs):
            return torch.tensor([[1, 2, 3]])

    class DummyModel:
        num_image_token = 2

        def __init__(self):
            self.language_model = DummyLM()
            self.img_context_token_id = None

        def extract_feature(self, pixel_values):
            extract_calls.append(pixel_values.shape)
            return torch.ones((1, 2, 8), dtype=torch.float32)

    class DummyTokenizer:
        def convert_tokens_to_ids(self, tok):
            return 99 if tok == "<IMG_CONTEXT>" else 151645

        def __call__(self, query, return_tensors="pt"):
            return {
                "input_ids": torch.tensor([[10, 99, 99, 11]]),
                "attention_mask": torch.ones((1, 4), dtype=torch.long),
            }

        def batch_decode(self, output_ids, skip_special_tokens=True):
            return ["Sharp lighting and solid framing."]

    adapter = UniPerceptAdapter()
    adapter.device = "cpu"
    adapter.torch_dtype = torch.float32
    adapter.model = DummyModel()
    adapter.tokenizer = DummyTokenizer()
    adapter._cached_preferential_ids = list(range(101))
    monkeypatch.setattr(adapter, "_safe_load_pil_image", lambda p: Image.new("RGB", (64, 64)))
    monkeypatch.setattr(adapter, "_prepare_pixel_values", lambda img, **kw: torch.zeros((1, 3, 448, 448)))
    monkeypatch.setattr(adapter, "_resolve_conversation_template", lambda m: None)

    result = adapter.generate_full_ensemble_critique("/fake/img.jpg", photo_id=photo_id, run_id=run_id)
    assert len(extract_calls) == 1
    assert "Sharp lighting" in result["critique"]
    assert adapter.model is None

    vision_updates = [u for u in recorded_updates if u[2].get("sub_phase") == "vision_encode"]
    assert len(vision_updates) == 1
    assert vision_updates[0][0] == 16

    scoring_done = [
        u for u in recorded_updates if u[2].get("sub_phase") == "scoring" and u[2].get("live_scores")
    ]
    assert [u[2]["loaded_items"] for u in scoring_done] == [1, 2, 3, 3]
    assert "iaa" in scoring_done[0][2]["live_scores"]
    assert "iqa" in scoring_done[1][2]["live_scores"]
    assert "ista" in scoring_done[2][2]["live_scores"]
    assert "overall" in scoring_done[3][2]["live_scores"]

    # Error mid-pipeline still releases vit_embeds and calls clear_mps_cache in finally
    clear_calls = []
    monkeypatch.setattr(
        "services.unipercept_adapter.clear_mps_cache",
        lambda synchronize=False: clear_calls.append(synchronize) or True,
    )
    adapter.model = DummyModel()
    adapter.tokenizer = DummyTokenizer()
    monkeypatch.setattr(adapter, "_run_ensemble_stages", lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("vr fail")))
    with pytest.raises(RuntimeError, match="vr fail"):
        adapter.generate_full_ensemble_critique("/fake/img.jpg", photo_id=photo_id, run_id=run_id)
    assert len(clear_calls) >= 1
    assert adapter.model is None


def test_tc_crt_26_vqa_streamer_stopping_criteria_and_ema_recording(monkeypatch, tmp_path):
    """TC-CRT-26: BaseStreamer skips 2D prompt, computes unbiased tok/s, StoppingCriteria cancels & skips EMA."""
    import config

    monkeypatch.setattr(config, "CONFIG_DIR", str(tmp_path))
    clock = [100.0]
    stream_events = []
    streamer = create_vqa_token_streamer(
        lambda tok, tps: stream_events.append((tok, tps)),
        interval_sec=0.18,
        clock=lambda: clock[0],
    )
    # Prompt tensor (2D) must be skipped
    streamer.put(torch.tensor([[10, 11, 12, 13]]))
    assert streamer.generated_tokens == 0
    assert stream_events == []

    # Token 1 -> immediate emit with 0.0 tok/s
    streamer.put(torch.tensor([201]))
    assert streamer.generated_tokens == 1
    assert stream_events == [(1, 0.0)]

    # Token 2 within throttle window -> skipped; Token 3 past window -> emitted
    clock[0] = 100.05
    streamer.put(torch.tensor([202]))
    assert len(stream_events) == 1
    clock[0] = 100.25
    streamer.put(torch.tensor([203]))
    assert stream_events[-1] == (3, 8.0)  # (3 - 1) / 0.25 = 8.0

    clock[0] = 100.30
    streamer.put(torch.tensor([204]))
    streamer.end()
    assert stream_events[-1] == (4, 10.0)  # (4 - 1) / 0.30 = 10.0

    # StoppingCriteria test
    cancelled_flag = [False]
    stopping_list = create_cancellation_stopping_criteria(lambda: cancelled_flag[0])
    input_ids = torch.tensor([[1, 2, 3]])
    scores = torch.zeros((1, 10))
    res_false = stopping_list(input_ids, scores)
    assert res_false.dtype == torch.bool and not bool(res_false.any())
    assert not stopping_list.was_cancelled

    cancelled_flag[0] = True
    res_true = stopping_list(input_ids, scores)
    assert res_true.dtype == torch.bool and bool(res_true.all())
    assert stopping_list.was_cancelled and stopping_list[0].was_cancelled

    # Integration with _generate_with_language_model: normal completion records EMA, cancel skips EMA
    ema_path = tmp_path / "critique_telemetry_ema.json"
    from services import critique_telemetry

    monkeypatch.setattr(critique_telemetry.telemetry_ema_store, "_storage_path", str(ema_path))
    monkeypatch.setattr(
        "services.unipercept_adapter.UniPerceptAdapter._inject_visual_embeddings",
        lambda self, ids, pv, vit_embeds=None: torch.zeros((1, 4, 8)),
    )

    class StreamLM:
        def generate(self, **kwargs):
            st = kwargs["streamer"]
            sc = kwargs["stopping_criteria"]
            st.put(torch.tensor([[1, 2, 3, 4]]))
            for idx in range(25):
                if bool(sc(torch.tensor([[1]]), torch.zeros((1, 5))).any()):
                    break
                st.put(torch.tensor([100 + idx]))
            st.end()
            return torch.tensor([[1, 2, 3]])

    class DummyTok:
        def convert_tokens_to_ids(self, tok):
            return 2

        def __call__(self, query, return_tensors="pt"):
            return {"input_ids": torch.tensor([[1, 2, 3, 4]]), "attention_mask": torch.ones((1, 4), dtype=torch.long)}

        def batch_decode(self, out_ids, skip_special_tokens=True):
            return ["Generated VQA anchor."]

    adapter = UniPerceptAdapter()
    adapter.device = "cpu"
    adapter.model = type("M", (), {"language_model": StreamLM(), "extract_feature": lambda s, x: None})()
    adapter.tokenizer = DummyTok()
    monkeypatch.setattr(adapter, "_resolve_conversation_template", lambda m: None)

    photo_ok = "tc_crt_26_ok"
    run_ok = critique_status_manager.reset(photo_ok)
    out = adapter._generate_with_language_model("describe", None, {}, photo_id=photo_ok, run_id=run_ok)
    assert out == "Generated VQA anchor."
    # Default 220 -> round(0.7 * 220 + 0.3 * 25) = round(161.5) = 162
    assert json.loads(ema_path.read_text())[EMA_KEY_UNIPERCEPT_VQA] == 162

    # Cancelled mid-stream raises CritiqueCancelledException and does NOT update EMA
    photo_cancel = "tc_crt_26_cancel"
    run_cancel = critique_status_manager.reset(photo_cancel)

    class CancellingLM:
        def generate(self, **kwargs):
            st = kwargs["streamer"]
            sc = kwargs["stopping_criteria"]
            st.put(torch.tensor([[1, 2, 3, 4]]))
            for idx in range(30):
                if idx == 5:
                    critique_status_manager.request_cancel(photo_cancel)
                if bool(sc(torch.tensor([[1]]), torch.zeros((1, 5))).any()):
                    break
                st.put(torch.tensor([100 + idx]))
            st.end()
            return torch.tensor([[1, 2, 3]])

    adapter.model.language_model = CancellingLM()
    with pytest.raises(CritiqueCancelledException):
        adapter._generate_with_language_model("describe", None, {}, photo_id=photo_cancel, run_id=run_cancel)
    assert json.loads(ema_path.read_text())[EMA_KEY_UNIPERCEPT_VQA] == 162


def test_tc_crt_28_ema_store_progress_clamping_and_milestone_detector(tmp_path):
    """TC-CRT-28: EMA fallbacks/clamping, asymptotic progress monotonicity, and milestone chunk detection."""
    # 1. Missing / corrupted / non-dict / invalid values fall back to defaults
    missing_store = CritiqueTelemetryEmaStore(str(tmp_path / "missing.json"))
    assert missing_store.get_expected_tokens(EMA_KEY_UNIPERCEPT_VQA) == 220
    assert missing_store.get_expected_tokens(EMA_KEY_GEMMA_OUTPUT) == 1400

    bad_json_path = tmp_path / "corrupt.json"
    bad_json_path.write_text("{not-json")
    assert CritiqueTelemetryEmaStore(str(bad_json_path)).get_expected_tokens(EMA_KEY_UNIPERCEPT_VQA) == 220

    non_dict_path = tmp_path / "list.json"
    non_dict_path.write_text("[1, 2, 3]")
    assert CritiqueTelemetryEmaStore(str(non_dict_path)).get_expected_tokens(EMA_KEY_GEMMA_OUTPUT) == 1400

    invalid_vals_path = tmp_path / "invalid_vals.json"
    invalid_vals_path.write_text(
        json.dumps(
            {
                EMA_KEY_UNIPERCEPT_VQA: True,
                EMA_KEY_GEMMA_OUTPUT: -10,
                "nan_key": "NaN",
            }
        )
    )
    invalid_store = CritiqueTelemetryEmaStore(str(invalid_vals_path))
    assert invalid_store.get_expected_tokens(EMA_KEY_UNIPERCEPT_VQA) == 220
    assert invalid_store.get_expected_tokens(EMA_KEY_GEMMA_OUTPUT) == 1400

    # 2. EMA calculation (alpha=0.3) and ignoring invalid observations
    ema_file = tmp_path / "ema.json"
    store = CritiqueTelemetryEmaStore(str(ema_file))
    assert store.record_token_count(EMA_KEY_UNIPERCEPT_VQA, 10) == 220  # < 20 ignored
    assert store.record_token_count(EMA_KEY_UNIPERCEPT_VQA, True) == 220  # bool ignored
    expected_after = int(round((1 - EMA_ALPHA) * 220 + EMA_ALPHA * 300))
    assert store.record_token_count(EMA_KEY_UNIPERCEPT_VQA, 300) == expected_after
    assert store.get_expected_tokens(EMA_KEY_UNIPERCEPT_VQA) == expected_after

    # Unwritable path never raises
    blocker_file = tmp_path / "not_a_dir"
    blocker_file.write_text("x")
    unwritable_store = CritiqueTelemetryEmaStore(str(blocker_file / "ema.json"))
    assert unwritable_store.record_token_count(EMA_KEY_GEMMA_OUTPUT, 1600) == int(
        round((1 - EMA_ALPHA) * 1400 + EMA_ALPHA * 1600)
    )

    # 3. Monotonic asymptotic clamping
    assert compute_loading_progress(0, 0) == 5
    assert compute_loading_progress(5, 10) == 10
    assert compute_loading_progress(20, 10) == 15

    vqa_series = [compute_vqa_progress(tok, 220) for tok in (0, 50, 110, 220, 440, 2000)]
    assert vqa_series == sorted(vqa_series)
    assert vqa_series[0] == 30 and vqa_series[-1] == 49

    gemma_series = [compute_gemma_progress(tok, 1400, milestone_floor=55) for tok in (0, 300, 1400, 5000)]
    assert gemma_series == sorted(gemma_series)
    assert gemma_series[0] == 55 and gemma_series[-1] == 96
    assert compute_gemma_progress(10, 1400, milestone_floor=76) == 76

    # 4. Section milestone detector across split chunks without exposing raw buffer
    detector = CritiqueSectionMilestoneDetector()
    assert detector.current_section_index is None
    assert detector.feed("") == ("비평 작성 준비 중", 55, False)
    assert detector.current_section_index is None
    msg, floor, adv = detector.feed("> **한 줄 ")
    assert (msg, floor, adv) == ("비평 작성 준비 중", 55, False)
    assert detector.current_section_index is None
    msg, floor, adv = detector.feed("총평**: 탁월한 빛.")
    assert (msg, floor, adv) == ("한 줄 총평 정리 중", 58, True)
    assert detector.current_section_index == 0
    assert "탁월한 빛" not in msg
    msg, floor, adv = detector.feed("## ")
    assert adv is False
    assert detector.current_section_index == 0
    msg, floor, adv = detector.feed("1. [시각적 미학]")
    assert (msg, floor, adv) == ("[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중", 64, True)
    assert detector.current_section_index == 1
    msg, floor, adv = detector.feed("## 2. [구도 및 화질]")
    assert (msg, floor, adv) == ("[2/3] 구도 및 화질 결함·왜곡 분석 작성 중", 76, True)
    assert detector.current_section_index == 2
    msg, floor, adv = detector.feed("## 3. [실전 조언]")
    assert (msg, floor, adv) == ("[3/3] 현장 재촬영 및 보정 솔루션 작성 중", 86, True)
    assert detector.current_section_index == 3
    # Subsequent feeds remain at final milestone monotonically
    msg, floor, adv = detector.feed("추가 설명 ## 1. 반복")
    assert (msg, floor, adv) == ("[3/3] 현장 재촬영 및 보정 솔루션 작성 중", 86, False)
    assert detector.current_section_index == 3

    # 5. TelemetryThrottler check
    t_clock = [0.0]
    throttler = TelemetryThrottler(interval_sec=0.18, clock=lambda: t_clock[0])
    assert throttler.should_emit() is True
    t_clock[0] = 0.1
    assert throttler.should_emit() is False
    assert throttler.should_emit(force=True) is True
    throttler.reset()
    assert throttler.should_emit() is True


def test_tc_crt_35_defect_16_vr_failures_do_not_publish_fake_70_live_scores(monkeypatch, tmp_path):
    """
    TC-CRT-35 / DEFECT-16 (Red -> Green):
    - 1/3 partial VR fallback keeps 70.0 for overall math but must NOT publish fake 70.0 in live_scores.
    - 2/3 VR failure must raise RuntimeError before publishing fake 70.0 to live_scores.
    """
    from PIL import Image

    img_file = tmp_path / "vr_test_img.jpg"
    img_file.write_bytes(b"fake-image")

    def _run_vr_with_failures(photo_id: str, fail_domains: set[str]):
        run_id = critique_status_manager.start_run(photo_id)
        recorded_updates: list[tuple[int, str, dict]] = []
        orig_update = critique_status_manager.update

        def spy_update(pid, step, total_steps, message, progress, status="processing", **extra):
            if pid == photo_id:
                recorded_updates.append((progress, message, dict(extra)))
            return orig_update(pid, step, total_steps, message, progress, status=status, **extra)

        monkeypatch.setattr(critique_status_manager, "update", spy_update)

        adapter = UniPerceptAdapter()
        adapter.device = "cpu"
        adapter.model = type("DummyModel", (), {"chat": lambda *a, **kw: "ok"})()
        adapter.tokenizer = object()
        monkeypatch.setattr(adapter, "_prepare_pixel_values", lambda img, **kw: None)
        monkeypatch.setattr(adapter, "_safe_load_pil_image", lambda p: Image.new("RGB", (64, 64)))

        def fake_vr_score(pv, desc, **kw):
            if desc in fail_domains:
                raise RuntimeError(f"VR error in {desc}")
            return 84.2 if desc == "aesthetics" else (81.0 if desc == "quality" else 80.0)

        monkeypatch.setattr(adapter, "compute_official_vr_score", fake_vr_score)
        return adapter, run_id, recorded_updates

    # 1. 1/3 partial failure: iqa fails -> overall still computes with 70.0, but live_scores omits fake iqa=70.0
    photo_partial = "tc_crt_35_partial_1_of_3"
    adapter_partial, run_partial, updates_partial = _run_vr_with_failures(photo_partial, {"quality"})
    try:
        partial_res = adapter_partial.generate_vr_scores(str(img_file), photo_id=photo_partial, run_id=run_partial)
        assert partial_res["iaa"] == 84.2
        assert partial_res["iqa"] == 70.0
        assert partial_res["ista"] == 80.0

        published_live = [u[2]["live_scores"] for u in updates_partial if "live_scores" in u[2] and u[2]["live_scores"]]
        assert all("iqa" not in ls for ls in published_live)
        assert all(70.0 not in ls.values() for ls in published_live)

        final_live = critique_status_manager.get(photo_partial)["live_scores"]
        assert final_live is not None
        assert final_live["iaa"] == 84.2
        assert final_live["ista"] == 80.0
        assert "iqa" not in final_live
        assert "overall" in final_live
    finally:
        critique_status_manager.clear(photo_partial)

    # 2. 2/3 failure: iaa=84.2 succeeds, iqa & ista fail -> raises RuntimeError and never emits 70.0
    photo_majority = "tc_crt_35_majority_2_of_3"
    adapter_majority, run_majority, updates_majority = _run_vr_with_failures(
        photo_majority, {"quality", "structure and texture richness"}
    )
    try:
        with pytest.raises(RuntimeError, match="VR scoring failed"):
            adapter_majority.generate_vr_scores(str(img_file), photo_id=photo_majority, run_id=run_majority)

        published_live = [u[2]["live_scores"] for u in updates_majority if "live_scores" in u[2] and u[2]["live_scores"]]
        assert published_live == [{"iaa": 84.2}]
        assert critique_status_manager.get(photo_majority)["live_scores"] == {"iaa": 84.2}
    finally:
        critique_status_manager.clear(photo_majority)


@pytest.mark.asyncio
async def test_tc_crt_35_defect_16_gemma_fallback_clears_stale_live_scores(db_session, monkeypatch, tmp_path):
    """
    TC-CRT-35 / DEFECT-16 (Red -> Green):
    When UniPercept fails mid-VR (2/3) or after VR (VQA failure) and falls back to Gemma 4 standalone
    (scores_dict=None), _execute_gemma_critique_pipeline entry and _finalize_critique_success (saving/completed)
    must explicitly clear live_scores to None so stale/fake UniPercept scores never remain in completed status.
    """
    from contextlib import contextmanager
    import shutil
    from types import SimpleNamespace
    from unittest.mock import MagicMock, patch
    import models
    import schemas
    from services.chat_service import ChatService

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    fixture_path = os.path.join(os.path.dirname(__file__), "fixtures", "test_scenic.jpg")
    if not os.path.exists(fixture_path):
        fixture_path = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")

    def _seed_photo(photo_id: str) -> str:
        target = tmp_path / f"{photo_id}.jpg"
        shutil.copyfile(fixture_path, target)
        db_session.add(
            models.Image(
                id=photo_id,
                parent_dir=str(tmp_path),
                file_path=str(target),
                file_name=target.name,
                file_size=1024,
                file_mtime=1.0,
                mime_type="image/jpeg",
            )
        )
        db_session.commit()
        return str(target)

    class SpyGemmaAdapter:
        active_requests = 0

        def generate_deep_critique(self, file_path, meta_data, photo_id=None, run_id=None):
            # Immediately on entering Gemma generation after fallback, live_scores must already be cleared
            assert critique_status_manager.get(photo_id)["live_scores"] is None
            return "Gemma 4 자율 비평 초안"

        def format_and_structure_critique(self, text, meta_data, photo_id=None, run_id=None):
            return (
                "> **한 줄 총평**: Gemma 4 단독 폴백 비평입니다.\n\n"
                "## 1. [시각적 미학 및 EXIF 광학 진단]\n- 안정적인 구도입니다.\n\n"
                "## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n- 양호합니다.\n\n"
                "## 3. [현장 재촬영 및 보정 실전 기술 조언]\n- 현행 유지."
            )

        def unload_model(self):
            pass

    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: SpyGemmaAdapter())

    # Case 1: VR 2/3 failure -> Gemma fallback
    photo_vr_fail = "tc_crt_35_vr_fail_fallback"
    _seed_photo(photo_vr_fail)
    captured_vr_fail: list[dict] = []
    orig_update = critique_status_manager.update

    def spy_update(pid, step, total_steps, message, progress, status="processing", **extra):
        if pid in (photo_vr_fail, "tc_crt_35_vqa_fail_fallback"):
            captured_vr_fail.append({"photo_id": pid, "progress": progress, "status": status, "extra": dict(extra)})
        return orig_update(pid, step, total_steps, message, progress, status=status, **extra)

    monkeypatch.setattr(critique_status_manager, "update", spy_update)

    uni_vr_fail = UniPerceptAdapter()
    uni_vr_fail.device = "cpu"
    uni_vr_fail.model = type("DummyModel", (), {"chat": lambda *a, **kw: "ok"})()
    uni_vr_fail.tokenizer = object()
    monkeypatch.setattr(uni_vr_fail, "_prepare_pixel_values", lambda img, **kw: None)
    monkeypatch.setattr(uni_vr_fail, "_extract_shared_visual_embeddings", lambda pv, **kw: None)
    monkeypatch.setattr(
        uni_vr_fail,
        "compute_official_vr_score",
        lambda pv, desc, **kw: 84.2 if desc == "aesthetics" else (_ for _ in ()).throw(RuntimeError(f"fail {desc}")),
    )
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: uni_vr_fail)

    res_vr_fail = await ChatService.generate_photo_critique(
        schemas.CritiqueRequest(photo_id=photo_vr_fail, engine="unipercept")
    )
    assert res_vr_fail["status"] == "completed"
    assert res_vr_fail["overall_score"] is None
    assert critique_status_manager.get(photo_vr_fail)["live_scores"] is None
    vr_fail_updates = [u for u in captured_vr_fail if u["photo_id"] == photo_vr_fail]
    for upd in vr_fail_updates:
        ls = upd["extra"].get("live_scores")
        if ls:
            assert 70.0 not in ls.values()
    assert vr_fail_updates[-2]["extra"].get("live_scores") is None and "live_scores" in vr_fail_updates[-2]["extra"]
    assert vr_fail_updates[-1]["extra"].get("live_scores") is None and "live_scores" in vr_fail_updates[-1]["extra"]
    critique_status_manager.clear(photo_vr_fail)

    # Case 2: VR succeeds (sets live_scores), then VQA fails -> Gemma fallback clears stale live_scores
    photo_vqa_fail = "tc_crt_35_vqa_fail_fallback"
    _seed_photo(photo_vqa_fail)

    uni_vqa_fail = UniPerceptAdapter()
    uni_vqa_fail.device = "cpu"
    uni_vqa_fail.model = type("DummyModel", (), {"chat": lambda *a, **kw: "ok"})()
    uni_vqa_fail.tokenizer = object()
    monkeypatch.setattr(uni_vqa_fail, "_prepare_pixel_values", lambda img, **kw: None)
    monkeypatch.setattr(uni_vqa_fail, "_extract_shared_visual_embeddings", lambda pv, **kw: None)
    monkeypatch.setattr(uni_vqa_fail, "compute_official_vr_score", lambda pv, desc, **kw: 88.0)
    monkeypatch.setattr(
        uni_vqa_fail,
        "generate_perceptual_anchor_vqa",
        lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("VQA OOM")),
    )
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: uni_vqa_fail)

    res_vqa_fail = await ChatService.generate_photo_critique(
        schemas.CritiqueRequest(photo_id=photo_vqa_fail, engine="unipercept")
    )
    assert res_vqa_fail["status"] == "completed"
    assert res_vqa_fail["overall_score"] is None
    final_snap = critique_status_manager.get(photo_vqa_fail)
    assert final_snap["status"] == "completed"
    assert final_snap["live_scores"] is None
    vqa_fail_updates = [u for u in captured_vr_fail if u["photo_id"] == photo_vqa_fail]
    gemma_entry = [u for u in vqa_fail_updates if u["progress"] == 50]
    assert gemma_entry and "live_scores" in gemma_entry[0]["extra"] and gemma_entry[0]["extra"]["live_scores"] is None
    assert "live_scores" in vqa_fail_updates[-2]["extra"] and vqa_fail_updates[-2]["extra"]["live_scores"] is None
    assert "live_scores" in vqa_fail_updates[-1]["extra"] and vqa_fail_updates[-1]["extra"]["live_scores"] is None
    critique_status_manager.clear(photo_vqa_fail)


def test_refactor_11_tqdm_proxy_handles_non_finite_increment_and_logs_len_typeerror(caplog):
    """
    REFACTOR-11 (Red -> Green):
    - _TqdmTelemetryProxy.update must guard non-finite increments (NaN/Inf/-Inf) without OverflowError/ValueError.
    - _resolve_tqdm_total must log at DEBUG level instead of silently ignoring TypeError from __len__.
    """
    import logging
    from services.critique_telemetry import _TqdmTelemetryProxy

    class BadLenIterable:
        def __len__(self):
            raise TypeError("object has no dynamic len")

        def __iter__(self):
            return iter([])

    class DummyInner:
        def __init__(self, *args, **kwargs):
            self.total = kwargs.get("total", 0)
            self.desc = kwargs.get("desc", "")
            self.updates = []

        def update(self, increment=1):
            self.updates.append(increment)
            return True

    events = []
    clock = [0.0]
    with caplog.at_level(logging.DEBUG, logger="focal_node.critique_telemetry"):
        proxy = _TqdmTelemetryProxy(
            DummyInner,
            (BadLenIterable(),),
            {"total": 10, "desc": "Weights"},
            on_progress=lambda loaded, total, desc: events.append((loaded, total, desc)),
            interval_sec=0.0,
            clock=lambda: clock[0],
        )
        # Trigger __len__ TypeError path when total kwarg is omitted
        _TqdmTelemetryProxy(
            DummyInner,
            (BadLenIterable(),),
            {},
            on_progress=lambda *a: None,
            interval_sec=0.0,
            clock=lambda: clock[0],
        )

    assert any("TypeError" in rec.message or "len" in rec.message.lower() for rec in caplog.records)

    proxy.update(float("nan"))
    proxy.update(float("inf"))
    proxy.update(float("-inf"))
    proxy.update(2)
    assert events == [(2, 10, "Weights")]
    assert proxy._inner.updates == [2]


def test_tc_crt_38_section_index_monotonic_and_unipercept_total_steps_3(monkeypatch):
    """TC-CRT-38: current_section_index advances None->0->1->2->3 and UniPercept emits total_steps=3."""
    import transformers
    from transformers.utils import logging as hf_logging
    from PIL import Image

    detector = CritiqueSectionMilestoneDetector()
    assert detector.current_section_index is None
    observed_indices = []
    for chunk in ("서두 텍스트", "> **한 줄 총평**:", "## 1. 미학", "## 2. 결함", "## 3. 조언", "## 1. 재등장"):
        detector.feed(chunk)
        observed_indices.append(detector.current_section_index)
    assert observed_indices == [None, 0, 1, 2, 3, 3]

    photo_id = "tc_crt_38_uni_total_steps"
    run_id = critique_status_manager.start_run(photo_id)
    recorded_updates: list[dict] = []
    orig_update = critique_status_manager.update

    def capture_update(pid, step, total_steps, message, progress, status="processing", **extra):
        if pid == photo_id:
            recorded_updates.append(
                {"step": step, "total_steps": total_steps, "progress": progress, "status": status, **extra}
            )
        return orig_update(pid, step, total_steps, message, progress, status=status, **extra)

    monkeypatch.setattr(critique_status_manager, "update", capture_update)

    class DummyLM:
        def get_input_embeddings(self):
            return lambda ids: torch.zeros((ids.shape[0], ids.shape[1], 8), dtype=torch.float32)

        def __call__(self, inputs_embeds=None, attention_mask=None, return_dict=True):
            logits = torch.zeros((1, 2, 101), dtype=torch.float32)
            logits[0, -1, 82] = 20.0
            return type("Out", (), {"logits": logits})()

        def generate(self, **kwargs):
            streamer = kwargs.get("streamer")
            if streamer is not None:
                streamer.put(torch.tensor([[1, 2, 3, 4]]))
                streamer.put(torch.tensor([101]))
                streamer.put(torch.tensor([102]))
                streamer.end()
            return torch.tensor([[1, 2, 3]])

    class DummyModel:
        num_image_token = 2

        def __init__(self):
            self.language_model = DummyLM()
            self.img_context_token_id = None

        def to(self, device):
            return self

        def eval(self):
            return self

        def extract_feature(self, pixel_values):
            return torch.ones((1, 2, 8), dtype=torch.float32)

    class DummyTokenizer:
        def convert_tokens_to_ids(self, tok):
            return 99 if tok == "<IMG_CONTEXT>" else 151645

        def __call__(self, query, return_tensors="pt"):
            return {
                "input_ids": torch.tensor([[10, 99, 99, 11]]),
                "attention_mask": torch.ones((1, 4), dtype=torch.long),
            }

        def batch_decode(self, output_ids, skip_special_tokens=True):
            return ["Clean balanced composition."]

    def fake_from_pretrained(*args, **kwargs):
        with hf_logging.tqdm(total=3, desc="Loading shards") as pbar:
            for _ in range(3):
                pbar.update(1)
        return DummyModel()

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", lambda *a, **kw: DummyTokenizer())
    monkeypatch.setattr(transformers.AutoProcessor, "from_pretrained", lambda *a, **kw: object())
    monkeypatch.setattr(transformers.AutoModel, "from_pretrained", fake_from_pretrained)
    monkeypatch.setattr("services.unipercept_runtime._has_cached_model_snapshot", lambda *a: False)

    adapter = UniPerceptAdapter()
    adapter.device = "cpu"
    adapter.torch_dtype = torch.float32
    adapter._cached_preferential_ids = list(range(101))
    monkeypatch.setattr(adapter, "_safe_load_pil_image", lambda p: Image.new("RGB", (64, 64)))
    monkeypatch.setattr(adapter, "_prepare_pixel_values", lambda img, **kw: torch.zeros((1, 3, 448, 448)))
    monkeypatch.setattr(adapter, "_resolve_conversation_template", lambda m: None)

    try:
        adapter.generate_full_ensemble_critique("/fake/tc_crt_38.jpg", photo_id=photo_id, run_id=run_id)

        sub_phases = {entry.get("sub_phase") for entry in recorded_updates}
        assert {"loading_model", "vision_encode", "scoring", "prefill", "generating"} <= sub_phases
        assert all(entry["total_steps"] == 3 for entry in recorded_updates)
        assert all(entry.get("active_section") is None for entry in recorded_updates)
        assert all(
            entry["step"] == 1
            for entry in recorded_updates
            if entry.get("sub_phase") in ("loading_model", "vision_encode", "scoring")
        )
        assert all(
            entry["step"] == 2
            for entry in recorded_updates
            if entry.get("sub_phase") in ("prefill", "generating")
        )
        step_durations = critique_status_manager.get(photo_id)["step_durations"]
        assert step_durations is not None
        assert isinstance(step_durations.get("1"), float) and step_durations["1"] >= 0.0
    finally:
        adapter.unload_model()
        critique_status_manager.clear(photo_id)


def test_tc_crt_51_tqdm_proxy_update_accepts_n_kwarg_and_preserves_guards():
    """DEFECT-22 (Red -> Green): _TqdmTelemetryProxy.update accepts keyword n= matching tqdm.tqdm.update(n=1)."""
    from transformers.utils import logging as hf_logging
    from services.critique_telemetry import _TqdmTelemetryProxy

    class StandardTqdmInner:
        def __init__(self, *args, **kwargs):
            self.total = kwargs.get("total", 0)
            self.desc = kwargs.get("desc", "")
            self.updates = []

        def update(self, n=1):
            self.updates.append(n)
            return len(self.updates)

    events = []
    clock = [0.0]
    proxy = _TqdmTelemetryProxy(
        StandardTqdmInner,
        (),
        {"total": 10, "desc": "Weights"},
        on_progress=lambda loaded, total, desc: events.append((loaded, total, desc)),
        interval_sec=0.0,
        clock=lambda: clock[0],
    )

    # Keyword argument n=, positional argument, and default call
    assert proxy.update(n=2) == 1
    assert proxy.update(3) == 2
    assert proxy.update() == 3

    # Non-finite guards (positional and keyword n=) must be ignored without calling inner.update
    assert proxy.update(n=float("nan")) is None
    assert proxy.update(float("inf")) is None
    assert proxy.update(n=float("-inf")) is None

    # bool values must not increment _loaded or emit telemetry progress
    assert proxy.update(n=True) == 4
    assert proxy.update(False) == 5

    assert proxy._loaded == 6
    assert events == [
        (2, 10, "Weights"),
        (5, 10, "Weights"),
        (6, 10, "Weights"),
    ]
    assert proxy._inner.updates == [2, 3, 1, True, False]

    # Integration via transformers hf_logging.tqdm(..., total=...) with progress bar enabled & disabled
    hook_events = []
    was_active = hf_logging.is_progress_bar_enabled()
    hf_logging.disable_progress_bar()
    try:
        with hf_tqdm_progress_hook(
            lambda loaded, total, desc: hook_events.append((loaded, total, desc)),
            interval_sec=0.0,
            clock=lambda: clock[0],
        ):
            with hf_logging.tqdm(total=5, desc="Shards") as pbar:
                pbar.update(n=2)
                pbar.update(3)
    finally:
        if was_active:
            hf_logging.enable_progress_bar()

    assert hook_events[0] == (2, 5, "Shards")
    assert hook_events[-1] == (5, 5, "Shards")

    # Integration with real tqdm.tqdm (streamed to StringIO)
    import io
    import tqdm

    real_tqdm_events = []
    real_proxy = _TqdmTelemetryProxy(
        tqdm.tqdm,
        (),
        {"total": 4, "desc": "RealTqdm", "file": io.StringIO()},
        on_progress=lambda loaded, total, desc: real_tqdm_events.append((loaded, total, desc)),
        interval_sec=0.0,
        clock=lambda: clock[0],
    )
    real_proxy.update(n=2)
    real_proxy.update(2)
    assert real_tqdm_events == [(2, 4, "RealTqdm"), (4, 4, "RealTqdm")]
    assert real_proxy._inner.n == 4
    real_proxy.close()
