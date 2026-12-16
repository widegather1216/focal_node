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


def test_tc_crt_42_schema_polishing_step_durations_model_cache_hit_and_total_steps_guard():
    """TC-CRT-42 (1/4) & REFACTOR-17: schema validation for polishing, step_durations, model_cache_hit, total_steps."""
    default_resp = schemas.CritiqueStatusResponse(
        photo_id="p_tc42_def",
        step=0,
        message="준비 중...",
        progress=0,
        status="idle",
    )
    assert default_resp.step_durations is None
    assert default_resp.model_cache_hit is None

    polishing_resp = schemas.CritiqueStatusResponse(
        photo_id="p_tc42_polish",
        step=3,
        total_steps=3,
        message="리포트 문서 양식 다듬는 중...",
        progress=88,
        status="processing",
        sub_phase="polishing",
        step_durations={"1": 11.24, "2": 6.8, "3": 12},
        model_cache_hit=True,
    )
    assert polishing_resp.sub_phase == "polishing"
    assert polishing_resp.step_durations == {"1": 11.2, "2": 6.8, "3": 12.0}
    assert polishing_resp.model_cache_hit is True

    false_cache = schemas.CritiqueStatusResponse(
        photo_id="p_tc42_cold",
        step=3,
        message="모델 적재 중",
        progress=50,
        status="processing",
        step_durations={},
        model_cache_hit=False,
    )
    assert false_cache.step_durations is None
    assert false_cache.model_cache_hit is False

    for bad_durations in (
        {"0": 1.0},
        {"4": 1.0},
        {1: 1.0},
        {"1": -0.1},
        {"1": float("nan")},
        {"1": float("inf")},
        {"1": float("-inf")},
        {"1": True},
        [1.0],
        "1:1.0",
    ):
        with pytest.raises(ValidationError):
            schemas.CritiqueStatusResponse(
                photo_id="p_bad_dur",
                step=3,
                message="오류",
                progress=50,
                status="processing",
                step_durations=bad_durations,
            )

    for bad_cache_hit in (1, 0, "true"):
        with pytest.raises(ValidationError):
            schemas.CritiqueStatusResponse(
                photo_id="p_bad_cache",
                step=3,
                message="오류",
                progress=50,
                status="processing",
                model_cache_hit=bad_cache_hit,
            )

    for bad_total_steps in (0, -1):
        with pytest.raises(ValidationError):
            schemas.CritiqueStatusResponse(
                photo_id="p_bad_total",
                step=1,
                total_steps=bad_total_steps,
                message="오류",
                progress=10,
                status="processing",
            )


def test_tc_crt_42_resolve_active_section_hardening():
    """TC-CRT-42 (2/4) & REFACTOR-15: _resolve_active_section scopes strictly to active Step 3 generating."""
    mgr = CritiqueStatusManager()
    run_id = mgr.start_run("tc42_sec")

    # Step 1 and Step 2 suppress active_section even if sub_phase="generating"
    for non_step3 in (1, 2):
        mgr.update(
            "tc42_sec",
            non_step3,
            3,
            "생성 중",
            40,
            run_id=run_id,
            sub_phase="generating",
            active_section=1,
        )
        assert mgr.get("tc42_sec")["active_section"] is None

    # status="idle" suppresses active_section even at step=3
    mgr.update(
        "tc42_sec",
        3,
        3,
        "대기",
        0,
        status="idle",
        run_id=run_id,
        sub_phase="generating",
        active_section=1,
    )
    assert mgr.get("tc42_sec")["active_section"] is None

    # sub_phase="polishing" and invalid/unknown raw sub_phases suppress active_section
    for non_gen_raw_phase in ("polishing", "unknown_phase", 123):
        mgr.update(
            "tc42_sec",
            3,
            3,
            "정돈 중",
            88,
            status="processing",
            run_id=run_id,
            sub_phase=non_gen_raw_phase,
            active_section=2,
        )
        assert mgr.get("tc42_sec")["active_section"] is None

    # Valid Step 3 processing with generating or omitted sub_phase accepts 0..3
    mgr.update(
        "tc42_sec",
        3,
        3,
        "생성 중",
        70,
        status="processing",
        run_id=run_id,
        sub_phase="generating",
        active_section=2,
    )
    assert mgr.get("tc42_sec")["active_section"] == 2

    mgr.update(
        "tc42_sec",
        3,
        3,
        "생성 중",
        75,
        status="processing",
        run_id=run_id,
        active_section=3,
    )
    assert mgr.get("tc42_sec")["active_section"] == 3


