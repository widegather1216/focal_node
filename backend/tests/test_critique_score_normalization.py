import pytest
from sqlalchemy import create_engine, text, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import models
import schemas
from database import Base, run_migrations, _backfill_critique_scores
from services.ai_parser import parse_scoreboard_scores
from services.critique_status import CritiqueStatusManager


def test_parse_scoreboard_scores_standard():
    sample_text = (
        "[6-Way 앙상블 비평 스코어보드]\n"
        "- 최종 종합 평점: 85점 / 100점\n"
        "- 미학 및 구도 (IAA): 88점\n"
        "- 화질 및 선명도 (IQA): 82점\n"
        "- 구조 및 질감 (ISTA): 84점\n\n"
        "> **한 줄 총평**: 탁월한 구도와 빛의 조화가 돋보이는 수작입니다.\n\n"
        "## 1. [미학 및 구도 평가 (IAA)]\n"
        "- 황금분할에 정렬된 주 피사체\n"
    )
    scores = parse_scoreboard_scores(sample_text)
    assert scores["overall"] == 85.0
    assert scores["iaa"] == 88.0
    assert scores["iqa"] == 82.0
    assert scores["ista"] == 84.0


def test_parse_scoreboard_scores_with_decimals_and_icon():
    sample_text = (
        "[📊 6-Way 앙상블 비평 스코어보드]\n"
        "- 최종 종합 평점: 84.5점 / 100점\n"
        "- 미학 및 구도 (IAA): 88.2점\n"
        "- 화질 및 광학 기술 (IQA): 81.0점\n"
        "- 구조 및 질감 (ISTA): 84.3점\n\n"
    )
    scores = parse_scoreboard_scores(sample_text)
    assert scores["overall"] == 84.5
    assert scores["iaa"] == 88.2
    assert scores["iqa"] == 81.0
    assert scores["ista"] == 84.3


def test_parse_scoreboard_scores_fallback_standalone():
    sample_text = (
        "[품질/미학 점수: 78점 / 100점]\n\n"
        "> **한 줄 총평**: 피사체의 감성적인 톤이 인상적입니다.\n"
    )
    scores = parse_scoreboard_scores(sample_text)
    assert scores["overall"] == 78.0
    assert scores["iaa"] is None
    assert scores["iqa"] is None
    assert scores["ista"] is None


def test_parse_scoreboard_scores_empty_or_invalid():
    assert parse_scoreboard_scores(None) == {"overall": None, "iaa": None, "iqa": None, "ista": None}
    assert parse_scoreboard_scores("") == {"overall": None, "iaa": None, "iqa": None, "ista": None}
    assert parse_scoreboard_scores("일반 캡션 텍스트입니다.") == {"overall": None, "iaa": None, "iqa": None, "ista": None}


def test_parse_scoreboard_scores_no_cross_line_theft():
    sample_text = (
        "[6-Way 앙상블 비평 스코어보드]\n"
        "- 최종 종합 평점: 88점 / 100점\n"
        "- 미학 및 구도 (IAA): N/A\n"
        "- 화질 및 선명도 (IQA): 90.0점\n"
        "- 구조 및 질감 (ISTA): 84.5점\n\n"
        "> **한 줄 총평**: 구도와 선명도가 우수합니다.\n"
    )
    scores = parse_scoreboard_scores(sample_text)
    assert scores["overall"] == 88.0
    assert scores["iaa"] is None
    assert scores["iqa"] == 90.0
    assert scores["ista"] == 84.5


def test_parse_scoreboard_scores_bold_and_decimals():
    sample_text = (
        "[6-Way 앙상블 비평 스코어보드]\n"
        "- **최종 종합 평점**: **86**점 / 100점\n"
        "- **미학 및 구도 (IAA):** **88.9**점\n"
        "- **화질 및 선명도 (IQA)**: **82점**\n"
        "- **구조 및 질감 (ISTA)**: 85.4점\n\n"
        "도입 문단입니다.\n"
    )
    scores = parse_scoreboard_scores(sample_text)
    assert scores["overall"] == 86.0
    assert scores["iaa"] == 88.9
    assert scores["iqa"] == 82.0
    assert scores["ista"] == 85.4


