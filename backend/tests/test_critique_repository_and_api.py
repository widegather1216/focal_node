from datetime import datetime, timezone, timedelta
import pytest
import models
from repositories.photo_repository import PhotoRepository


def _create_test_photo(db_session, photo_id: str, file_name: str):
    img = models.Image(
        id=photo_id,
        parent_dir="/test",
        file_name=file_name,
        file_path=f"/test/{file_name}",
        file_size=1024,
        file_mtime=1.0,
        mime_type="image/jpeg"
    )
    meta = models.ImageMetadata(
        image_id=photo_id,
        camera_model="Sony A7R V",
        lens_model="FE 35mm F1.4 GM",
        f_number=1.4,
        shutter_speed="1/500",
        iso=100,
        capture_date=datetime(2026, 10, 1, 12, 0, 0, tzinfo=timezone.utc)
    )
    db_session.add(img)
    db_session.add(meta)
    return img, meta


def test_list_critiques_default_sorting_recent(db_session):
    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "p1", "photo1.jpg")
    _create_test_photo(db_session, "p2", "photo2.jpg")
    _create_test_photo(db_session, "p3", "photo3.jpg")

    # p1: 2 hours ago, p2: now (most recent), p3: 1 hour ago
    ai1 = models.AIAnalysis(
        image_id="p1",
        critique="Critique 1",
        critique_updated_at=now - timedelta(hours=2),
        overall_score=70.0
    )
    ai2 = models.AIAnalysis(
        image_id="p2",
        critique="Critique 2",
        critique_updated_at=now,
        overall_score=90.0
    )
    ai3 = models.AIAnalysis(
        image_id="p3",
        critique="Critique 3",
        critique_updated_at=now - timedelta(hours=1),
        overall_score=80.0
    )
    db_session.add_all([ai1, ai2, ai3])
    db_session.commit()

    repo = PhotoRepository(db_session)
    results = repo.list_critiques(sort_by="recent")

    result_ids = [img.id for ai, img, meta in results]
    assert result_ids == ["p2", "p3", "p1"]


def test_list_critiques_sort_by_overall_score(db_session):
    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "score_a", "a.jpg")
    _create_test_photo(db_session, "score_b", "b.jpg")
    _create_test_photo(db_session, "score_c", "c.jpg")

    ai_a = models.AIAnalysis(
        image_id="score_a",
        critique="Critique A",
        critique_updated_at=now,
        overall_score=82.0
    )
    ai_b = models.AIAnalysis(
        image_id="score_b",
        critique="Critique B",
        critique_updated_at=now,
        overall_score=96.5
    )
    ai_c = models.AIAnalysis(
        image_id="score_c",
        critique="Critique C",
        critique_updated_at=now,
        overall_score=75.0
    )
    db_session.add_all([ai_a, ai_b, ai_c])
    db_session.commit()

    repo = PhotoRepository(db_session)
    results = repo.list_critiques(sort_by="overall_score")

    result_ids = [img.id for ai, img, meta in results]
    assert result_ids == ["score_b", "score_a", "score_c"]


def test_list_critiques_sort_by_iaa_score(db_session):
    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "iaa_a", "iaa_a.jpg")
    _create_test_photo(db_session, "iaa_b", "iaa_b.jpg")
    _create_test_photo(db_session, "iaa_c", "iaa_c.jpg")

    ai_a = models.AIAnalysis(
        image_id="iaa_a",
        critique="Critique A",
        critique_updated_at=now,
        iaa_score=91.0
    )
    ai_b = models.AIAnalysis(
        image_id="iaa_b",
        critique="Critique B",
        critique_updated_at=now,
        iaa_score=78.5
    )
    ai_c = models.AIAnalysis(
        image_id="iaa_c",
        critique="Critique C",
        critique_updated_at=now,
        iaa_score=95.0
    )
    db_session.add_all([ai_a, ai_b, ai_c])
    db_session.commit()

    repo = PhotoRepository(db_session)
    results = repo.list_critiques(sort_by="iaa_score")

    result_ids = [img.id for ai, img, meta in results]
    assert result_ids == ["iaa_c", "iaa_a", "iaa_b"]