def test_tc_crt_42_step_durations_monotonic_tracking_defensive_copy_and_lifecycle(
    db_session, monkeypatch
):
    """TC-CRT-42 (3/4): monotonic step_durations tracking, defensive copy, fallback pruning, eviction."""
    clock = [100.0]
    monkeypatch.setattr("services.critique_status.time.monotonic", lambda: clock[0])

    mgr = CritiqueStatusManager(max_history=2)
    run_1 = mgr.start_run("tc42_dur")
    assert mgr.get("tc42_dur")["step_durations"] is None

    # Step 1 active -> step_durations still None
    mgr.update("tc42_dur", 1, 3, "적재 중", 10, run_id=run_1, sub_phase="loading_model")
    assert mgr.get("tc42_dur")["step_durations"] is None

    # Transition 1 -> 2 records Step 1 duration (11.2s)
    clock[0] = 111.24
    mgr.update("tc42_dur", 2, 3, "지각 앵커", 35, run_id=run_1, sub_phase="generating")
    assert mgr.get("tc42_dur")["step_durations"] == {"1": 11.2}

    # Transition 2 -> 3 records Step 2 duration (6.8s), preserved through polishing & saving
    clock[0] = 118.04
    mgr.update("tc42_dur", 3, 3, "심층 비평", 55, run_id=run_1, sub_phase="loading_model")
    assert mgr.get("tc42_dur")["step_durations"] == {"1": 11.2, "2": 6.8}

    clock[0] = 125.0
    mgr.update("tc42_dur", 3, 3, "문서 양식 다듬는 중...", 88, run_id=run_1, sub_phase="polishing")
    assert mgr.get("tc42_dur")["step_durations"] == {"1": 11.2, "2": 6.8}

    clock[0] = 129.0
    mgr.update("tc42_dur", 3, 3, "저장 중", 98, run_id=run_1, sub_phase="saving")
    assert mgr.get("tc42_dur")["step_durations"] == {"1": 11.2, "2": 6.8}

    # Completed closes Step 3 duration (12.5s)
    clock[0] = 130.54
    mgr.update("tc42_dur", 3, 3, "완료", 100, status="completed", run_id=run_1)
    done_snap = mgr.get("tc42_dur")
    assert done_snap["step_durations"] == {"1": 11.2, "2": 6.8, "3": 12.5}

    # Defensive copy check
    done_snap["step_durations"]["1"] = 999.0
    assert mgr.get("tc42_dur")["step_durations"] == {"1": 11.2, "2": 6.8, "3": 12.5}

    # Gemma standalone: skipped_steps=[1, 2] directly on Step 3 -> None during Step 3, {"3": ...} on completed
    clock[0] = 200.0
    run_gemma = mgr.start_run("tc42_gemma")
    mgr.update(
        "tc42_gemma", 3, 3, "Gemma 단독", 55, run_id=run_gemma,
        sub_phase="loading_model", skipped_steps=[1, 2],
    )
    assert mgr.get("tc42_gemma")["step_durations"] is None
    clock[0] = 214.3
    mgr.update("tc42_gemma", 3, 3, "완료", 100, status="completed", run_id=run_gemma)
    assert mgr.get("tc42_gemma")["step_durations"] == {"3": 14.3}

    # Mid-run UniPercept -> Gemma fallback prunes prior Step 1/2 durations
    clock[0] = 300.0
    run_fb = mgr.start_run("tc42_fb")
    mgr.update("tc42_fb", 1, 3, "채점", 15, run_id=run_fb, sub_phase="scoring")
    clock[0] = 305.0
    mgr.update("tc42_fb", 2, 3, "앵커", 35, run_id=run_fb, sub_phase="generating")
    assert mgr.get("tc42_fb")["step_durations"] == {"1": 5.0}
    clock[0] = 308.0
    mgr.update(
        "tc42_fb", 3, 3, "Gemma 폴백", 55, run_id=run_fb,
        sub_phase="loading_model", skipped_steps=[1, 2],
    )
    assert mgr.get("tc42_fb")["step_durations"] is None
    clock[0] = 317.4
    mgr.update("tc42_fb", 3, 3, "완료", 100, status="completed", run_id=run_fb)
    assert mgr.get("tc42_fb")["step_durations"] == {"3": 9.4}

    # Explicit step_durations sanitization & None clearing
    run_exp = mgr.start_run("tc42_exp")
    mgr.update(
        "tc42_exp", 3, 3, "명시", 70, run_id=run_exp,
        step_durations={"1": 4.56, "2": -1, "4": 9.0, "3": float("nan")},
    )
    assert mgr.get("tc42_exp")["step_durations"] == {"1": 4.6}
    mgr.update("tc42_exp", 3, 3, "초기화", 75, run_id=run_exp, step_durations=None)
    assert mgr.get("tc42_exp")["step_durations"] is None

    # Resets on error, cancelled, request_cancel, start_run, reset, idle, DB fallback
    for term_status in ("error", "cancelled"):
        run_term = mgr.start_run("tc42_term")
        mgr.update("tc42_term", 1, 3, "채점", 15, run_id=run_term)
        clock[0] += 2.0
        mgr.update("tc42_term", 2, 3, "앵커", 35, run_id=run_term)
        assert mgr.get("tc42_term")["step_durations"] == {"1": 2.0}
        mgr.update("tc42_term", 0, 3, "종료", 0, status=term_status, run_id=run_term)
        assert mgr.get("tc42_term")["step_durations"] is None

    run_cancel = mgr.start_run("tc42_cancel")
    mgr.update("tc42_cancel", 1, 3, "채점", 15, run_id=run_cancel)
    clock[0] += 3.0
    mgr.update("tc42_cancel", 2, 3, "앵커", 35, run_id=run_cancel)
    mgr.request_cancel("tc42_cancel")
    assert mgr.get("tc42_cancel")["step_durations"] is None

    run_reset = mgr.start_run("tc42_reset")
    mgr.update("tc42_reset", 1, 3, "채점", 15, run_id=run_reset)
    clock[0] += 1.5
    mgr.update("tc42_reset", 2, 3, "앵커", 35, run_id=run_reset)
    mgr.start_run("tc42_reset")
    assert mgr.get("tc42_reset")["step_durations"] is None
    mgr.reset("tc42_reset")
    assert mgr.get("tc42_reset")["step_durations"] is None
    assert mgr.get("tc42_never_started")["step_durations"] is None

    # Eviction bounds _run_step_tracking alongside _run_cancel_events (max_history * 4 = 8)
    for idx in range(15):
        rid = mgr.start_run(f"tc42_evict_{idx}")
        mgr.update(f"tc42_evict_{idx}", 3, 3, "완료", 100, status="completed", run_id=rid)
    assert len(mgr._run_step_tracking) <= 8


