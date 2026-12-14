import math
import pytest
from pydantic import ValidationError

import models
import schemas
from services.critique_status import CritiqueStatusManager, critique_status_manager


def test_critique_status_response_legacy_defaults_and_full_telemetry():
    legacy = schemas.CritiqueStatusResponse(
        photo_id="p_legacy",
        step=1,
        total_steps=4,
        message="점수 산출 중",
        progress=10,
        status="processing",
    )
    assert legacy.sub_phase is None
    assert legacy.model_name is None
    assert legacy.loaded_items is None
    assert legacy.total_items is None
    assert legacy.generated_tokens is None
    assert legacy.expected_tokens is None
    assert legacy.tokens_per_sec is None
    assert legacy.prompt_tokens is None
    assert legacy.prompt_tps is None
    assert legacy.elapsed_sec is None
    assert legacy.live_scores is None

    full = schemas.CritiqueStatusResponse(
        photo_id="p_full",
        step=3,
        total_steps=4,
        message="[2/3] 구도 및 화질 결함·왜곡 분석 작성 중",
        progress=74,
        status="processing",
        sub_phase="generating",
        model_name="Gemma 4 12B",
        loaded_items=3,
        total_items=3,
        generated_tokens=640,
        expected_tokens=1400,
        tokens_per_sec=28.4,
        prompt_tokens=912,
        prompt_tps=185.2,
        elapsed_sec=14.75,
        live_scores=schemas.CritiqueLiveScores(iaa=88.5, iqa=82.0, ista=79.5, overall=87.1),
    )
    assert full.sub_phase == "generating"
    assert full.model_name == "Gemma 4 12B"
    assert full.generated_tokens == 640
    assert full.tokens_per_sec == 28.4
    assert full.live_scores is not None
    assert full.live_scores.iaa == 88.5
    assert full.live_scores.overall == 87.1


@pytest.mark.parametrize(
    "bad_kwargs",
    [
        {"sub_phase": "unknown_phase"},
        {"loaded_items": -1},
        {"total_items": -5},
        {"generated_tokens": -2},
        {"expected_tokens": -10},
        {"prompt_tokens": -3},
        {"tokens_per_sec": -0.1},
        {"prompt_tps": -1.0},
        {"elapsed_sec": -0.5},
        {"tokens_per_sec": float("nan")},
        {"prompt_tps": float("inf")},
        {"elapsed_sec": float("-inf")},
        {"live_scores": {"iaa": float("nan")}},
        {"live_scores": {"iqa": float("inf")}},
        {"live_scores": {"overall": float("-inf")}},
    ],
)
def test_critique_status_response_rejects_invalid_telemetry(bad_kwargs):
    payload = {
        "photo_id": "p_invalid",
        "step": 1,
        "total_steps": 4,
        "message": "진행 중",
        "progress": 10,
        "status": "processing",
        **bad_kwargs,
    }
    with pytest.raises(ValidationError):
        schemas.CritiqueStatusResponse(**payload)


def test_status_manager_sanitizes_invalid_telemetry_and_resets_phase_counters():
    mgr = CritiqueStatusManager()
    run_id = mgr.reset("photo_san")

    mgr.update(
        "photo_san",
        1,
        4,
        "가중치 적재 중",
        12,
        run_id=run_id,
        sub_phase="loading_model",
        model_name="  UniPercept 14B  ",
        loaded_items=40,
        total_items=100,
        generated_tokens=True,
        expected_tokens=-5,
        tokens_per_sec=float("nan"),
        prompt_tokens=False,
        prompt_tps=float("inf"),
        live_scores={"iaa": 85.0, "iqa": math.nan, "ista": True},
    )
    snap1 = mgr.get("photo_san")
    assert snap1["sub_phase"] == "loading_model"
    assert snap1["model_name"] == "UniPercept 14B"
    assert snap1["loaded_items"] == 40
    assert snap1["total_items"] == 100
    assert snap1["generated_tokens"] is None
    assert snap1["expected_tokens"] is None
    assert snap1["tokens_per_sec"] is None
    assert snap1["prompt_tokens"] is None
    assert snap1["prompt_tps"] is None
    assert snap1["live_scores"] == {"iaa": 85.0}

    # Invalid sub_phase and empty model_name sanitize to None; phase counters do not leak
    mgr.update(
        "photo_san",
        2,
        4,
        "앵커 생성 중",
        35,
        run_id=run_id,
        sub_phase="not_a_phase",
        model_name="   ",
        generated_tokens=50,
        expected_tokens=220,
        tokens_per_sec=19.2,
    )
    snap2 = mgr.get("photo_san")
    assert snap2["sub_phase"] is None
    assert snap2["model_name"] is None
    assert snap2["loaded_items"] is None
    assert snap2["total_items"] is None
    assert snap2["generated_tokens"] == 50
    assert snap2["expected_tokens"] == 220
    assert snap2["tokens_per_sec"] == 19.2
    # live_scores preserved across phase transition
    assert snap2["live_scores"] == {"iaa": 85.0}