def test_list_critiques_null_scores_nullslast(db_session):
    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "has_score", "has_score.jpg")
    _create_test_photo(db_session, "no_score", "no_score.jpg")

    ai_has = models.AIAnalysis(
        image_id="has_score",
        critique="Valid critique",
        critique_updated_at=now,
        overall_score=60.0
    )
    ai_no = models.AIAnalysis(
        image_id="no_score",
        critique="Valid critique but no score",
        critique_updated_at=now,
        overall_score=None
    )
    db_session.add_all([ai_has, ai_no])
    db_session.commit()

    repo = PhotoRepository(db_session)
    results = repo.list_critiques(sort_by="overall_score")

    result_ids = [img.id for ai, img, meta in results]
    assert result_ids == ["has_score", "no_score"]


def test_list_critiques_filters_empty_or_none(db_session):
    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "valid_p", "valid.jpg")
    _create_test_photo(db_session, "none_p", "none.jpg")
    _create_test_photo(db_session, "empty_p", "empty.jpg")

    ai_valid = models.AIAnalysis(
        image_id="valid_p",
        critique="Good photo",
        critique_updated_at=now
    )
    ai_none = models.AIAnalysis(
        image_id="none_p",
        critique=None,
        critique_updated_at=now
    )
    ai_empty = models.AIAnalysis(
        image_id="empty_p",
        critique="",
        critique_updated_at=now
    )
    db_session.add_all([ai_valid, ai_none, ai_empty])
    db_session.commit()

    repo = PhotoRepository(db_session)
    results = repo.list_critiques()

    assert len(results) == 1
    assert results[0][1].id == "valid_p"


def test_delete_critique_clears_all_normalized_fields(db_session):
    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "del_p", "del.jpg")
    ai = models.AIAnalysis(
        image_id="del_p",
        critique="Original critique",
        critique_en="English critique",
        overall_score=85.0,
        iaa_score=88.0,
        iqa_score=82.0,
        ista_score=84.0,
        critique_updated_at=now
    )
    db_session.add(ai)
    db_session.commit()

    repo = PhotoRepository(db_session)
    deleted = repo.delete_critique("del_p")
    assert deleted is True

    updated_ai = db_session.query(models.AIAnalysis).filter(models.AIAnalysis.image_id == "del_p").first()
    assert updated_ai.critique is None
    assert updated_ai.critique_en is None
    assert updated_ai.overall_score is None
    assert updated_ai.iaa_score is None
    assert updated_ai.iqa_score is None
    assert updated_ai.ista_score is None
    assert updated_ai.critique_updated_at is None

    # Deleting non-existent photo returns False
    assert repo.delete_critique("non_existent_id") is False


def test_api_get_all_critiques_and_response_fields(client, db_session):
    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "api_p1", "api_p1.jpg")
    ai = models.AIAnalysis(
        image_id="api_p1",
        critique="한국어 비평",
        critique_en="English critique",
        overall_score=88.5,
        iaa_score=92.0,
        iqa_score=85.0,
        ista_score=87.5,
        critique_updated_at=now
    )
    db_session.add(ai)
    db_session.commit()

    response = client.get("/api/chat/critiques")
    assert response.status_code == 200
    data = response.json()
    assert len(data) == 1
    item = data[0]

    assert item["photo_id"] == "api_p1"
    assert item["file_name"] == "api_p1.jpg"
    assert item["file_path"] == "/test/api_p1.jpg"
    assert item["critique"] == "한국어 비평"
    assert item["critique_en"] == "English critique"
    assert item["overall_score"] == 88.5
    assert item["iaa_score"] == 92.0
    assert item["iqa_score"] == 85.0
    assert item["ista_score"] == 87.5
    assert item["camera_model"] == "Sony A7R V"
    assert item["lens_model"] == "FE 35mm F1.4 GM"
    assert item["f_number"] == 1.4
    assert item["iso"] == 100


