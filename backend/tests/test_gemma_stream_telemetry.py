"""Unit and integration tests for Step 3 Gemma streaming telemetry and orchestration (TC-CRT-27/30)."""

from contextlib import contextmanager
import json
import os
import shutil
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

import models
import schemas
from services.chat_service import ChatService
from services.critique_status import CritiqueCancelledException, critique_status_manager
from services.critique_telemetry import EMA_ALPHA, EMA_KEY_GEMMA_OUTPUT, GEMMA_DISPLAY_NAME
from services.mlx_adapters import GemmaAdapter


def _build_mock_processor():
    mock_tokenizer = MagicMock()
    mock_tokenizer.apply_chat_template.return_value = "<formatted_prompt>"
    mock_processor = MagicMock()
    mock_processor.tokenizer = mock_tokenizer
    return mock_processor


def _capture_status_updates(monkeypatch, photo_id: str) -> list[dict]:
    recorded: list[dict] = []
    original_update = critique_status_manager.update

    def spy_update(pid, step, total_steps, message, progress, status="processing", **extra):
        if pid == photo_id:
            recorded.append(
                {
                    "step": step,
                    "total_steps": total_steps,
                    "message": message,
                    "progress": progress,
                    "status": status,
                    **extra,
                }
            )
        return original_update(pid, step, total_steps, message, progress, status=status, **extra)

    monkeypatch.setattr(critique_status_manager, "update", spy_update)
    return recorded


def _seed_test_image(db_session, tmp_path, photo_id: str) -> str:
    fixture_path = os.path.join(os.path.dirname(__file__), "fixtures", "test_scenic.jpg")
    if not os.path.exists(fixture_path):
        fixture_path = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")
    target_path = tmp_path / f"{photo_id}.jpg"
    shutil.copyfile(fixture_path, target_path)
    db_session.add(
        models.Image(
            id=photo_id,
            parent_dir=str(tmp_path),
            file_path=str(target_path),
            file_name=target_path.name,
            file_size=1024,
            file_mtime=1.0,
            mime_type="image/jpeg",
            is_favorite=False,
        )
    )
    db_session.commit()
    return str(target_path)


def test_gemma_cold_load_vs_keep_alive_hit_status(monkeypatch):
    """Cold load emits loading_model (50%), whereas keep-alive cache hit skips directly to prefill."""
    photo_cold = "test_gemma_cold_load"
    run_cold = critique_status_manager.reset(photo_cold)
    cold_updates = _capture_status_updates(monkeypatch, photo_cold)

    adapter = GemmaAdapter()

    def fake_load():
        adapter.model = MagicMock(name="GemmaColdModel")
        adapter.processor = _build_mock_processor()

    monkeypatch.setattr(adapter, "_load_model_locked", fake_load)

    def single_chunk_stream(*args, **kwargs):
        yield SimpleNamespace(
            text="> **한 줄 총평**: 선명합니다.",
            is_draft=False,
            prompt_tokens=80,
            prompt_tps=320.0,
            generation_tokens=24,
            generation_tps=48.0,
        )

    with patch("mlx_vlm.stream_generate", side_effect=single_chunk_stream):
        adapter.generate_perceptual_critique(
            image_path="/fake/img.jpg",
            perceptual_anchor="Sharp contrast.",
            photo_id=photo_cold,
            run_id=run_cold,
        )

    assert cold_updates[0]["sub_phase"] == "loading_model"
    assert cold_updates[0]["model_name"] == GEMMA_DISPLAY_NAME
    assert cold_updates[0]["message"] == "Gemma 4 12B 메모리 적재 중"
    assert cold_updates[0]["progress"] == 50
    assert cold_updates[1]["sub_phase"] == "prefill"
    assert cold_updates[1]["progress"] == 55
    assert any(entry["sub_phase"] == "generating" for entry in cold_updates)

    # Keep-alive hit: model & processor already loaded -> must skip loading_model
    photo_warm = "test_gemma_keep_alive_hit"
    run_warm = critique_status_manager.reset(photo_warm)
    warm_updates = _capture_status_updates(monkeypatch, photo_warm)

    with patch("mlx_vlm.stream_generate", side_effect=single_chunk_stream):
        adapter.generate_perceptual_critique(
            image_path="/fake/img.jpg",
            perceptual_anchor="Sharp contrast.",
            photo_id=photo_warm,
            run_id=run_warm,
        )

    assert not any(entry.get("sub_phase") == "loading_model" for entry in warm_updates)
    assert warm_updates[0]["sub_phase"] == "prefill"
    assert warm_updates[0]["progress"] == 55
    adapter.unload_model()