def test_tc_crt_42_model_cache_hit_lifecycle_and_http_serialization(
    client, db_session, monkeypatch
):
    """TC-CRT-42 (4/4): model_cache_hit lifecycle, sanitization, and HTTP serialization."""
    mgr = CritiqueStatusManager()
    run_id = mgr.start_run("tc42_cache")
    assert mgr.get("tc42_cache")["model_cache_hit"] is None

    mgr.update("tc42_cache", 3, 3, "적재", 50, run_id=run_id, model_cache_hit=True)
    assert mgr.get("tc42_cache")["model_cache_hit"] is True

    # Persists across active updates and completed when omitted
    mgr.update("tc42_cache", 3, 3, "정돈", 88, run_id=run_id, sub_phase="polishing")
    assert mgr.get("tc42_cache")["model_cache_hit"] is True
    mgr.update("tc42_cache", 3, 3, "완료", 100, status="completed", run_id=run_id)
    assert mgr.get("tc42_cache")["model_cache_hit"] is True

    # Invalid non-bool and explicit None sanitize/clear to None
    for bad_bool in (1, "true", None):
        mgr.update("tc42_cache", 3, 3, "적재", 50, run_id=run_id, model_cache_hit=False)
        assert mgr.get("tc42_cache")["model_cache_hit"] is False
        mgr.update("tc42_cache", 3, 3, "갱신", 55, run_id=run_id, model_cache_hit=bad_bool)
        assert mgr.get("tc42_cache")["model_cache_hit"] is None

    # Resets on error, cancelled, request_cancel, start_run, reset
    for term_status in ("error", "cancelled"):
        mgr.update("tc42_cache", 3, 3, "적재", 50, run_id=run_id, model_cache_hit=True)
        mgr.update("tc42_cache", 0, 3, "종료", 0, status=term_status, run_id=run_id)
        assert mgr.get("tc42_cache")["model_cache_hit"] is None

    mgr.update("tc42_cache", 3, 3, "적재", 50, run_id=run_id, model_cache_hit=True)
    mgr.request_cancel("tc42_cache")
    assert mgr.get("tc42_cache")["model_cache_hit"] is None

    run_2 = mgr.start_run("tc42_cache")
    assert mgr.get("tc42_cache")["model_cache_hit"] is None
    mgr.update("tc42_cache", 3, 3, "적재", 50, run_id=run_2, model_cache_hit=False)
    mgr.reset("tc42_cache")
    assert mgr.get("tc42_cache")["model_cache_hit"] is None

    # HTTP serialization: idle
    resp_idle = client.get("/api/chat/critique/status/tc42_http_idle")
    assert resp_idle.status_code == 200
    idle_json = resp_idle.json()
    assert idle_json["step_durations"] is None
    assert idle_json["model_cache_hit"] is None

    # HTTP serialization: active polishing with step_durations & model_cache_hit
    clock = [500.0]
    monkeypatch.setattr("services.critique_status.time.monotonic", lambda: clock[0])
    pid = "tc42_http_active"
    http_run = critique_status_manager.start_run(pid)
    critique_status_manager.update(pid, 1, 3, "채점", 15, run_id=http_run, sub_phase="scoring")
    clock[0] = 511.2
    critique_status_manager.update(pid, 2, 3, "앵커", 40, run_id=http_run, sub_phase="generating")
    clock[0] = 518.0
    critique_status_manager.update(
        pid,
        3,
        3,
        "리포트 문서 양식 다듬는 중...",
        88,
        status="processing",
        run_id=http_run,
        sub_phase="polishing",
        model_name="Gemma 4 12B",
        active_section=2,
        model_cache_hit=True,
    )
    resp_active = client.get(f"/api/chat/critique/status/{pid}")
    assert resp_active.status_code == 200
    active_json = resp_active.json()
    assert active_json["sub_phase"] == "polishing"
    assert active_json["active_section"] is None
    assert active_json["step_durations"] == {"1": 11.2, "2": 6.8}
    assert active_json["model_cache_hit"] is True

    # HTTP serialization: DB fallback
    db_session.add(
        models.Image(
            id="tc42_http_db",
            parent_dir="/fake",
            file_name="tc42_db.jpg",
            file_path="/fake/tc42_db.jpg",
            file_size=1024,
            file_mtime=1.0,
            mime_type="image/jpeg",
        )
    )
    db_session.add(models.AIAnalysis(image_id="tc42_http_db", critique="DB 비평", overall_score=91.0))
    db_session.commit()

    resp_db = client.get("/api/chat/critique/status/tc42_http_db")
    assert resp_db.status_code == 200
    db_json = resp_db.json()
    assert db_json["step_durations"] is None
    assert db_json["model_cache_hit"] is None