def test_api_get_all_critiques_sorting_parameters(client, db_session):
    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "sort_p1", "sort1.jpg")
    _create_test_photo(db_session, "sort_p2", "sort2.jpg")

    ai1 = models.AIAnalysis(
        image_id="sort_p1",
        critique="Critique 1",
        critique_updated_at=now - timedelta(hours=1),
        overall_score=75.0,
        iaa_score=95.0
    )
    ai2 = models.AIAnalysis(
        image_id="sort_p2",
        critique="Critique 2",
        critique_updated_at=now,
        overall_score=92.0,
        iaa_score=80.0
    )
    db_session.add_all([ai1, ai2])
    db_session.commit()

    # 1. Default (recent)
    resp_recent = client.get("/api/chat/critiques")
    assert resp_recent.status_code == 200
    assert [x["photo_id"] for x in resp_recent.json()] == ["sort_p2", "sort_p1"]

    # 2. overall_score
    resp_overall = client.get("/api/chat/critiques?sort_by=overall_score")
    assert resp_overall.status_code == 200
    assert [x["photo_id"] for x in resp_overall.json()] == ["sort_p2", "sort_p1"]

    # 3. iaa_score
    resp_iaa = client.get("/api/chat/critiques?sort_by=iaa_score")
    assert resp_iaa.status_code == 200
    assert [x["photo_id"] for x in resp_iaa.json()] == ["sort_p1", "sort_p2"]

    # 4. Invalid sort parameter -> 422 Unprocessable Entity
    resp_invalid = client.get("/api/chat/critiques?sort_by=unknown_field")
    assert resp_invalid.status_code == 422


def test_api_delete_critique_endpoint(client, db_session):
    from services.critique_status import critique_status_manager

    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "api_del", "api_del.jpg")
    ai = models.AIAnalysis(
        image_id="api_del",
        critique="To be deleted",
        critique_en="English",
        overall_score=80.0,
        critique_updated_at=now
    )
    db_session.add(ai)
    db_session.commit()

    # Populate in-memory status to simulate completed critique in CritiqueStatusManager
    critique_status_manager.update(
        "api_del",
        4,
        4,
        "비평 완료",
        100,
        status="completed",
        critique="To be deleted",
        critique_en="English",
        overall_score=80.0,
    )
    assert critique_status_manager.get("api_del")["status"] == "completed"

    del_resp = client.delete("/api/chat/critique/api_del")
    assert del_resp.status_code == 200
    assert del_resp.json() == {"status": "ok", "photo_id": "api_del"}

    # Verify in-memory status was also cleared so zombie completed status does not resurrect
    after_status = critique_status_manager.get("api_del")
    assert after_status["status"] == "idle"
    assert after_status["critique"] is None

    list_resp = client.get("/api/chat/critiques")
    assert list_resp.status_code == 200
    assert len(list_resp.json()) == 0


def test_api_post_critique_success_and_not_found(client, db_session, monkeypatch):
    """
    Verifies POST /api/chat/critique:
    - 200 OK on valid photo with complete CritiqueResponse schema.
    - 404 Not Found when requested photo_id does not exist.
    """
    from unittest.mock import MagicMock
    from services.chat_service import ChatService

    _create_test_photo(db_session, "api_gen_p1", "gen1.jpg")
    db_session.commit()

    mock_gemma = MagicMock()
    mock_gemma.generate_deep_critique.return_value = "Gemma deep critique body"
    mock_gemma.format_and_structure_critique.return_value = (
        "> **한 줄 총평**: 훌륭한 구도와 빛의 조화.\n\n"
        "## 1. [시각적 미학 및 EXIF 광학 진단]\n- 안정적인 황금분할.\n\n"
        "## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n- 결함 없음.\n\n"
        "## 3. [현장 재촬영 및 보정 실전 기술 조언]\n- 설정 유지."
    )
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)

    # 1. 404 Not Found on non-existent photo
    resp_404 = client.post("/api/chat/critique", json={"photo_id": "non_existent_id", "engine": "gemma"})
    assert resp_404.status_code == 404
    assert "not found" in resp_404.json()["detail"].lower()

    # 2. 200 OK on valid photo
    resp_valid = client.post("/api/chat/critique", json={"photo_id": "api_gen_p1", "engine": "gemma"})
    assert resp_valid.status_code == 200
    res_data = resp_valid.json()
    assert res_data["status"] == "completed"
    assert "한 줄 총평" in res_data["critique"]
    assert "## 1. [시각적 미학 및 EXIF 광학 진단]" in res_data["critique"]
    assert res_data["critique_updated_at"] is not None

    # Verify DB persistence
    ai_record = db_session.query(models.AIAnalysis).filter(models.AIAnalysis.image_id == "api_gen_p1").first()
    assert ai_record is not None
    assert "한 줄 총평" in ai_record.critique