def test_tc_crt_27_stream_telemetry_split_milestones_draft_skip_and_ema(monkeypatch, tmp_path):
    """TC-CRT-27: Split milestones, draft chunk skip, raw text hiding, monotonic progress, and EMA."""
    from services import critique_telemetry

    ema_path = tmp_path / "critique_telemetry_ema.json"
    monkeypatch.setattr(critique_telemetry.telemetry_ema_store, "_storage_path", str(ema_path))

    photo_id = "tc_crt_27_stream_photo"
    run_id = critique_status_manager.reset(photo_id)
    updates = _capture_status_updates(monkeypatch, photo_id)

    adapter = GemmaAdapter()
    adapter.model = MagicMock(name="GemmaWarm")
    adapter.processor = _build_mock_processor()

    raw_secret_tokens = ["SECRET_DRAFT_FRAGMENT", "비밀_미완성_원문_A", "비밀_미완성_원문_B"]
    stream_chunks = [
        SimpleNamespace(
            text="SECRET_DRAFT_FRAGMENT",
            is_draft=True,
            prompt_tokens=150,
            prompt_tps=512.34,
            generation_tokens=999,
            generation_tps=99.9,
        ),
        SimpleNamespace(
            text="> **한 줄 총평**: 비밀_미완성_원문_A\n\n",
            is_draft=False,
            prompt_tokens=150,
            prompt_tps=512.34,
            generation_tokens=12,
            generation_tps=41.26,
        ),
        SimpleNamespace(
            text="## 1. [시각적 미학 및 EXIF 광학 진단]\n- 비밀_미완성_원문_B\n\n",
            is_draft=False,
            prompt_tokens=150,
            prompt_tps=512.34,
            generation_tokens=36,
            generation_tps=44.52,
        ),
        SimpleNamespace(
            text="## ",
            is_draft=False,
            prompt_tokens=150,
            prompt_tps=512.34,
            generation_tokens=40,
            generation_tps=45.0,
        ),
        SimpleNamespace(
            text="2. [구도 및 화질 결함과 왜곡 위치 지적]\n- 주변부 비네팅 관찰.\n\n",
            is_draft=False,
            prompt_tokens=150,
            prompt_tps=512.34,
            generation_tokens=85,
            generation_tps=46.84,
        ),
        SimpleNamespace(
            text="## 3. [현장 재촬영 및 보정 실전 기술 조언]\n- 조리개 F2.8 권장.",
            is_draft=False,
            prompt_tokens=150,
            prompt_tps=512.34,
            generation_tokens=120,
            generation_tps=47.18,
        ),
    ]

    with patch("mlx_vlm.stream_generate", return_value=iter(stream_chunks)):
        output = adapter.generate_perceptual_critique(
            image_path="/fake/img.jpg",
            perceptual_anchor="Crisp highlights.",
            scores_dict={"overall": 88, "iaa": 90, "iqa": 86, "ista": 87},
            photo_id=photo_id,
            run_id=run_id,
        )

    assert "SECRET_DRAFT_FRAGMENT" not in output
    assert "비밀_미완성_원문_A" in output
    assert "앙상블 비평 스코어보드" in output

    expected_milestones = [
        "한 줄 총평 정리 중",
        "[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중",
        "[2/3] 구도 및 화질 결함·왜곡 분석 작성 중",
        "[3/3] 현장 재촬영 및 보정 솔루션 작성 중",
    ]
    observed_messages = [entry["message"] for entry in updates]
    milestone_positions = [observed_messages.index(msg) for msg in expected_milestones]
    assert milestone_positions == sorted(milestone_positions)

    for entry in updates:
        for secret in raw_secret_tokens:
            assert secret not in entry["message"]

    progress_series = [entry["progress"] for entry in updates]
    assert progress_series == sorted(progress_series)
    assert progress_series[0] == 55
    assert 55 <= progress_series[-1] <= 96

    final_generating = [entry for entry in updates if entry.get("sub_phase") == "generating"][-1]
    assert final_generating["model_name"] == GEMMA_DISPLAY_NAME
    assert final_generating["generated_tokens"] == 120
    assert final_generating["prompt_tokens"] == 150
    assert final_generating["prompt_tps"] == 512.3
    assert final_generating["tokens_per_sec"] == 47.2

    expected_ema = int(round((1.0 - EMA_ALPHA) * 1400 + EMA_ALPHA * 120))
    persisted_ema = json.loads(ema_path.read_text(encoding="utf-8"))
    assert persisted_ema[EMA_KEY_GEMMA_OUTPUT] == expected_ema
    adapter.unload_model()