def test_status_manager_live_scores_merge_copy_and_reset_lifecycle():
    mgr = CritiqueStatusManager()
    run_id = mgr.reset("photo_scores")

    mgr.update(
        "photo_scores",
        1,
        4,
        "IAA 완료",
        22,
        run_id=run_id,
        sub_phase="scoring",
        live_scores={"iaa": 85.0},
    )
    mgr.update(
        "photo_scores",
        1,
        4,
        "IQA 완료",
        26,
        run_id=run_id,
        sub_phase="scoring",
        live_scores={"iqa": 88.0},
    )

    snap = mgr.get("photo_scores")
    assert snap["live_scores"] == {"iaa": 85.0, "iqa": 88.0}

    # Defensive copy check: mutating snapshot must not corrupt manager state
    snap["live_scores"]["iaa"] = 1.0
    assert mgr.get("photo_scores")["live_scores"] == {"iaa": 85.0, "iqa": 88.0}

    # Explicit None clears live_scores
    mgr.update("photo_scores", 2, 4, "비평 작성", 50, run_id=run_id, live_scores=None)
    assert mgr.get("photo_scores")["live_scores"] is None

    # Terminal error/cancelled clears live_scores unless explicitly passed
    mgr.update("photo_scores", 1, 4, "scoring", 25, run_id=run_id, live_scores={"iaa": 90.0})
    mgr.update("photo_scores", 0, 4, "오류", 0, status="error", run_id=run_id)
    assert mgr.get("photo_scores")["live_scores"] is None

    mgr.reset("photo_scores")
    assert mgr.get("photo_scores")["live_scores"] is None