def test_api_get_critique_status(client):
    """
    Verifies GET /api/chat/critique/status/{photo_id}:
    - Returns idle status for unregistered photo.
    - Returns active progress status when updated in CritiqueStatusManager.
    """
    from services.critique_status import critique_status_manager

    # 1. Idle status for unknown photo
    resp_idle = client.get("/api/chat/critique/status/unknown_status_photo")
    assert resp_idle.status_code == 200
    idle_data = resp_idle.json()
    assert idle_data["status"] == "idle"
    assert idle_data["step"] == 0
    assert idle_data["progress"] == 0

    # 2. Active in-progress status
    critique_status_manager.update(
        "active_status_p",
        2,
        4,
        "[Gemma] 지각 앵커 기반 심층 비평 작성 중...",
        65,
        status="analyzing"
    )
    resp_active = client.get("/api/chat/critique/status/active_status_p")
    assert resp_active.status_code == 200
    active_data = resp_active.json()
    assert active_data["status"] == "analyzing"
    assert active_data["step"] == 2
    assert active_data["total_steps"] == 4
    assert active_data["progress"] == 65
    assert "지각 앵커" in active_data["message"]


def test_api_post_critique_summary_endpoints(client, db_session, monkeypatch):
    """
    Verifies POST /api/chat/critique-summary:
    - 400 Bad Request when no critiques exist.
    - 200 OK with portfolio summary when valid critiques exist.
    """
    from unittest.mock import MagicMock

    # 1. 400 Bad Request when no critiques exist in DB
    resp_empty = client.post("/api/chat/critique-summary", json={"photo_ids": ["non_existent_a", "non_existent_b"]})
    assert resp_empty.status_code == 400
    assert "비평 데이터가 존재하지 않습니다" in resp_empty.json()["detail"]

    # 2. Setup photos with existing critiques
    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "sum_p1", "sum1.jpg")
    _create_test_photo(db_session, "sum_p2", "sum2.jpg")

    ai1 = models.AIAnalysis(
        image_id="sum_p1",
        critique="비평 1: 감성적인 보케와 부드러운 톤.",
        critique_updated_at=now,
        overall_score=85.0
    )
    ai2 = models.AIAnalysis(
        image_id="sum_p2",
        critique="비평 2: 기하학적 선과 높은 콘트라스트.",
        critique_updated_at=now,
        overall_score=90.0
    )
    db_session.add_all([ai1, ai2])
    db_session.commit()

    mock_summary_adapter = MagicMock()
    mock_summary_adapter.generate_critique_summary.return_value = (
        "> **포트폴리오 총평**: 일관된 조명 제어와 심도 표현이 탁월하며, 흑백 계조 표현에서 작가의 개성이 명확히 드러납니다."
    )
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_summary_adapter)

    # 3. Call with specific photo_ids
    resp_summary = client.post("/api/chat/critique-summary", json={"photo_ids": ["sum_p1", "sum_p2"]})
    assert resp_summary.status_code == 200
    sum_data = resp_summary.json()
    assert "포트폴리오 총평" in sum_data["summary"]
    assert mock_summary_adapter.generate_critique_summary.called

    # 4. Call with empty payload (all available critiques)
    mock_summary_adapter.generate_critique_summary.reset_mock()
    resp_all_summary = client.post("/api/chat/critique-summary", json={})
    assert resp_all_summary.status_code == 200
    assert "포트폴리오 총평" in resp_all_summary.json()["summary"]
    assert mock_summary_adapter.generate_critique_summary.called