def test_tc_crt_27_stream_cancellation_stops_immediately_unloads_and_skips_ema(monkeypatch, tmp_path):
    """TC-CRT-27: Cancelling after chunk 2 halts stream consumption, unloads 12GB, and skips EMA."""
    from services import critique_telemetry

    ema_path = tmp_path / "critique_telemetry_ema.json"
    monkeypatch.setattr(critique_telemetry.telemetry_ema_store, "_storage_path", str(ema_path))

    photo_id = "tc_crt_27_cancel_photo"
    run_id = critique_status_manager.reset(photo_id)

    adapter = GemmaAdapter()
    adapter.model = MagicMock(name="GemmaCancelTarget")
    adapter.processor = _build_mock_processor()

    consumed_indices: list[int] = []
    stream_closed = [False]

    class SpyStreamIterator:
        def __init__(self):
            self._index = 0

        def __iter__(self):
            return self

        def __next__(self):
            if self._index >= 10:
                raise StopIteration
            current = self._index
            self._index += 1
            consumed_indices.append(current)
            if current == 1:
                critique_status_manager.request_cancel(photo_id)
            return SimpleNamespace(
                text=f"청크 {current} ",
                is_draft=False,
                prompt_tokens=100,
                prompt_tps=300.0,
                generation_tokens=(current + 1) * 5,
                generation_tps=40.0,
            )

        def close(self):
            stream_closed[0] = True

    with patch("mlx_vlm.stream_generate", return_value=SpyStreamIterator()):
        with pytest.raises(CritiqueCancelledException):
            adapter.generate_perceptual_critique(
                image_path="/fake/img.jpg",
                perceptual_anchor="Moody street.",
                photo_id=photo_id,
                run_id=run_id,
            )

    assert consumed_indices == [0, 1]
    assert stream_closed[0] is True
    assert adapter.model is None
    assert adapter.processor is None
    assert adapter.active_requests == 0
    assert not ema_path.exists()


def _build_two_pass_stream(model, processor, **kwargs):
    return iter(
        [
            SimpleNamespace(
                text="> **한 줄 총평**: 빛의 흐름이 자연스럽습니다.\n\n",
                is_draft=False,
                prompt_tokens=90,
                prompt_tps=400.0,
                generation_tokens=20,
                generation_tps=50.0,
            ),
            SimpleNamespace(
                text=(
                    "## 1. [시각적 미학 및 EXIF 광학 진단]\n- 안정된 구도.\n\n"
                    "## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n- 경미한 노이즈.\n\n"
                    "## 3. [현장 재촬영 및 보정 실전 기술 조언]\n- ISO 400 권장."
                ),
                is_draft=False,
                prompt_tokens=90,
                prompt_tps=400.0,
                generation_tokens=60,
                generation_tps=52.0,
            ),
        ]
    )