def test_status_manager_elapsed_sec_live_freezing_explicit_and_eviction(monkeypatch):
    clock = [100.0]
    monkeypatch.setattr("services.critique_status.time.monotonic", lambda: clock[0])

    mgr = CritiqueStatusManager(max_history=2)
    run_1 = mgr.start_run("photo_time")

    mgr.update("photo_time", 1, 4, "적재 중", 5, run_id=run_1, sub_phase="loading_model")
    assert mgr.get("photo_time")["elapsed_sec"] == 0.0

    # Advances dynamically without further update() calls
    clock[0] = 104.25
    assert mgr.get("photo_time")["elapsed_sec"] == 4.25

    # set_run_started_at anchors active run, ignores stale run_id
    mgr.set_run_started_at("photo_time", run_id=run_1, started_at=98.0)
    assert mgr.get("photo_time")["elapsed_sec"] == 6.25
    mgr.set_run_started_at("photo_time", run_id=9999, started_at=10.0)
    assert mgr.get("photo_time")["elapsed_sec"] == 6.25

    # Explicit elapsed_sec is respected and not overwritten by live clock
    mgr.update("photo_time", 2, 4, "생성 중", 40, run_id=run_1, elapsed_sec=12.5)
    clock[0] = 120.0
    assert mgr.get("photo_time")["elapsed_sec"] == 12.5

    # Omitting explicit elapsed_sec returns to live monotonic clock
    mgr.update("photo_time", 3, 4, "생성 중", 70, run_id=run_1)
    assert mgr.get("photo_time")["elapsed_sec"] == 22.0

    # Completed freezes elapsed_sec
    clock[0] = 125.5
    mgr.update("photo_time", 4, 4, "완료", 100, status="completed", run_id=run_1)
    clock[0] = 200.0
    assert mgr.get("photo_time")["elapsed_sec"] == 27.5

    # Cancelled freezes elapsed_sec and clears other telemetry
    run_2 = mgr.reset("photo_cancel_time")
    clock[0] = 210.0
    mgr.set_run_started_at("photo_cancel_time", run_id=run_2, started_at=205.0)
    mgr.update(
        "photo_cancel_time",
        1,
        4,
        "적재 중",
        10,
        run_id=run_2,
        sub_phase="loading_model",
        loaded_items=5,
        total_items=10,
    )
    mgr.request_cancel("photo_cancel_time")
    clock[0] = 250.0
    cancelled_snap = mgr.get("photo_cancel_time")
    assert cancelled_snap["status"] == "cancelled"
    assert cancelled_snap["elapsed_sec"] == 5.0
    assert cancelled_snap["sub_phase"] is None
    assert cancelled_snap["loaded_items"] is None

    # Eviction bounds _run_started_at alongside _run_cancel_events (max_history * 4 = 8)
    for idx in range(15):
        rid = mgr.reset(f"evict_{idx}")
        mgr.update(f"evict_{idx}", 4, 4, "done", 100, status="completed", run_id=rid)
    assert len(mgr._run_cancel_events) <= 8
    assert len(mgr._run_started_at) <= 8


def test_api_critique_status_telemetry_serialization_and_fallbacks(client, db_session, monkeypatch):
    # 1. Idle response preserves telemetry keys as None
    resp_idle = client.get("/api/chat/critique/status/telemetry_idle_photo")
    assert resp_idle.status_code == 200
    idle_json = resp_idle.json()
    assert idle_json["status"] == "idle"
    assert idle_json["sub_phase"] is None
    assert idle_json["live_scores"] is None
    assert idle_json["elapsed_sec"] is None

    # 2. Active telemetry + live_scores serialization over HTTP
    clock = [500.0]
    monkeypatch.setattr("services.critique_status.time.monotonic", lambda: clock[0])
    run_id = critique_status_manager.reset("telemetry_active_photo")
    critique_status_manager.update(
        "telemetry_active_photo",
        3,
        4,
        "[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중",
        62,
        status="processing",
        run_id=run_id,
        sub_phase="generating",
        model_name="Gemma 4 12B",
        generated_tokens=310,
        expected_tokens=1400,
        tokens_per_sec=24.6,
        prompt_tokens=840,
        prompt_tps=160.0,
        live_scores={"iaa": 88.2, "iqa": 81.4, "ista": 79.0, "overall": 86.3},
    )
    clock[0] = 507.35
    resp_active = client.get("/api/chat/critique/status/telemetry_active_photo")
    assert resp_active.status_code == 200
    active_json = resp_active.json()
    assert active_json["sub_phase"] == "generating"
    assert active_json["model_name"] == "Gemma 4 12B"
    assert active_json["generated_tokens"] == 310
    assert active_json["expected_tokens"] == 1400
    assert active_json["tokens_per_sec"] == 24.6
    assert active_json["prompt_tokens"] == 840
    assert active_json["prompt_tps"] == 160.0
    assert active_json["elapsed_sec"] == 7.35
    assert active_json["live_scores"] == {
        "iaa": 88.2,
        "iqa": 81.4,
        "ista": 79.0,
        "overall": 86.3,
    }
    critique_status_manager.clear("telemetry_active_photo")

    # 3. DB fallback returns completed critique with telemetry keys as None
    img = models.Image(
        id="telemetry_db_photo",
        parent_dir="/fake",
        file_name="db.jpg",
        file_path="/fake/db.jpg",
        file_size=1024,
        file_mtime=1.0,
        mime_type="image/jpeg",
    )
    ai = models.AIAnalysis(
        image_id="telemetry_db_photo",
        critique="저장된 비평",
        overall_score=84.0,
    )
    db_session.add(img)
    db_session.add(ai)
    db_session.commit()

    resp_db = client.get("/api/chat/critique/status/telemetry_db_photo")
    assert resp_db.status_code == 200
    db_json = resp_db.json()
    assert db_json["status"] == "completed"
    assert db_json["critique"] == "저장된 비평"
    assert db_json["sub_phase"] is None
    assert db_json["live_scores"] is None
    assert db_json["elapsed_sec"] is None