def test_list_critiques_empty_photo_ids_returns_empty(client, db_session):
    """
    TC-CRT-23 (Backend):
    Explicitly passing photo_ids=[] to PhotoRepository.list_critiques or POST /api/chat/critique-summary
    must treat it as an empty filter (0 results / 400 Bad Request), whereas photo_ids=None returns all.
    """
    now = datetime.now(timezone.utc)
    _create_test_photo(db_session, "empty_filter_p1", "ef1.jpg")
    db_session.add(
        models.AIAnalysis(
            image_id="empty_filter_p1",
            critique="Stored critique that must not leak on empty filter",
            critique_updated_at=now,
            overall_score=84.0,
        )
    )
    db_session.commit()

    repo = PhotoRepository(db_session)
    assert len(repo.list_critiques(photo_ids=None)) == 1
    assert repo.list_critiques(photo_ids=[]) == []
    assert repo.list_critiques(photo_ids=["", "   "]) == []

    resp_empty_list = client.post("/api/chat/critique-summary", json={"photo_ids": []})
    assert resp_empty_list.status_code == 400
    assert "비평 데이터가 존재하지 않습니다" in resp_empty_list.json()["detail"]


def test_tc_crt_36_inference_value_error_sets_error_status_unloads_and_returns_500(
    client, db_session, monkeypatch
):
    """
    DEFECT-17 / TC-CRT-36:
    1. Non-existent photo_id (and legacy monkeypatched ValueError in _get_photo_and_metadata)
       must still return HTTP 404 and clear status back to 'idle' (DEFECT-12 contract).
    2. ValueError raised during inference (after metadata lookup) must transition status to
       'error', invoke _unload_critique_models(force=True), and return HTTP 500 (never 404
       and never leave status stuck in 'processing').
    """
    from unittest.mock import MagicMock
    from services.critique_status import critique_status_manager

    # (a-1) Real missing photo_id -> HTTP 404 & idle status
    missing_id = "tc_crt_36_missing"
    critique_status_manager.reset(missing_id)
    resp_missing = client.post("/api/chat/critique", json={"photo_id": missing_id, "engine": "gemma"})
    assert resp_missing.status_code == 404
    assert critique_status_manager.get(missing_id)["status"] == "idle"

    # (a-2) Legacy monkeypatched _get_photo_and_metadata raising plain ValueError -> HTTP 404 & idle
    monkeypatched_missing_id = "tc_crt_36_monkeypatched_missing"
    critique_status_manager.reset(monkeypatched_missing_id)
    with monkeypatch.context() as m_ctx:
        def raise_plain_value_error(_photo_id: str):
            raise ValueError("Monkeypatched photo not found")

        m_ctx.setattr("services.chat_service._get_photo_and_metadata", raise_plain_value_error)
        resp_monkey_404 = client.post(
            "/api/chat/critique", json={"photo_id": monkeypatched_missing_id, "engine": "gemma"}
        )
        assert resp_monkey_404.status_code == 404
        assert critique_status_manager.get(monkeypatched_missing_id)["status"] == "idle"

    # (b) Existing photo + ValueError during inference -> HTTP 500, status='error', force unload
    photo_id = "tc_crt_36_cmyk_err"
    _create_test_photo(db_session, photo_id, "cmyk_photo.jpg")
    db_session.commit()
    critique_status_manager.reset(photo_id)

    unload_calls = []
    monkeypatch.setattr(
        "services.chat_service._unload_critique_models",
        lambda force=False: unload_calls.append(force),
    )

    mock_gemma = MagicMock()
    mock_gemma.active_requests = 0
    mock_gemma.generate_deep_critique.side_effect = ValueError("Unsupported image mode CMYK")
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)

    try:
        resp_err = client.post("/api/chat/critique", json={"photo_id": photo_id, "engine": "gemma"})
        assert resp_err.status_code == 500
        assert "Unsupported image mode CMYK" in resp_err.json()["detail"]

        status_resp = client.get(f"/api/chat/critique/status/{photo_id}")
        assert status_resp.status_code == 200
        status_json = status_resp.json()
        assert status_json["status"] == "error"
        assert status_json["progress"] == 0
        assert "Unsupported image mode CMYK" in status_json["message"]
        assert unload_calls == [True]
    finally:
        critique_status_manager.clear(photo_id)