def test_parse_scoreboard_scores_fallback_badge_decimal_and_bold():
    decimal_badge = "[품질/미학 점수: 85.5점 / 100점]\n\n평문 폴백 본문입니다."
    bold_badge = "[품질/미학 점수: **85.5**점]\n\n평문 폴백 본문입니다."
    assert parse_scoreboard_scores(decimal_badge) == {
        "overall": 85.5,
        "iaa": None,
        "iqa": None,
        "ista": None,
    }
    assert parse_scoreboard_scores(bold_badge) == {
        "overall": 85.5,
        "iaa": None,
        "iqa": None,
        "ista": None,
    }


def test_parse_scoreboard_scores_ignores_following_prose_outside_block():
    sample_text = (
        "[6-Way 앙상블 비평 스코어보드]\n"
        "- 최종 종합 평점: 80점 / 100점\n"
        "- 미학 및 구도 (IAA): N/A\n\n"
        "본문 설명에서 화질 평가: 99점 수준으로 언급되었습니다.\n"
    )
    scores = parse_scoreboard_scores(sample_text)
    assert scores["overall"] == 80.0
    assert scores["iaa"] is None
    assert scores["iqa"] is None
    assert scores["ista"] is None


def test_parse_scoreboard_scores_handles_header_blank_line_and_keyword_isolation():
    blank_line_header = (
        "[6-Way 앙상블 비평 스코어보드]\n\n"
        "- 최종 종합 평점 (미학/화질/구조 통합): 85.0점 / 100점\n"
        "- 미학 및 구도 (IAA): 89.5점\n"
    )
    scores = parse_scoreboard_scores(blank_line_header)
    assert scores == {
        "overall": 85.0,
        "iaa": 89.5,
        "iqa": None,
        "ista": None,
    }


def test_database_migration_columns_and_indices():
    fresh_engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool
    )
    run_migrations(fresh_engine)

    inspector = inspect(fresh_engine)
    columns = [col["name"] for col in inspector.get_columns("ai_analysis")]
    assert "overall_score" in columns
    assert "iaa_score" in columns
    assert "iqa_score" in columns
    assert "ista_score" in columns
    assert "critique_en" in columns

    indexes = [idx["name"] for idx in inspector.get_indexes("ai_analysis")]
    assert "idx_ai_analysis_overall_score" in indexes
    assert "idx_ai_analysis_iaa_score" in indexes


def test_database_backfill_legacy_critiques():
    fresh_engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool
    )
    run_migrations(fresh_engine)

    Session = sessionmaker(bind=fresh_engine)
    with Session() as session:
        # 1. Base images
        img1 = models.Image(
            id="photo_backfill_1",
            parent_dir="/test",
            file_name="p1.jpg",
            file_path="/test/p1.jpg",
            file_size=100,
            file_mtime=1.0,
            mime_type="image/jpeg"
        )
        img2 = models.Image(
            id="photo_backfill_2",
            parent_dir="/test",
            file_name="p2.jpg",
            file_path="/test/p2.jpg",
            file_size=100,
            file_mtime=1.0,
            mime_type="image/jpeg"
        )
        img3 = models.Image(
            id="photo_backfill_3",
            parent_dir="/test",
            file_name="p3.jpg",
            file_path="/test/p3.jpg",
            file_size=100,
            file_mtime=1.0,
            mime_type="image/jpeg"
        )
        session.add_all([img1, img2, img3])
        session.commit()

        # Row 1: Legacy critique with 6-Way scoreboard, overall_score is NULL
        ai1 = models.AIAnalysis(
            image_id="photo_backfill_1",
            critique=(
                "[6-Way 앙상블 비평 스코어보드]\n"
                "- 최종 종합 평점: 86.5점 / 100점\n"
                "- 미학 및 구도 (IAA): 90.0점\n"
                "- 화질 및 선명도 (IQA): 83.0점\n"
                "- 구조 및 질감 (ISTA): 85.5점\n\n"
                "본문 비평..."
            ),
            overall_score=None
        )
        # Row 2: Standalone format, overall_score is NULL
        ai2 = models.AIAnalysis(
            image_id="photo_backfill_2",
            critique="[품질/미학 점수: 75점 / 100점]\n비평 본문...",
            overall_score=None
        )
        # Row 3: Already has overall_score set to 92.0
        ai3 = models.AIAnalysis(
            image_id="photo_backfill_3",
            critique="[6-Way 앙상블 비평 스코어보드]\n- 최종 종합 평점: 50점 / 100점\n...",
            overall_score=92.0
        )
        session.add_all([ai1, ai2, ai3])
        session.commit()

    # Trigger backfill
    _backfill_critique_scores(fresh_engine)

    with Session() as session:
        updated_ai1 = session.query(models.AIAnalysis).filter(models.AIAnalysis.image_id == "photo_backfill_1").first()
        assert updated_ai1.overall_score == 86.5
        assert updated_ai1.iaa_score == 90.0
        assert updated_ai1.iqa_score == 83.0
        assert updated_ai1.ista_score == 85.5

        updated_ai2 = session.query(models.AIAnalysis).filter(models.AIAnalysis.image_id == "photo_backfill_2").first()
        assert updated_ai2.overall_score == 75.0
        assert updated_ai2.iaa_score is None

        updated_ai3 = session.query(models.AIAnalysis).filter(models.AIAnalysis.image_id == "photo_backfill_3").first()
        # Should not be overwritten since overall_score was already populated
        assert updated_ai3.overall_score == 92.0