@pytest.mark.asyncio
async def test_tc_crt_31_start_run_eliminates_db_fallback_gap_while_preserving_reset_and_404(
    client, db_session, monkeypatch
):
    """
    DEFECT-12 / TC-CRT-31:
    1. reset() must preserve DB fallback for sleep recovery.
    2. Re-analysis / retry via ChatService must atomically publish status='processing'
       via start_run() before the first pipeline update() so polling never sees old DB 'completed'.
    3. 404 Photo-not-found ValueError must clear the initial processing entry back to 'idle'.
    """
    import asyncio
    import threading
    from contextlib import contextmanager
    from unittest.mock import MagicMock

    from services.chat_service import ChatService

    photo_id = "tc_crt_31_reanalyze"
    critique_status_manager.reset(photo_id)

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.critique_status.SessionLocal", mock_session_scope, raising=False)
    import database

    monkeypatch.setattr(database, "SessionLocal", mock_session_scope)
    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    db_session.add(
        models.Image(
            id=photo_id,
            parent_dir="/fake",
            file_name="reanalyze.jpg",
            file_path="/fake/reanalyze.jpg",
            file_size=2048,
            file_mtime=1.0,
            mime_type="image/jpeg",
            is_favorite=False,
        )
    )
    db_session.add(
        models.AIAnalysis(
            image_id=photo_id,
            critique="OLD_DB_CRITIQUE",
            overall_score=82.0,
        )
    )
    db_session.commit()

    # 1. Existing reset() contract must still allow DB fallback
    critique_status_manager.reset(photo_id)
    reset_snap = critique_status_manager.get(photo_id)
    assert reset_snap["status"] == "completed"
    assert reset_snap["critique"] == "OLD_DB_CRITIQUE"

    # 2. Pause inside _get_photo_and_metadata (before any pipeline update()) and poll GET /status
    metadata_entered = threading.Event()
    release_metadata = threading.Event()
    orig_get_meta = __import__("services.chat_service", fromlist=["_get_photo_and_metadata"])._get_photo_and_metadata

    def paused_get_meta(pid: str):
        metadata_entered.set()
        release_metadata.wait(timeout=3.0)
        return orig_get_meta(pid)

    monkeypatch.setattr("services.chat_service._get_photo_and_metadata", paused_get_meta)

    mock_gemma = MagicMock()
    mock_gemma.active_requests = 0
    mock_gemma.generate_deep_critique.return_value = "NEW_DRAFT"
    mock_gemma.format_and_structure_critique.return_value = (
        "> **한 줄 총평**: 새 분석.\n\n"
        "## 1. [시각적 미학 및 EXIF 광학 진단]\n- 개선됨.\n\n"
        "## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n- 양호.\n\n"
        "## 3. [현장 재촬영 및 보정 실전 기술 조언]\n- 유지."
    )
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)

    req = schemas.CritiqueRequest(photo_id=photo_id, engine="gemma")
    task = asyncio.create_task(ChatService.generate_photo_critique(req))
    try:
        for _ in range(100):
            if metadata_entered.is_set():
                break
            await asyncio.sleep(0.01)
        assert metadata_entered.is_set()

        # Critical assertion: before first update(), GET /status must return 'processing', NOT OLD_DB_CRITIQUE!
        resp_gap = client.get(f"/api/chat/critique/status/{photo_id}")
        assert resp_gap.status_code == 200
        gap_json = resp_gap.json()
        assert gap_json["status"] == "processing"
        assert gap_json["progress"] == 0
        assert gap_json["critique"] is None
        assert gap_json["live_scores"] is None
        assert gap_json["elapsed_sec"] is not None and gap_json["elapsed_sec"] >= 0.0
    finally:
        release_metadata.set()

    result = await task
    assert result["status"] == "completed"
    assert "새 분석" in result["critique"]

    # 3. 404 Photo not found must not leave status stuck in 'processing'
    missing_id = "tc_crt_31_missing_photo"
    critique_status_manager.reset(missing_id)
    with pytest.raises(ValueError, match="not found"):
        await ChatService.generate_photo_critique(
            schemas.CritiqueRequest(photo_id=missing_id, engine="gemma")
        )
    assert critique_status_manager.get(missing_id)["status"] == "idle"
    critique_status_manager.clear(photo_id)