def test_refactor_11_normalize_updated_at_parses_utc_z_suffix():
    """
    REFACTOR-11 (Red -> Green):
    Python 3.10 datetime.fromisoformat does not accept trailing 'Z', so normalize_updated_at
    must convert trailing 'Z'/'z' to '+00:00' and parse into UTC datetime.
    """
    from services.critique_db_helpers import normalize_updated_at

    parsed_upper = normalize_updated_at("2026-12-13T10:00:00Z")
    assert isinstance(parsed_upper, datetime)
    assert parsed_upper == datetime(2026, 12, 13, 10, 0, 0, tzinfo=timezone.utc)

    parsed_lower = normalize_updated_at(" 2026-12-13T10:00:00.123456z ")
    assert isinstance(parsed_lower, datetime)
    assert parsed_lower.tzinfo == timezone.utc

    assert normalize_updated_at("not-a-timestamp") == "not-a-timestamp"


def test_refactor_13_utc_z_save_roundtrip_and_engine_none_api_route(client, db_session, monkeypatch):
    """
    REFACTOR-13 boundary coverage:
    - save_critique_with_session persists trailing 'Z' UTC strings cleanly for GET /api/chat/critiques.
    - POST /api/chat/critique with engine=None or omitted engine normalizes engine_used to 'unipercept'.
    """
    from contextlib import contextmanager
    from unittest.mock import MagicMock
    from services.critique_db_helpers import save_critique_with_session
    from services.critique_status import critique_status_manager

    @contextmanager
    def mock_session_scope():
        yield db_session

    photo_z = "ref13_utc_z_roundtrip"
    _create_test_photo(db_session, photo_z, "utc_z.jpg")
    db_session.commit()

    save_critique_with_session(
        mock_session_scope,
        photo_id=photo_z,
        critique_text="> **한 줄 총평**: UTC Z 저장 검증.",
        updated_at="2026-12-13T10:00:00Z",
        scores_dict={"overall": 86.0, "iaa": 88.0, "iqa": 84.0, "ista": 85.0},
    )
    critiques_resp = client.get("/api/chat/critiques?sort_by=recent")
    assert critiques_resp.status_code == 200
    matching = [item for item in critiques_resp.json() if item["photo_id"] == photo_z]
    assert len(matching) == 1
    assert matching[0]["critique_updated_at"].startswith("2026-12-13T10:00:00")

    # POST /api/chat/critique with explicit engine=None and omitted engine
    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)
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

    for suffix, payload in (("null", {"photo_id": "ref13_eng_null", "engine": None}), ("omit", {"photo_id": "ref13_eng_omit"})):
        pid = payload["photo_id"]
        _create_test_photo(db_session, pid, f"{suffix}.jpg")
        db_session.commit()
        critique_status_manager.reset(pid)
        try:
            resp = client.post("/api/chat/critique", json=payload)
            assert resp.status_code == 200
            assert resp.json()["engine_used"] == "unipercept"
        finally:
            critique_status_manager.clear(pid)