def test_refactor_21_conftest_isolates_ema_store_and_reset_all_clears_all_registries(tmp_path):
    """REFACTOR-21: conftest isolates EMA path to tmp_path and CritiqueStatusManager.reset_all clears all registries."""
    import os
    import config
    from services.critique_telemetry import EMA_FILENAME, EMA_KEY_GEMMA_OUTPUT, telemetry_ema_store

    # 1. conftest autouse fixture isolates telemetry_ema_store away from config.CONFIG_DIR
    resolved_path = telemetry_ema_store._resolve_storage_path()
    assert resolved_path == str(tmp_path / EMA_FILENAME)
    assert os.path.abspath(resolved_path) != os.path.abspath(os.path.join(config.CONFIG_DIR, EMA_FILENAME))
    updated = telemetry_ema_store.record_token_count(EMA_KEY_GEMMA_OUTPUT, 500)
    assert updated != 1400
    assert (tmp_path / EMA_FILENAME).exists()

    # 2. reset_all() clears every internal registry including deletion generations
    mgr = CritiqueStatusManager()
    run_id = mgr.start_run("p_reset")
    mgr.bump_deletion_generation("p_reset")
    mgr.update("p_reset", 1, 3, "진행", 15, run_id=run_id, elapsed_sec=1.2)
    mgr.request_cancel("p_cancelled")

    mgr.reset_all()
    assert mgr._statuses == {}
    assert mgr._cancelled_ids == set()
    assert mgr._active_run_ids == {}
    assert mgr._run_cancel_events == {}
    assert mgr._run_started_at == {}
    assert mgr._run_step_tracking == {}
    assert mgr._deletion_generations == {}
    assert mgr._run_deletion_generations == {}
    assert mgr._explicit_elapsed_photos == set()