def test_refactor_11_status_manager_max_history_guard_and_score_sanitization(client, monkeypatch):
    """
    REFACTOR-11 (Red -> Green):
    - CritiqueStatusManager(max_history <= 0) must clamp to >= 1 and never raise StopIteration.
    - Non-finite scores in update() or DB fallback must be sanitized to None before CritiqueStatusResponse.
    """
    from types import SimpleNamespace

    zero_mgr = CritiqueStatusManager(max_history=0)
    run_id = zero_mgr.start_run("p_zero")
    zero_mgr.update("p_zero", 1, 4, "진행 중", 10, run_id=run_id)
    assert zero_mgr.get("p_zero")["status"] == "processing"

    neg_mgr = CritiqueStatusManager(max_history=-5)
    neg_mgr.update("p_neg", 4, 4, "완료", 100, status="completed")
    assert neg_mgr.get("p_neg")["status"] == "completed"

    # Non-finite scores in update() must sanitize to None
    pid = "refactor_11_nan_status"
    rid = critique_status_manager.start_run(pid)
    try:
        critique_status_manager.update(
            pid,
            4,
            4,
            "완료",
            100,
            status="completed",
            run_id=rid,
            critique="본문",
            overall_score=float("nan"),
            iaa_score=float("inf"),
            iqa_score=float("-inf"),
            ista_score=True,
        )
        snap = critique_status_manager.get(pid)
        assert snap["overall_score"] is None
        assert snap["iaa_score"] is None
        assert snap["iqa_score"] is None
        assert snap["ista_score"] is None
        resp = client.get(f"/api/chat/critique/status/{pid}")
        assert resp.status_code == 200
        body = resp.json()
        assert body["overall_score"] is None
    finally:
        critique_status_manager.clear(pid)

    # DB fallback with corrupted non-finite floats must also sanitize to None
    fake_row = SimpleNamespace(
        critique="DB 본문",
        critique_en=None,
        overall_score=float("nan"),
        iaa_score=float("inf"),
        iqa_score=float("-inf"),
        ista_score=82.5,
        critique_updated_at=None,
    )
    monkeypatch.setattr(
        "repositories.photo_repository.PhotoRepository.get_ai_analysis",
        lambda self, photo_id: fake_row,
    )
    fallback_snap = zero_mgr.get("db_nan_photo")
    assert fallback_snap["overall_score"] is None
    assert fallback_snap["iaa_score"] is None
    assert fallback_snap["iqa_score"] is None
    assert fallback_snap["ista_score"] == 82.5