def test_models_and_schemas_serialization(db_session):
    img = models.Image(
        id="photo_serial_test",
        parent_dir="/test",
        file_name="serial.jpg",
        file_path="/test/serial.jpg",
        file_size=2048,
        file_mtime=1.0,
        mime_type="image/jpeg"
    )
    ai = models.AIAnalysis(
        image_id="photo_serial_test",
        caption="아름다운 바다",
        tags='["바다", "일몰"]',
        aesthetic_tags='["골든 아워"]',
        critique="[6-Way 앙상블 비평 스코어보드]...",
        critique_en="Detailed English critique...",
        overall_score=87.5,
        iaa_score=91.0,
        iqa_score=84.0,
        ista_score=86.5
    )
    db_session.add(img)
    db_session.add(ai)
    db_session.commit()

    detail_dict = img.to_detail_dict()
    ai_dict = detail_dict["ai_analysis"]
    assert ai_dict["critique_en"] == "Detailed English critique..."
    assert ai_dict["overall_score"] == 87.5
    assert ai_dict["iaa_score"] == 91.0
    assert ai_dict["iqa_score"] == 84.0
    assert ai_dict["ista_score"] == 86.5

    # Validate with Pydantic schemas
    schema_obj = schemas.AIAnalysisSchema(**ai_dict)
    assert schema_obj.overall_score == 87.5
    assert schema_obj.critique_en == "Detailed English critique..."

    critique_resp = schemas.CritiqueResponse(
        critique="한국어 비평",
        critique_en="English critique",
        overall_score=87.5,
        iaa_score=91.0,
        iqa_score=84.0,
        ista_score=86.5
    )
    assert critique_resp.overall_score == 87.5
    assert critique_resp.critique_en == "English critique"


def test_critique_status_manager_normalized_fields():
    mgr = CritiqueStatusManager()
    photo_id = "test_status_norm_photo"

    mgr.update(
        photo_id=photo_id,
        step=4,
        total_steps=4,
        message="비평 완료",
        progress=100,
        status="completed",
        critique="한국어 비평",
        critique_en="English critique",
        overall_score=89.5,
        iaa_score=92.0,
        iqa_score=86.0,
        ista_score=88.5
    )

    status = mgr.get(photo_id)
    assert status["status"] == "completed"
    assert status["overall_score"] == 89.5
    assert status["iaa_score"] == 92.0
    assert status["iqa_score"] == 86.0
    assert status["ista_score"] == 88.5
    assert status["critique_en"] == "English critique"