@pytest.mark.asyncio
async def test_tc_crt_30_backend_gemma4_standalone_and_unipercept_fallback_orchestration(
    db_session, monkeypatch, tmp_path
):
    """TC-CRT-30 (Backend): engine='gemma4' and UniPercept-error fallback stream Step 3 and save Step 4."""
    from services import critique_telemetry

    ema_path = tmp_path / "critique_telemetry_ema.json"
    monkeypatch.setattr(critique_telemetry.telemetry_ema_store, "_storage_path", str(ema_path))

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    # 1. Direct engine="gemma4"
    photo_direct = "tc_crt_30_gemma4_direct"
    _seed_test_image(db_session, tmp_path, photo_direct)
    critique_status_manager.reset(photo_direct)
    direct_updates = _capture_status_updates(monkeypatch, photo_direct)

    start_anchor_calls = []
    orig_set_started = critique_status_manager.set_run_started_at

    def spy_set_started(pid, run_id=None, started_at=None):
        if pid == photo_direct:
            start_anchor_calls.append(run_id)
        return orig_set_started(pid, run_id=run_id, started_at=started_at)

    monkeypatch.setattr(critique_status_manager, "set_run_started_at", spy_set_started)

    adapter = GemmaAdapter()
    adapter.model = MagicMock(name="GemmaStandalone")
    adapter.processor = _build_mock_processor()
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: adapter)

    uni_called = []
    monkeypatch.setattr(
        "services.unipercept_adapter.get_unipercept_adapter",
        lambda: uni_called.append(1) or MagicMock(),
    )

    with patch("mlx_vlm.stream_generate", side_effect=_build_two_pass_stream):
        direct_result = await ChatService.generate_photo_critique(
            schemas.CritiqueRequest(photo_id=photo_direct, engine="gemma4")
        )

    assert len(start_anchor_calls) == 1
    assert uni_called == []
    assert direct_result["status"] == "completed"
    assert direct_result["engine_used"] == "gemma4"
    assert "## 3. [현장 재촬영 및 보정 실전 기술 조언]" in direct_result["critique"]
    assert not any(entry["step"] in (1, 2) for entry in direct_updates)

    direct_progress = [entry["progress"] for entry in direct_updates]
    assert direct_progress == sorted(direct_progress)
    assert direct_progress[0] == 50
    assert direct_progress[-2:] == [98, 100]
    assert direct_updates[-2]["sub_phase"] == "saving"
    assert direct_updates[-1]["status"] == "completed"
    final_direct_status = critique_status_manager.get(photo_direct)
    assert final_direct_status["elapsed_sec"] is not None
    assert final_direct_status["elapsed_sec"] >= 0.0

    saved_direct = db_session.query(models.AIAnalysis).filter_by(image_id=photo_direct).first()
    assert saved_direct is not None and "## 1." in saved_direct.critique

    # 2. Fallback from failing UniPercept -> Gemma 4 pipeline
    photo_fallback = "tc_crt_30_uni_fallback"
    _seed_test_image(db_session, tmp_path, photo_fallback)
    critique_status_manager.reset(photo_fallback)
    fallback_updates = _capture_status_updates(monkeypatch, photo_fallback)

    failing_uni = MagicMock()
    failing_uni.generate_full_ensemble_critique.side_effect = RuntimeError("UniPercept MPS crash")
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: failing_uni)

    with patch("mlx_vlm.stream_generate", side_effect=_build_two_pass_stream):
        fallback_result = await ChatService.generate_photo_critique(
            schemas.CritiqueRequest(photo_id=photo_fallback, engine="unipercept")
        )

    assert fallback_result["status"] == "completed"
    fallback_progress = [entry["progress"] for entry in fallback_updates]
    assert fallback_progress == sorted(fallback_progress)
    assert fallback_updates[-2]["sub_phase"] == "saving"
    assert fallback_updates[-2]["progress"] == 98
    assert fallback_updates[-1]["status"] == "completed"
    assert fallback_updates[-1]["progress"] == 100

    saved_fallback = db_session.query(models.AIAnalysis).filter_by(image_id=photo_fallback).first()
    assert saved_fallback is not None and "## 3." in saved_fallback.critique
    adapter.unload_model()


def _build_empty_stream(*args, **kwargs):
    return iter(
        [
            SimpleNamespace(
                text="   \n  ",
                is_draft=False,
                prompt_tokens=60,
                prompt_tps=300.0,
                generation_tokens=1,
                generation_tps=20.0,
            )
        ]
    )