def test_refactor_11_schemas_reject_non_finite_scores_and_invalid_engine(client):
    """
    REFACTOR-11 (Red -> Green):
    - AIAnalysisSchema, CritiqueResponse, CritiqueItemResponse, CritiqueStatusResponse
      must reject NaN/Inf/-Inf on overall/iaa/iqa/ista score fields.
    - CritiqueRequest.engine accepts 'unipercept', 'gemma4', 'gemma', None and rejects invalid engines with 422.
    """
    for bad_score in (float("nan"), float("inf"), float("-inf")):
        for field_name in ("overall_score", "iaa_score", "iqa_score", "ista_score"):
            with pytest.raises(ValidationError):
                schemas.AIAnalysisSchema(**{field_name: bad_score})
            with pytest.raises(ValidationError):
                schemas.CritiqueResponse(critique="ok", **{field_name: bad_score})
            with pytest.raises(ValidationError):
                schemas.CritiqueItemResponse(
                    photo_id="p1",
                    file_name="a.jpg",
                    file_path="/a.jpg",
                    critique="ok",
                    **{field_name: bad_score},
                )
            with pytest.raises(ValidationError):
                schemas.CritiqueStatusResponse(
                    photo_id="p1",
                    step=4,
                    total_steps=4,
                    message="완료",
                    progress=100,
                    status="completed",
                    **{field_name: bad_score},
                )

    for valid_engine in ("unipercept", "gemma4", "gemma", None):
        req = schemas.CritiqueRequest(photo_id="p1", engine=valid_engine)
        assert req.engine == valid_engine

    with pytest.raises(ValidationError):
        schemas.CritiqueRequest(photo_id="p1", engine="unknown_engine")

    resp = client.post("/api/chat/critique", json={"photo_id": "p1", "engine": "unknown_engine"})
    assert resp.status_code == 422


def test_tc_crt_37_schema_defaults_and_validation():
    """TC-CRT-37 (1/5): CritiqueStatusResponse total_steps=3 default and active_section/skipped_steps validation."""
    default_resp = schemas.CritiqueStatusResponse(
        photo_id="p_def",
        step=0,
        message="준비 중...",
        progress=0,
        status="idle",
    )
    assert default_resp.total_steps == 3
    assert default_resp.active_section is None
    assert default_resp.skipped_steps is None

    for sec in (0, 1, 2, 3):
        resp = schemas.CritiqueStatusResponse(
            photo_id="p_sec",
            step=3,
            total_steps=3,
            message="생성 중",
            progress=70,
            status="processing",
            active_section=sec,
            skipped_steps=[2, 1, 1],
        )
        assert resp.active_section == sec
        assert resp.skipped_steps == [1, 2]

    empty_skip = schemas.CritiqueStatusResponse(
        photo_id="p_empty_skip",
        step=1,
        message="진행",
        progress=10,
        status="processing",
        skipped_steps=[],
    )
    assert empty_skip.skipped_steps is None

    for bad_section in (-1, 4, True, False, 1.5, "0"):
        with pytest.raises(ValidationError):
            schemas.CritiqueStatusResponse(
                photo_id="p_bad_sec",
                step=3,
                total_steps=3,
                message="오류",
                progress=50,
                status="processing",
                active_section=bad_section,
            )

    for bad_skipped in ([0], [4], [-1], [True], [1, "2"], "12", 123):
        with pytest.raises(ValidationError):
            schemas.CritiqueStatusResponse(
                photo_id="p_bad_skip",
                step=3,
                total_steps=3,
                message="오류",
                progress=50,
                status="processing",
                skipped_steps=bad_skipped,
            )