def test_defect_08_non_finite_scores_sanitized_for_db_and_json_response(db_session):
    """
    DEFECT-08 / TC-CRT-20 (Red/Green):
    NaN/Inf/'nan'/'inf'/bool and 400-digit overflow scores must coerce to None
    instead of polluting SQLite or crashing Starlette JSONResponse with 500.
    """
    from fastapi.testclient import TestClient
    import models
    from main import app
    from database import get_db
    from services.ai_parser import parse_scoreboard_scores
    from services.critique_db_helpers import extract_score_floats, save_critique_with_session

    extracted = extract_score_floats(
        {"overall": float("nan"), "iaa": float("inf"), "iqa": "-inf", "ista": True},
        None,
    )
    assert extracted == (None, None, None, None)

    huge_digits = "9" * 400
    parsed = parse_scoreboard_scores(
        f"[6-Way 앙상블 비평 스코어보드]\n- 최종 종합 평점: {huge_digits}점\n- 미학 및 구도 (IAA): 85점\n"
    )
    assert parsed["overall"] is None
    assert parsed["iaa"] == 85.0

    photo_id = "test_defect_08_json_photo"
    db_session.add(
        models.Image(
            id=photo_id,
            parent_dir="/test",
            file_name="json_safe.jpg",
            file_path="/test/json_safe.jpg",
            file_size=1024,
            file_mtime=1.0,
            mime_type="image/jpeg",
        )
    )
    db_session.commit()

    save_critique_with_session(
        lambda: db_session,
        photo_id,
        "비유한 점수 방어 테스트 본문",
        "2026-12-08T12:00:00+00:00",
        scores_dict={"overall": float("nan"), "iaa": float("inf"), "iqa": float("-inf"), "ista": 84.0},
        raw_en=None,
    )

    def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            resp = client.get("/api/chat/critiques")
            assert resp.status_code == 200
            items = [item for item in resp.json() if item["photo_id"] == photo_id]
            assert len(items) == 1
            assert items[0]["overall_score"] is None
            assert items[0]["iaa_score"] is None
            assert items[0]["iqa_score"] is None
            assert items[0]["ista_score"] == 84.0
    finally:
        app.dependency_overrides.clear()


def test_defect_21_adaptive_backfill_skips_corrupted_rows_without_rollback():
    """
    DEFECT-21 / TC-CRT-50 (Red -> Green):
    Corrupted non-finite scores in one row must not crash _backfill_adaptive_overall_scores
    or roll back updates for valid rows; non-finite EXIF optics must fall back to Mode D.
    """
    from database import _backfill_adaptive_overall_scores

    fresh_engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    run_migrations(fresh_engine)

    Session = sessionmaker(bind=fresh_engine)
    with Session() as session:
        images = [
            models.Image(id=pid, parent_dir="/test", file_name=f"{pid}.jpg", file_path=f"/test/{pid}.jpg", file_size=100, file_mtime=1.0, mime_type="image/jpeg")
            for pid in ("p_corrupt_iaa", "p_corrupt_iqa", "p_corrupt_optics", "p_good", "p_heal_overall")
        ]
        session.add_all(images)
        session.add_all([
            models.ImageMetadata(image_id="p_corrupt_optics", f_number=float("inf"), iso=100),
            models.ImageMetadata(image_id="p_good", f_number=1.4, iso=100),
        ])
        session.add_all([
            models.AIAnalysis(
                image_id="p_corrupt_iaa",
                critique="c1",
                iaa_score=float("inf"),
                iqa_score=80.0,
                ista_score=80.0,
                overall_score=70.0,
            ),
            models.AIAnalysis(
                image_id="p_corrupt_iqa",
                critique="c2",
                iaa_score=85.0,
                iqa_score=float("-inf"),
                ista_score=80.0,
                overall_score=70.0,
            ),
            models.AIAnalysis(
                image_id="p_corrupt_optics",
                critique="c3",
                iaa_score=90.0,
                iqa_score=70.0,
                ista_score=60.0,
                overall_score=75.0,
            ),
            models.AIAnalysis(
                image_id="p_good",
                critique="c4",
                iaa_score=90.0,
                iqa_score=70.0,
                ista_score=60.0,
                overall_score=75.0,
            ),
            models.AIAnalysis(
                image_id="p_heal_overall",
                critique="c5",
                iaa_score=80.0,
                iqa_score=70.0,
                ista_score=60.0,
                overall_score=float("inf"),
            ),
        ])
        session.commit()

    _backfill_adaptive_overall_scores(fresh_engine)

    with Session() as session:
        p_good = session.query(models.AIAnalysis).filter_by(image_id="p_good").first()
        p_corrupt_optics = session.query(models.AIAnalysis).filter_by(image_id="p_corrupt_optics").first()
        p_heal_overall = session.query(models.AIAnalysis).filter_by(image_id="p_heal_overall").first()
        p_corrupt_iaa = session.query(models.AIAnalysis).filter_by(image_id="p_corrupt_iaa").first()
        p_corrupt_iqa = session.query(models.AIAnalysis).filter_by(image_id="p_corrupt_iqa").first()

        assert p_good.overall_score == 86.0
        assert p_corrupt_optics.overall_score == 84.0
        assert p_heal_overall.overall_score == 76.0
        assert p_corrupt_iaa.overall_score == 70.0
        assert p_corrupt_iqa.overall_score == 70.0


