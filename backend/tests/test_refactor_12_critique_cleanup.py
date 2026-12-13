"""Regression tests for REFACTOR-12 critique contract, empty output guard, and lifecycle unification."""

from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

import models
import schemas
from services.base_model import BaseKeepAliveModel
from services.chat_service import ChatService, _build_cancelled_response
from services.critique_status import CritiqueCancelledException, critique_status_manager
from services.mlx_adapters import GemmaAdapter
from services.unipercept_adapter import UniPerceptAdapter


@pytest.fixture(autouse=True)
def _cleanup_critique_status_manager():
    with critique_status_manager._lock:
        before_ids = (
            set(critique_status_manager._statuses.keys())
            | set(critique_status_manager._cancelled_ids)
            | set(critique_status_manager._active_run_ids.keys())
        )
    yield
    with critique_status_manager._lock:
        after_ids = (
            set(critique_status_manager._statuses.keys())
            | set(critique_status_manager._cancelled_ids)
            | set(critique_status_manager._active_run_ids.keys())
        )
    for pid in after_ids - before_ids:
        critique_status_manager.clear(pid)


def _seed_photo(db_session, tmp_path, photo_id: str) -> str:
    img_path = tmp_path / f"{photo_id}.jpg"
    img_path.write_bytes(b"fake-jpeg-bytes")
    db_session.add(
        models.Image(
            id=photo_id,
            parent_dir=str(tmp_path),
            file_path=str(img_path),
            file_name=f"{photo_id}.jpg",
            file_size=len(b"fake-jpeg-bytes"),
            file_mtime=1.0,
            mime_type="image/jpeg",
        )
    )
    db_session.commit()
    return str(img_path)


def _mock_processor():
    proc = MagicMock()
    proc.tokenizer.apply_chat_template.return_value = "<prompt>"
    return proc


@pytest.mark.asyncio
async def test_engine_used_normalizes_none_and_reports_gemma4_on_fallback(
    db_session, monkeypatch, tmp_path
):
    """engine=None normalizes to 'unipercept', and UniPercept->Gemma fallback reports 'gemma4'."""

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    # 1. engine=None normalizes to "unipercept"
    photo_none = "ref12_engine_none"
    _seed_photo(db_session, tmp_path, photo_none)
    critique_status_manager.reset(photo_none)

    mock_uni = MagicMock()
    mock_uni.generate_full_ensemble_critique.return_value = {
        "critique": "Clean architectural lines.",
        "scores": {"overall": 85.0, "iaa": 88.0, "iqa": 82.0, "ista": 84.0},
        "quality_score": 85.0,
    }
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: mock_uni)

    mock_gemma = MagicMock()
    mock_gemma.generate_perceptual_critique.return_value = "## 1. [시각적 미학 및 EXIF 광학 진단]\n- 우수합니다."
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)

    res_none = await ChatService.generate_photo_critique(
        schemas.CritiqueRequest(photo_id=photo_none, engine=None)
    )
    assert res_none["status"] == "completed"
    assert res_none["engine_used"] == "unipercept"

    # 2. engine="unipercept" falling back to Gemma reports "gemma4"
    photo_fb = "ref12_engine_fallback"
    _seed_photo(db_session, tmp_path, photo_fb)
    critique_status_manager.reset(photo_fb)

    failing_uni = MagicMock()
    failing_uni.generate_full_ensemble_critique.side_effect = RuntimeError("UniPercept failure")
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: failing_uni)

    fallback_gemma = MagicMock()
    fallback_gemma.generate_deep_critique.return_value = "Gemma fallback draft body"
    fallback_gemma.format_and_structure_critique.return_value = "## 1. [시각적 미학 및 EXIF 광학 진단]\n- 폴백 완료."
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: fallback_gemma)

    res_fb = await ChatService.generate_photo_critique(
        schemas.CritiqueRequest(photo_id=photo_fb, engine="unipercept")
    )
    assert res_fb["status"] == "completed"
    assert res_fb["engine_used"] == "gemma4"

    # 3. Cancelled after fallback to Gemma reports "gemma4"
    photo_cancel = "ref12_fallback_cancel"
    _seed_photo(db_session, tmp_path, photo_cancel)
    critique_status_manager.reset(photo_cancel)

    def cancel_in_gemma(*args, **kwargs):
        raise CritiqueCancelledException("Cancelled in Gemma fallback")

    fallback_gemma.generate_deep_critique.side_effect = cancel_in_gemma
    res_cancel = await ChatService.generate_photo_critique(
        schemas.CritiqueRequest(photo_id=photo_cancel, engine="unipercept")
    )
    assert res_cancel["status"] == "cancelled"
    assert res_cancel["engine_used"] == "gemma4"
    assert _build_cancelled_response(None)["engine_used"] == "unipercept"


def test_generate_deep_critique_rejects_empty_output_and_skips_whitespace_ema(
    monkeypatch, tmp_path
):
    """Whitespace-only output raises RuntimeError in generate_deep_critique and skips EMA update."""
    from services import critique_telemetry

    ema_path = tmp_path / "ema.json"
    monkeypatch.setattr(critique_telemetry.telemetry_ema_store, "_storage_path", str(ema_path))
    recorded_counts: list[tuple[str, int]] = []
    monkeypatch.setattr(
        critique_telemetry.telemetry_ema_store,
        "record_token_count",
        lambda key, count: recorded_counts.append((key, count)),
    )

    adapter = GemmaAdapter()
    adapter.model = MagicMock(name="GemmaEmptyDeep")
    adapter.processor = _mock_processor()

    def empty_stream(*args, **kwargs):
        return iter(
            [
                SimpleNamespace(
                    text="   \n\t ",
                    is_draft=False,
                    prompt_tokens=40,
                    prompt_tps=200.0,
                    generation_tokens=5,
                    generation_tps=25.0,
                )
            ]
        )

    with patch("mlx_vlm.stream_generate", side_effect=empty_stream):
        with pytest.raises(RuntimeError, match="Gemma deep critique returned empty output."):
            adapter.generate_deep_critique("/fake/img.jpg", photo_id="ref12_empty_deep")

    assert recorded_counts == [], f"Whitespace-only output must not record EMA: {recorded_counts}"
    adapter.unload_model()


def test_base_model_shared_acquire_and_release_methods_exist_and_work(monkeypatch):
    """BaseKeepAliveModel exposes shared request acquisition/release used by both adapters."""
    assert hasattr(BaseKeepAliveModel, "_acquire_with_peer_exclusion")
    assert hasattr(BaseKeepAliveModel, "_release_request_slot")

    gemma = GemmaAdapter()
    uni = UniPerceptAdapter()
    gemma_model = MagicMock(name="GemmaModel")
    gemma_proc = MagicMock(name="GemmaProc")
    monkeypatch.setattr(
        gemma,
        "_load_model_locked",
        lambda: setattr(gemma, "model", gemma_model) or setattr(gemma, "processor", gemma_proc),
    )

    gemma._acquire_model_request()
    assert gemma.active_requests == 1
    gemma._release_model_request()
    assert gemma.active_requests == 0

    uni_model = MagicMock(name="UniModel")
    monkeypatch.setattr(uni, "_load_model_locked", lambda **kw: setattr(uni, "model", uni_model))
    uni._acquire_model_for_request()
    assert uni.active_requests == 1
    uni._release_model_for_request()
    assert uni.active_requests == 0
    gemma.unload_model()
    uni.unload_model()