@pytest.mark.asyncio
async def test_defect_19_api_delete_critique_while_running_clears_status_and_blocks_hijack(
    client, db_session, monkeypatch
):
    """
    DEFECT-19 / TC-CRT-48 (API Integration - Red/Green):
    DELETE /api/chat/critique/{photo_id} over HTTP while an active task is running
    must cancel & remove the task, trigger model unload, and leave status as 'idle'.
    """
    import asyncio
    from contextlib import contextmanager
    from unittest.mock import MagicMock
    import schemas
    import services.chat_service as cs

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    photo_id = "def19_http_del_active"
    _create_test_photo(db_session, photo_id, "http_del.jpg")
    db_session.commit()

    monkeypatch.setattr(
        "services.chat_service._get_photo_and_metadata",
        lambda pid: (f"/test/{pid}.jpg", {}),
    )
    unload_calls = []
    mock_gemma = MagicMock()
    mock_gemma.active_requests = 0
    mock_gemma.unload_model.side_effect = lambda: unload_calls.append("gemma")
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)
    mock_uni = MagicMock()
    mock_uni.active_requests = 0
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: mock_uni)

    started = asyncio.Event()
    release = asyncio.Event()

    async def slow_gemma(*args, **kwargs):
        started.set()
        await release.wait()
        return "Should not persist", None, None

    monkeypatch.setattr("services.chat_service._execute_gemma_critique_pipeline", slow_gemma)

    task = asyncio.create_task(
        cs.ChatService.generate_photo_critique(schemas.CritiqueRequest(photo_id=photo_id, engine="gemma4"))
    )
    await asyncio.wait_for(started.wait(), timeout=2.0)

    resp = await asyncio.to_thread(client.delete, f"/api/chat/critique/{photo_id}")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "photo_id": photo_id}
    assert "gemma" in unload_calls
    with cs._critique_tasks_lock:
        assert photo_id not in cs._critique_tasks

    status_resp = await asyncio.to_thread(client.get, f"/api/chat/critique/status/{photo_id}")
    assert status_resp.status_code == 200
    assert status_resp.json()["status"] == "idle"

    release.set()
    res = await task
    assert res["status"] == "cancelled"


def test_defect_21_non_finite_db_scores_and_f_number_do_not_crash_endpoints(client, db_session):
    """
    DEFECT-21 / TC-CRT-50 (Red -> Green):
    Non-finite float values (inf/-inf/nan/bool) persisted in SQLite or ORM objects
    must be sanitized to None by _to_critique_item_response, AIAnalysis.to_dict,
    and Image.to_detail_dict without causing HTTP 500 on /api/chat/critiques or /api/photos/{id}.
    """
    from sqlalchemy import text
    from api.chat import _to_critique_item_response

    now = datetime.now(timezone.utc)
    img_bad, meta_bad = _create_test_photo(db_session, "def21_bad", "def21_bad.jpg")
    meta_bad.f_number = float("inf")
    ai_bad = models.AIAnalysis(
        image_id="def21_bad",
        critique="Corrupted scores critique",
        critique_updated_at=now,
        overall_score=float("inf"),
        iaa_score=float("-inf"),
        iqa_score=82.0,
        ista_score=float("inf"),
    )

    _create_test_photo(db_session, "def21_good", "def21_good.jpg")
    ai_good = models.AIAnalysis(
        image_id="def21_good",
        critique="Healthy scores critique",
        critique_updated_at=now,
        overall_score=88.0,
        iaa_score=90.0,
        iqa_score=86.0,
        ista_score=87.0,
    )
    db_session.add_all([ai_bad, ai_good])
    db_session.commit()

    # Also test string 'nan' stored in SQLite dynamic float column for a third row
    img_nan, meta_nan = _create_test_photo(db_session, "def21_nan", "def21_nan.jpg")
    db_session.commit()
    db_session.execute(
        text(
            "INSERT INTO ai_analysis (image_id, critique, critique_updated_at, is_user_edited, overall_score, iaa_score, iqa_score, ista_score) "
            "VALUES (:id, :critique, :ts, 0, 'nan', 'inf', '-inf', 79.5)"
        ),
        {"id": "def21_nan", "critique": "String NaN critique", "ts": now},
    )
    db_session.commit()

    # 1. GET /api/chat/critiques must succeed with HTTP 200 and sanitize non-finite values to None
    critiques_resp = client.get("/api/chat/critiques?sort_by=recent")
    assert critiques_resp.status_code == 200
    by_id = {item["photo_id"]: item for item in critiques_resp.json()}

    assert by_id["def21_bad"]["overall_score"] is None
    assert by_id["def21_bad"]["iaa_score"] is None
    assert by_id["def21_bad"]["iqa_score"] == 82.0
    assert by_id["def21_bad"]["ista_score"] is None
    assert by_id["def21_bad"]["f_number"] is None

    assert by_id["def21_nan"]["overall_score"] is None
    assert by_id["def21_nan"]["iaa_score"] is None
    assert by_id["def21_nan"]["iqa_score"] is None
    assert by_id["def21_nan"]["ista_score"] == 79.5

    assert by_id["def21_good"]["overall_score"] == 88.0
    assert by_id["def21_good"]["f_number"] == 1.4

    # 2. GET /api/photos/{id} must succeed with HTTP 200 and sanitize non-finite values to None
    detail_resp = client.get("/api/photos/def21_bad")
    assert detail_resp.status_code == 200
    detail_json = detail_resp.json()
    assert detail_json["metadata"]["f_number"] is None
    assert detail_json["ai_analysis"]["overall_score"] is None
    assert detail_json["ai_analysis"]["iaa_score"] is None
    assert detail_json["ai_analysis"]["iqa_score"] == 82.0
    assert detail_json["ai_analysis"]["ista_score"] is None

    # 3. Direct in-memory NaN / bool sanitization check on to_dict and _to_critique_item_response
    transient_ai = models.AIAnalysis(
        image_id="def21_bad",
        critique="Transient",
        overall_score=float("nan"),
        iaa_score=True,
        iqa_score=float("-inf"),
        ista_score=85.0,
    )
    transient_dict = transient_ai.to_dict()
    assert transient_dict["overall_score"] is None
    assert transient_dict["iaa_score"] is None
    assert transient_dict["iqa_score"] is None
    assert transient_dict["ista_score"] == 85.0

    transient_meta = models.ImageMetadata(image_id="def21_bad", f_number=float("nan"))
    item_resp = _to_critique_item_response(transient_ai, img_bad, transient_meta)
    assert item_resp.f_number is None
    assert item_resp.overall_score is None
    assert item_resp.iaa_score is None
    assert item_resp.iqa_score is None
    assert item_resp.ista_score == 85.0