def test_tc_crt_37_status_manager_total_steps_and_active_section(db_session, monkeypatch):
    """TC-CRT-37 (2/5 & 3/5): total_steps=3 unification and active_section sanitization/suppression."""
    from contextlib import contextmanager

    mgr = CritiqueStatusManager()

    # Idle defaults
    idle_snap = mgr.get("tc37_idle")
    assert idle_snap["total_steps"] == 3
    assert idle_snap["active_section"] is None
    assert idle_snap["skipped_steps"] is None

    # start_run defaults
    run_id = mgr.start_run("tc37_run")
    start_snap = mgr.get("tc37_run")
    assert start_snap["status"] == "processing"
    assert start_snap["total_steps"] == 3
    assert start_snap["active_section"] is None
    assert start_snap["skipped_steps"] is None

    # active_section accepted only on valid 0..3 when sub_phase is generating (or omitted)
    for sec in (0, 1, 2, 3):
        mgr.update(
            "tc37_run", 3, 3, "작성 중", 70, run_id=run_id,
            sub_phase="generating", active_section=sec,
        )
        assert mgr.get("tc37_run")["active_section"] == sec

    # Invalid active_section values sanitize to None
    for bad_sec in (True, False, -1, 4, 1.5, "2"):
        mgr.update(
            "tc37_run", 3, 3, "작성 중", 70, run_id=run_id,
            sub_phase="generating", active_section=bad_sec,
        )
        assert mgr.get("tc37_run")["active_section"] is None

    # Suppressed on non-generating sub_phases
    for non_gen_phase in ("loading_model", "prefill", "saving"):
        mgr.update(
            "tc37_run", 3, 3, "준비/저장", 80, run_id=run_id,
            sub_phase=non_gen_phase, active_section=2,
        )
        assert mgr.get("tc37_run")["active_section"] is None

    # Does not persist when omitted on subsequent update
    mgr.update(
        "tc37_run", 3, 3, "생성 중", 75, run_id=run_id,
        sub_phase="generating", active_section=1,
    )
    assert mgr.get("tc37_run")["active_section"] == 1
    mgr.update("tc37_run", 3, 3, "생성 중", 78, run_id=run_id, sub_phase="generating")
    assert mgr.get("tc37_run")["active_section"] is None

    # Suppressed on terminal statuses (completed, error, cancelled)
    for term_status in ("completed", "error", "cancelled"):
        mgr.update(
            "tc37_run", 3, 3, "종료", 100, status=term_status, run_id=run_id,
            sub_phase="generating", active_section=3,
        )
        assert mgr.get("tc37_run")["active_section"] is None

    # request_cancel unifies total_steps=3
    run_cancel = mgr.start_run("tc37_cancel")
    mgr.update("tc37_cancel", 2, 3, "진행", 40, run_id=run_cancel, sub_phase="generating", active_section=1)
    mgr.request_cancel("tc37_cancel")
    cancel_snap = mgr.get("tc37_cancel")
    assert cancel_snap["status"] == "cancelled"
    assert cancel_snap["total_steps"] == 3
    assert cancel_snap["active_section"] is None
    assert cancel_snap["skipped_steps"] is None

    # DB fallback unifies step=3, total_steps=3
    @contextmanager
    def mock_session_scope():
        yield db_session

    import database
    monkeypatch.setattr("services.critique_status.SessionLocal", mock_session_scope, raising=False)
    monkeypatch.setattr(database, "SessionLocal", mock_session_scope)

    db_session.add(
        models.Image(
            id="tc37_db_photo",
            parent_dir="/fake",
            file_name="tc37.jpg",
            file_path="/fake/tc37.jpg",
            file_size=1024,
            file_mtime=1.0,
            mime_type="image/jpeg",
        )
    )
    db_session.add(models.AIAnalysis(image_id="tc37_db_photo", critique="저장 비평", overall_score=88.0))
    db_session.commit()

    db_snap = mgr.get("tc37_db_photo")
    assert db_snap["status"] == "completed"
    assert db_snap["step"] == 3
    assert db_snap["total_steps"] == 3
    assert db_snap["active_section"] is None
    assert db_snap["skipped_steps"] is None