def test_defect_21_backfill_critique_scores_coalesce_preserves_existing_subscores():
    """
    DEFECT-21 / TC-CRT-50 (Red -> Green):
    _backfill_critique_scores must use COALESCE so existing non-NULL sub-scores
    (iaa_score/iqa_score/ista_score) are preserved instead of overwritten with NULL.
    """
    fresh_engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    run_migrations(fresh_engine)

    Session = sessionmaker(bind=fresh_engine)
    with Session() as session:
        session.add_all([
            models.Image(id="p_preserve", parent_dir="/test", file_name="p_preserve.jpg", file_path="/test/p_preserve.jpg", file_size=100, file_mtime=1.0, mime_type="image/jpeg"),
            models.Image(id="p_partial", parent_dir="/test", file_name="p_partial.jpg", file_path="/test/p_partial.jpg", file_size=100, file_mtime=1.0, mime_type="image/jpeg"),
        ])
        session.add_all([
            models.AIAnalysis(
                image_id="p_preserve",
                critique="[품질/미학 점수: 80점 / 100점]\n비평 본문...",
                overall_score=None,
                iaa_score=85.0,
                iqa_score=75.0,
                ista_score=70.0,
            ),
            models.AIAnalysis(
                image_id="p_partial",
                critique=(
                    "[6-Way 앙상블 비평 스코어보드]\n"
                    "- 최종 종합 평점: 88점 / 100점\n"
                    "- 미학 및 구도 (IAA): 91점\n"
                    "- 화질 및 선명도 (IQA): 84점\n"
                    "- 구조 및 질감 (ISTA): 86점\n"
                ),
                overall_score=None,
                iaa_score=95.0,
                iqa_score=None,
                ista_score=None,
            ),
        ])
        session.commit()

    _backfill_critique_scores(fresh_engine)

    with Session() as session:
        preserved = session.query(models.AIAnalysis).filter_by(image_id="p_preserve").first()
        assert preserved.overall_score == 80.0
        assert preserved.iaa_score == 85.0
        assert preserved.iqa_score == 75.0
        assert preserved.ista_score == 70.0

        partial = session.query(models.AIAnalysis).filter_by(image_id="p_partial").first()
        assert partial.overall_score == 88.0
        assert partial.iaa_score == 95.0
        assert partial.iqa_score == 84.0
        assert partial.ista_score == 86.0


def test_refactor_19_coerce_score_float_matches_sanitize_finite_float():
    """REFACTOR-19: _coerce_score_float delegates to database.sanitize_finite_float consistently."""
    from database import sanitize_finite_float
    from services.critique_db_helpers import _coerce_score_float, extract_score_floats

    samples = [
        None,
        "",
        "   ",
        True,
        False,
        float("nan"),
        float("inf"),
        float("-inf"),
        "nan",
        "inf",
        "-inf",
        "85.5",
        90,
        0,
        0.0,
        "not-a-number",
        object(),
    ]
    for sample in samples:
        assert _coerce_score_float(sample) == sanitize_finite_float(sample)

    overall, iaa, iqa, ista = extract_score_floats(
        {"overall": "88.5", "iaa": "", "iqa": True, "ista": float("inf")},
        None,
    )
    assert overall == 88.5
    assert iaa is None
    assert iqa is None
    assert ista is None