def test_refactor_21_image_to_list_response_dict_and_detail_dict_sanitize_non_finite_values(client, db_session):
    """
    REFACTOR-21: Image.to_list_response_dict() and Image.to_detail_dict() must sanitize
    non-finite (NaN/Inf/-Inf) optical metadata (f_number/focal_length) and AI scores to None.
    """
    img_list, meta_list = _create_test_photo(db_session, "ref21_nonfinite", "ref21_nonfinite.jpg")
    meta_list.f_number = float("nan")
    meta_list.focal_length = float("inf")
    meta_list.focal_length_35mm = float("-inf")
    ai_list = models.AIAnalysis(
        image_id="ref21_nonfinite",
        critique="Non-finite score check",
        overall_score=float("nan"),
        iaa_score=float("inf"),
        iqa_score=float("-inf"),
        ista_score=91.5,
    )
    db_session.add(ai_list)
    db_session.commit()
    db_session.refresh(img_list)

    list_payload = img_list.to_list_response_dict()
    assert list_payload["metadata"]["f_number"] is None
    assert list_payload["metadata"]["focal_length"] is None
    assert list_payload["metadata"]["focal_length_35mm"] is None
    assert list_payload["metadata"]["iso"] == 100

    detail_payload = img_list.to_detail_dict()
    assert detail_payload["metadata"]["f_number"] is None
    assert detail_payload["metadata"]["focal_length"] is None
    assert detail_payload["metadata"]["focal_length_35mm"] is None
    assert detail_payload["ai_analysis"]["overall_score"] is None
    assert detail_payload["ai_analysis"]["iaa_score"] is None
    assert detail_payload["ai_analysis"]["iqa_score"] is None
    assert detail_payload["ai_analysis"]["ista_score"] == 91.5

    # HTTP GET /api/photos must serialize JSON cleanly without ValueError
    photos_resp = client.get("/api/photos")
    assert photos_resp.status_code == 200
    matched = [item for item in photos_resp.json() if item["id"] == "ref21_nonfinite"]
    assert len(matched) == 1
    assert matched[0]["metadata"]["f_number"] is None
    assert matched[0]["metadata"]["focal_length"] is None
    assert matched[0]["metadata"]["focal_length_35mm"] is None