def test_tc_crt_37_status_manager_skipped_steps_lifecycle():
    """TC-CRT-37 (4/5): skipped_steps sanitization, persistence, defensive copy, and reset lifecycle."""
    mgr = CritiqueStatusManager()
    run_id = mgr.start_run("tc37_skip")

    # Sanitization filters invalid entries, bools, out-of-range, duplicates, and sorts ascending
    mgr.update(
        "tc37_skip", 3, 3, "Gemma 단독 시작", 50, run_id=run_id,
        skipped_steps=[2, 1, 2, 0, 4, True, "bad", None],
    )
    snap = mgr.get("tc37_skip")
    assert snap["skipped_steps"] == [1, 2]

    # Defensive copy: mutating snapshot must not mutate internal state
    snap["skipped_steps"].append(3)
    assert mgr.get("tc37_skip")["skipped_steps"] == [1, 2]

    # Persists across active updates and completed when omitted
    mgr.update("tc37_skip", 3, 3, "생성 중", 70, run_id=run_id, sub_phase="generating", active_section=2)
    assert mgr.get("tc37_skip")["skipped_steps"] == [1, 2]
    mgr.update("tc37_skip", 3, 3, "완료", 100, status="completed", run_id=run_id)
    assert mgr.get("tc37_skip")["skipped_steps"] == [1, 2]

    # Explicit None or all-invalid clears skipped_steps
    mgr.update("tc37_skip", 3, 3, "초기화", 55, run_id=run_id, skipped_steps=None)
    assert mgr.get("tc37_skip")["skipped_steps"] is None

    for invalid_only in ([0, 4, True], [], "12"):
        mgr.update("tc37_skip", 3, 3, "설정", 55, run_id=run_id, skipped_steps=[1, 2])
        mgr.update("tc37_skip", 3, 3, "무효화", 56, run_id=run_id, skipped_steps=invalid_only)
        assert mgr.get("tc37_skip")["skipped_steps"] is None

    # Reset on error, cancelled, request_cancel, reset, and start_run
    for terminal_status in ("error", "cancelled"):
        mgr.update("tc37_skip", 3, 3, "설정", 55, run_id=run_id, skipped_steps=[1, 2])
        mgr.update("tc37_skip", 0, 3, "종료", 0, status=terminal_status, run_id=run_id)
        assert mgr.get("tc37_skip")["skipped_steps"] is None

    mgr.update("tc37_skip", 3, 3, "설정", 55, run_id=run_id, skipped_steps=[1, 2])
    mgr.request_cancel("tc37_skip")
    assert mgr.get("tc37_skip")["skipped_steps"] is None

    run_2 = mgr.start_run("tc37_skip")
    assert mgr.get("tc37_skip")["skipped_steps"] is None
    mgr.update("tc37_skip", 3, 3, "설정", 55, run_id=run_2, skipped_steps=[1, 2])
    mgr.reset("tc37_skip")
    assert mgr.get("tc37_skip")["skipped_steps"] is None


def test_tc_crt_37_http_status_serialization_and_fallbacks(client, db_session):
    """TC-CRT-37 (5/5): GET /api/chat/critique/status/{photo_id} HTTP serialization."""
    # 1. Idle
    resp_idle = client.get("/api/chat/critique/status/tc37_http_idle")
    assert resp_idle.status_code == 200
    idle_json = resp_idle.json()
    assert idle_json["total_steps"] == 3
    assert idle_json["active_section"] is None
    assert idle_json["skipped_steps"] is None

    # 2. Active with active_section=2 and skipped_steps=[1, 2]
    pid = "tc37_http_active"
    run_id = critique_status_manager.start_run(pid)
    try:
        critique_status_manager.update(
            pid,
            3,
            3,
            "[2/3] 구도 및 화질 결함·왜곡 분석 작성 중",
            72,
            status="processing",
            run_id=run_id,
            sub_phase="generating",
            model_name="Gemma 4 12B",
            active_section=2,
            skipped_steps=[1, 2],
        )
        resp_active = client.get(f"/api/chat/critique/status/{pid}")
        assert resp_active.status_code == 200
        active_json = resp_active.json()
        assert active_json["step"] == 3
        assert active_json["total_steps"] == 3
        assert active_json["active_section"] == 2
        assert active_json["skipped_steps"] == [1, 2]
    finally:
        critique_status_manager.clear(pid)

    # 3. DB fallback
    db_session.add(
        models.Image(
            id="tc37_http_db",
            parent_dir="/fake",
            file_name="http_db.jpg",
            file_path="/fake/http_db.jpg",
            file_size=1024,
            file_mtime=1.0,
            mime_type="image/jpeg",
        )
    )
    db_session.add(models.AIAnalysis(image_id="tc37_http_db", critique="DB 비평", overall_score=90.0))
    db_session.commit()

    resp_db = client.get("/api/chat/critique/status/tc37_http_db")
    assert resp_db.status_code == 200
    db_json = resp_db.json()
    assert db_json["step"] == 3
    assert db_json["total_steps"] == 3
    assert db_json["active_section"] is None
    assert db_json["skipped_steps"] is None