@pytest.mark.asyncio
async def test_tc_crt_34_defect_15_empty_perceptual_critique_triggers_fallback_or_error(
    db_session, monkeypatch, tmp_path
):
    """
    TC-CRT-34 / DEFECT-15 (Red -> Green):
    Empty/whitespace Gemma perceptual critique must raise before prepending scoreboard
    so _run_gemma_perceptual_stage falls back to raw_en (or errors when raw_en is empty).
    """
    from services import chat_service as chat_mod

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    adapter = GemmaAdapter()
    adapter.model = MagicMock(name="GemmaEmptyOutput")
    adapter.processor = _build_mock_processor()
    scores = {"overall": 88, "iaa": 90, "iqa": 86, "ista": 87}

    # 1. Direct GemmaAdapter call with empty stream output must raise RuntimeError (no scoreboard shell)
    with patch("mlx_vlm.stream_generate", side_effect=_build_empty_stream):
        with pytest.raises(RuntimeError, match="empty output"):
            adapter.generate_perceptual_critique(
                image_path="/fake/img.jpg",
                perceptual_anchor="Crisp highlights.",
                scores_dict=scores,
            )

    # 2. _run_gemma_perceptual_stage when Gemma returns whitespace directly must fall back to raw_en
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: adapter)
    monkeypatch.setattr(adapter, "generate_perceptual_critique", lambda *a, **kw: "   \n ")
    fallback_text, returned_scores, returned_raw_en = await chat_mod._run_gemma_perceptual_stage(
        "/fake/img.jpg",
        {},
        "tc_crt_34_stage_photo",
        {"critique": "Clean compositional balance.", "scores": dict(scores)},
    )
    assert "앙상블 비평 스코어보드" in fallback_text
    assert "Clean compositional balance." in fallback_text
    assert returned_scores == scores
    assert returned_raw_en == "Clean compositional balance."

    # 3. End-to-end pipeline: Gemma empty stream + valid raw_en falls back to raw_en + scoreboard
    photo_fallback = "tc_crt_34_fallback_raw_en"
    _seed_test_image(db_session, tmp_path, photo_fallback)
    critique_status_manager.reset(photo_fallback)

    fake_uni = MagicMock()
    fake_uni.generate_full_ensemble_critique.return_value = {
        "critique": "Clean compositional balance.",
        "scores": dict(scores),
        "quality_score": 88,
    }
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: fake_uni)

    empty_stream_adapter = GemmaAdapter()
    empty_stream_adapter.model = MagicMock(name="GemmaEmptyStream")
    empty_stream_adapter.processor = _build_mock_processor()
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: empty_stream_adapter)
    monkeypatch.setattr(
        "services.chat_service._unload_critique_models",
        lambda force=False: empty_stream_adapter.unload_model(),
    )

    with patch("mlx_vlm.stream_generate", side_effect=_build_empty_stream):
        fallback_result = await ChatService.generate_photo_critique(
            schemas.CritiqueRequest(photo_id=photo_fallback, engine="unipercept")
        )

    assert fallback_result["status"] == "completed"
    assert "앙상블 비평 스코어보드" in fallback_result["critique"]
    assert "Clean compositional balance." in fallback_result["critique"]
    saved_fallback = db_session.query(models.AIAnalysis).filter_by(image_id=photo_fallback).first()
    assert saved_fallback is not None and "Clean compositional balance." in saved_fallback.critique

    # 4. End-to-end pipeline: Gemma empty stream + empty raw_en must transition to error, not save shell
    photo_err = "tc_crt_34_empty_both"
    image_path = _seed_test_image(db_session, tmp_path, photo_err)
    critique_status_manager.reset(photo_err)
    fake_uni.generate_full_ensemble_critique.return_value = {
        "critique": "   ",
        "scores": dict(scores),
        "quality_score": 88,
    }

    with patch("mlx_vlm.stream_generate", side_effect=_build_empty_stream):
        with pytest.raises(RuntimeError, match="empty output"):
            await ChatService.generate_photo_critique(
                schemas.CritiqueRequest(photo_id=photo_err, engine="unipercept")
            )

    status_snapshot = critique_status_manager.get(photo_err)
    assert status_snapshot["status"] == "error"
    assert db_session.query(models.AIAnalysis).filter_by(image_id=photo_err).first() is None
    assert image_path


def test_tc_crt_34_defect_15_document_structuring_preserves_draft_on_short_or_empty_output(monkeypatch):
    """
    TC-CRT-34 / DEFECT-15 (Red -> Green):
    Empty or <=30-char document structuring output must return the original critique_draft
    before _preserve_scoreboard_header inflates its length past 30 chars.
    """
    adapter = GemmaAdapter()
    adapter.model = MagicMock(name="GemmaPolish")
    adapter.processor = _build_mock_processor()

    critique_draft = (
        "[6-Way 앙상블 비평 스코어보드]\n"
        "- 최종 종합 평점: 88점 / 100점\n"
        "- 미학 및 구도 (IAA): 90점\n"
        "- 화질 및 선명도 (IQA): 86점\n"
        "- 구조 및 질감 (ISTA): 87점\n\n"
        "## 1. [시각적 미학 및 EXIF 광학 진단]\n"
        "- 전경에서 원경으로 이어지는 시선 흐름이 매우 안정적이며 빛 모델링이 우수합니다."
    )

    for short_output in ("", "   \n  ", "짧은 요약 결과입니다."):
        with patch.object(adapter, "_run_mlx_vlm_stream_generation", return_value=short_output):
            polished = adapter.format_and_structure_critique(critique_draft)
        assert polished == critique_draft
        assert "시선 흐름이 매우 안정적이며" in polished

    valid_output = (
        "> **한 줄 총평**: 균형 잡힌 구도와 선예도가 돋보이는 완성도 높은 작품입니다.\n\n"
        "## 1. [시각적 미학 및 EXIF 광학 진단]\n"
        "- 빛의 방향성과 피사체 분리감이 탁월하게 표현되었습니다."
    )
    with patch.object(adapter, "_run_mlx_vlm_stream_generation", return_value=valid_output):
        polished_valid = adapter.format_and_structure_critique(critique_draft)
    assert "[6-Way 앙상블 비평 스코어보드]" in polished_valid
    assert "탁월하게 표현되었습니다." in polished_valid
    adapter.unload_model()
