import datetime
from types import SimpleNamespace

from exifread.utils import Ratio
import models
import schemas
from api.analytics import get_analytics_stats, router as analytics_router
from repositories.analytics_repository import AnalyticsRepository
from repositories.photo_repository import PhotoRepository
from utils.image import _extract_tags_dict


def _seed_photo_with_metadata(
    db_session,
    photo_id: str,
    *,
    focal_length: float | None = None,
    focal_length_35mm: float | None = None,
    f_number: float | None = None,
    iso: int | None = None,
    camera_model: str = "ILCE-7M4",
    lens_model: str = "FE 50mm F1.4 GM",
) -> None:
    image = models.Image(
        id=photo_id,
        parent_dir="/photos",
        file_path=f"/photos/{photo_id}.jpg",
        file_name=f"{photo_id}.jpg",
        file_size=1024,
        file_mtime=1700000000.0,
        mime_type="image/jpeg",
        is_favorite=False,
        created_at=datetime.datetime(2026, 1, 1, 0, 0, 0),
        updated_at=datetime.datetime(2026, 1, 1, 0, 0, 0),
    )
    meta = models.ImageMetadata(
        image_id=photo_id,
        camera_model=camera_model,
        lens_model=lens_model,
        focal_length=focal_length,
        focal_length_35mm=focal_length_35mm,
        f_number=f_number,
        iso=iso,
    )
    db_session.add(image)
    db_session.add(meta)


def test_get_analytics_stats(client):
    response = client.get("/api/analytics/stats")
    assert response.status_code == 200
    data = response.json()
    assert "total_photos" in data
    assert "cameras" in data
    assert "lenses" in data
    assert "focal_lengths" in data
    assert "focal_lengths_35mm" in data
    assert "apertures" in data
    assert isinstance(data["cameras"], list)
    assert isinstance(data["lenses"], list)
    assert isinstance(data["focal_lengths"], list)
    assert isinstance(data["focal_lengths_35mm"], list)
    assert isinstance(data["apertures"], list)


def test_tc_ui_05_analytics_selects_top_15_by_frequency_then_sorts_ascending(client, db_session):
    """
    TC-UI-05 (DEFECT-01): Verifies /api/analytics/stats excludes <= 0 values,
    selects the top 15 most frequent focal lengths/apertures before ascending
    numeric sorting so sparse low outliers never displace most-used values.
    """
    photo_counter = 0

    # Invalid zero and negative legacy rows must be excluded from distributions
    for invalid_fl, invalid_fl35, invalid_f in [(0.0, 0.0, 0.0), (-24.0, -35.0, -1.4)]:
        photo_counter += 1
        _seed_photo_with_metadata(
            db_session,
            f"invalid-{photo_counter}",
            focal_length=invalid_fl,
            focal_length_35mm=invalid_fl35,
            f_number=invalid_f,
        )

    # 16 sparse low-value outliers (count = 1 each): 10mm..25mm, f/0.9..f/2.4
    for offset in range(16):
        photo_counter += 1
        outlier_fl = float(10 + offset)
        outlier_f = round(0.9 + offset * 0.1, 2)
        _seed_photo_with_metadata(
            db_session,
            f"outlier-{photo_counter}",
            focal_length=outlier_fl,
            focal_length_35mm=outlier_fl,
            f_number=outlier_f,
        )

    # 3 high-frequency values that exceed the top-15 numerical slice if sorted ASC before LIMIT 15
    popular_focal_lengths = [(50.0, 20), (85.0, 15), (200.0, 10)]
    for focal_value, repeat_count in popular_focal_lengths:
        for _ in range(repeat_count):
            photo_counter += 1
            _seed_photo_with_metadata(
                db_session,
                f"fl-{int(focal_value)}-{photo_counter}",
                focal_length=focal_value,
                focal_length_35mm=focal_value,
                f_number=None,
            )

    popular_apertures = [(5.6, 25), (8.0, 18), (11.0, 12)]
    for aperture_value, repeat_count in popular_apertures:
        for _ in range(repeat_count):
            photo_counter += 1
            _seed_photo_with_metadata(
                db_session,
                f"ap-{aperture_value}-{photo_counter}",
                focal_length=None,
                focal_length_35mm=None,
                f_number=aperture_value,
            )

    db_session.commit()

    response = client.get("/api/analytics/stats")
    assert response.status_code == 200
    payload = response.json()

    for key in ("focal_lengths", "focal_lengths_35mm"):
        items = payload[key]
        assert len(items) == 15
        by_name = {item["name"]: item["count"] for item in items}
        assert "0mm" not in by_name
        assert "-24mm" not in by_name
        assert "-35mm" not in by_name
        assert by_name["50mm"] == 20
        assert by_name["85mm"] == 15
        assert by_name["200mm"] == 10
        numeric_values = [float(item["name"].removesuffix("mm")) for item in items]
        assert numeric_values == sorted(numeric_values)

    apertures = payload["apertures"]
    assert len(apertures) == 15
    aperture_by_name = {item["name"]: item["count"] for item in apertures}
    assert "f/0.0" not in aperture_by_name
    assert "f/-1.4" not in aperture_by_name
    assert aperture_by_name["f/5.6"] == 25
    assert aperture_by_name["f/8.0"] == 18
    assert aperture_by_name["f/11.0"] == 12
    aperture_values = [float(item["name"].removeprefix("f/")) for item in apertures]
    assert aperture_values == sorted(aperture_values)


def test_tc_ui_05_extract_tags_dict_rejects_zero_negative_and_non_finite_exif():
    """
    TC-UI-05 (DEFECT-01): Verifies EXIF numeric extraction discards 0, negative,
    boolean, and NaN/Inf values for aperture, focal length, 35mm focal length, and ISO.
    """
    invalid_tags = {
        "EXIF FNumber": SimpleNamespace(values=[Ratio(0, 1)]),
        "EXIF FocalLength": SimpleNamespace(values=[Ratio(0, 1)]),
        "EXIF FocalLengthIn35mmFilm": SimpleNamespace(values=[0]),
        "EXIF ISOSpeedRatings": SimpleNamespace(values=[0]),
    }
    assert _extract_tags_dict(invalid_tags) == {}

    negative_and_non_finite_tags = {
        "EXIF FNumber": SimpleNamespace(values="-2.8"),
        "EXIF FocalLength": SimpleNamespace(values="inf"),
        "EXIF FocalLengthIn35mmFilm": SimpleNamespace(values="inf"),
        "EXIF ISOSpeedRatings": SimpleNamespace(values=[-100]),
    }
    assert _extract_tags_dict(negative_and_non_finite_tags) == {}

    nan_and_bool_tags = {
        "EXIF FNumber": SimpleNamespace(values="nan"),
        "EXIF FocalLength": SimpleNamespace(values="-35/1"),
        "EXIF FocalLengthIn35mmFilm": SimpleNamespace(values=True),
        "EXIF ISOSpeedRatings": SimpleNamespace(values=True),
    }
    assert _extract_tags_dict(nan_and_bool_tags) == {}

    valid_tags = {
        "EXIF FNumber": SimpleNamespace(values=[Ratio(28, 10)]),
        "EXIF FocalLength": SimpleNamespace(values=[Ratio(50, 1)]),
        "EXIF FocalLengthIn35mmFilm": SimpleNamespace(values=[50]),
        "EXIF ISOSpeedRatings": SimpleNamespace(values=[400]),
    }
    assert _extract_tags_dict(valid_tags) == {
        "f_number": 2.8,
        "focal_length": 50.0,
        "focal_length_35mm": 50.0,
        "iso": 400,
    }


def test_tc_ui_04_analytics_merges_rounded_apertures_and_excludes_zero_rounded_values(
    client, db_session
):
    """
    TC-UI-04 (DEFECT-04): Verifies /api/analytics/stats aggregates apertures by
    2-decimal rounded f_number so 1.414 and 1.41 merge into one "f/1.41" bar
    while values rounding to 0.0 (e.g. 0.001) are excluded.
    """
    _seed_photo_with_metadata(db_session, "ap-1414", f_number=1.414)
    _seed_photo_with_metadata(db_session, "ap-141", f_number=1.41)
    _seed_photo_with_metadata(db_session, "ap-tiny", f_number=0.001)
    db_session.commit()

    response = client.get("/api/analytics/stats")
    assert response.status_code == 200
    assert response.json()["apertures"] == [{"name": "f/1.41", "count": 2}]


def test_refactor_03_label_formatters_guard_bool_and_non_finite_reals():
    """
    REFACTOR-03: Verifies _format_focal_length_label and _format_aperture_label
    reject bool, +Inf, -Inf, NaN, and non-numeric values via _is_finite_real
    without OverflowError/ValueError or misformatting bools as 1/0.
    """
    assert AnalyticsRepository._format_focal_length_label(50.0) == "50mm"
    assert AnalyticsRepository._format_focal_length_label(35.5) == "35.5mm"
    assert AnalyticsRepository._format_focal_length_label(True) == "Truemm"
    assert AnalyticsRepository._format_focal_length_label(False) == "Falsemm"
    assert AnalyticsRepository._format_focal_length_label(float("inf")) == "infmm"
    assert AnalyticsRepository._format_focal_length_label(float("-inf")) == "-infmm"
    assert AnalyticsRepository._format_focal_length_label(float("nan")) == "nanmm"
    assert AnalyticsRepository._format_focal_length_label(None) == "Nonemm"

    assert AnalyticsRepository._format_aperture_label(2.8) == "f/2.8"
    assert AnalyticsRepository._format_aperture_label(1.414) == "f/1.41"
    assert AnalyticsRepository._format_aperture_label(True) == "f/True"
    assert AnalyticsRepository._format_aperture_label(False) == "f/False"
    assert AnalyticsRepository._format_aperture_label(float("inf")) == "f/inf"
    assert AnalyticsRepository._format_aperture_label(float("-inf")) == "f/-inf"
    assert AnalyticsRepository._format_aperture_label(float("nan")) == "f/nan"
    assert AnalyticsRepository._format_aperture_label(None) == "f/None"


def test_refactor_03_analytics_excludes_non_finite_db_reals_and_validates_schema(
    client, db_session
):
    """
    REFACTOR-03: Verifies /api/analytics/stats excludes +Inf/-Inf/NaN DB rows,
    returns valid GearStatsResponse, and PhotoRepository delegates identically.
    """
    _seed_photo_with_metadata(
        db_session,
        "valid-1",
        focal_length=35.0,
        focal_length_35mm=35.0,
        f_number=1.8,
        camera_model="ILCE-7M4",
        lens_model="FE 35mm F1.8",
    )
    _seed_photo_with_metadata(
        db_session,
        "nonfinite-inf",
        focal_length=float("inf"),
        focal_length_35mm=float("inf"),
        f_number=float("inf"),
        camera_model="ILCE-7M4",
        lens_model="FE 35mm F1.8",
    )
    _seed_photo_with_metadata(
        db_session,
        "nonfinite-nan",
        focal_length=float("nan"),
        focal_length_35mm=float("-inf"),
        f_number=float("nan"),
        camera_model="",
        lens_model="",
    )
    db_session.commit()

    stats_route = next(
        route for route in analytics_router.routes if route.endpoint is get_analytics_stats
    )
    assert stats_route.response_model is schemas.GearStatsResponse

    response = client.get("/api/analytics/stats")
    assert response.status_code == 200
    validated = schemas.GearStatsResponse(**response.json())
    assert validated.total_photos == 3
    assert validated.cameras == [schemas.GearStatItem(name="ILCE-7M4", count=2)]
    assert validated.lenses == [schemas.GearStatItem(name="FE 35mm F1.8", count=2)]
    assert validated.focal_lengths == [schemas.GearStatItem(name="35mm", count=1)]
    assert validated.focal_lengths_35mm == [schemas.GearStatItem(name="35mm", count=1)]
    assert validated.apertures == [schemas.GearStatItem(name="f/1.8", count=1)]

    analytics_repo_result = AnalyticsRepository(db_session).get_gear_analytics()
    photo_repo_result = PhotoRepository(db_session).get_gear_analytics()
    assert photo_repo_result == analytics_repo_result
    assert schemas.GearStatsResponse(**analytics_repo_result) == validated


def _seed_photo_without_metadata(db_session, photo_id: str) -> None:
    image = models.Image(
        id=photo_id,
        parent_dir="/photos",
        file_path=f"/photos/{photo_id}.jpg",
        file_name=f"{photo_id}.jpg",
        file_size=1024,
        file_mtime=1700000000.0,
        mime_type="image/jpeg",
        is_favorite=False,
        created_at=datetime.datetime(2026, 1, 1, 0, 0, 0),
        updated_at=datetime.datetime(2026, 1, 1, 0, 0, 0),
    )
    db_session.add(image)


def test_refactor_08_cameras_lenses_top_limit_ties_and_blank_exclusion(client, db_session):
    """
    REFACTOR-08: Verifies cameras/lenses sort by count DESC then name ASC,
    enforce top-10 limit, and exclude None, empty strings, and whitespace-only strings.
    """
    # Blank and None gear values must not appear in cameras/lenses.
    for idx, (cam, lens) in enumerate([("", ""), ("   ", "  \t "), (None, None)]):
        image = models.Image(
            id=f"blank-{idx}",
            parent_dir="/photos",
            file_path=f"/photos/blank-{idx}.jpg",
            file_name=f"blank-{idx}.jpg",
            file_size=1024,
            file_mtime=1700000000.0,
            mime_type="image/jpeg",
            is_favorite=False,
            created_at=datetime.datetime(2026, 1, 1, 0, 0, 0),
            updated_at=datetime.datetime(2026, 1, 1, 0, 0, 0),
        )
        meta = models.ImageMetadata(
            image_id=f"blank-{idx}",
            camera_model=cam,
            lens_model=lens,
        )
        db_session.add(image)
        db_session.add(meta)

    # Seed 11 distinct cameras & lenses: 8 unique high counts, 2 tied at count=2, and 1 lower count=1 excluded by top-10.
    seed_specs = [
        ("Cam-01", "Lens-01", 10),
        ("Cam-02", "Lens-02", 9),
        ("Cam-03", "Lens-03", 8),
        ("Cam-04", "Lens-04", 7),
        ("Cam-05", "Lens-05", 6),
        ("Cam-06", "Lens-06", 5),
        ("Cam-07", "Lens-07", 4),
        ("Cam-08", "Lens-08", 3),
        ("Cam-Tie-B", "Lens-Tie-B", 2),
        ("Cam-Tie-A", "Lens-Tie-A", 2),
        ("Cam-Excluded-11", "Lens-Excluded-11", 1),
    ]
    counter = 0
    for cam, lens, repeat_count in seed_specs:
        for _ in range(repeat_count):
            counter += 1
            _seed_photo_with_metadata(
                db_session,
                f"gear-{counter}",
                camera_model=cam,
                lens_model=lens,
            )
    db_session.commit()

    response = client.get("/api/analytics/stats")
    assert response.status_code == 200
    payload = response.json()

    assert payload["total_photos"] == counter + 3
    assert payload["cameras"] == [
        {"name": "Cam-01", "count": 10},
        {"name": "Cam-02", "count": 9},
        {"name": "Cam-03", "count": 8},
        {"name": "Cam-04", "count": 7},
        {"name": "Cam-05", "count": 6},
        {"name": "Cam-06", "count": 5},
        {"name": "Cam-07", "count": 4},
        {"name": "Cam-08", "count": 3},
        {"name": "Cam-Tie-A", "count": 2},
        {"name": "Cam-Tie-B", "count": 2},
    ]
    assert payload["lenses"] == [
        {"name": "Lens-01", "count": 10},
        {"name": "Lens-02", "count": 9},
        {"name": "Lens-03", "count": 8},
        {"name": "Lens-04", "count": 7},
        {"name": "Lens-05", "count": 6},
        {"name": "Lens-06", "count": 5},
        {"name": "Lens-07", "count": 4},
        {"name": "Lens-08", "count": 3},
        {"name": "Lens-Tie-A", "count": 2},
        {"name": "Lens-Tie-B", "count": 2},
    ]


def test_refactor_08_missing_metadata_total_photos_and_focal_length_branching(
    client, db_session
):
    """
    REFACTOR-08: Verifies photos without ImageMetadata rows still increment total_photos
    and physical focal_lengths aggregate independently from focal_lengths_35mm.
    """
    _seed_photo_without_metadata(db_session, "no-meta-1")
    _seed_photo_without_metadata(db_session, "no-meta-2")

    # APS-C: physical 23mm -> 35mm equiv (2 photos)
    _seed_photo_with_metadata(
        db_session,
        "apsc-1",
        focal_length=23.0,
        focal_length_35mm=35.0,
        camera_model="X-T5",
        lens_model="XF 23mm F1.4",
    )
    _seed_photo_with_metadata(
        db_session,
        "apsc-2",
        focal_length=23.0,
        focal_length_35mm=35.0,
        camera_model="X-T5",
        lens_model="XF 23mm F1.4",
    )
    # Full-frame 35mm physical, 35mm equiv (1 photo)
    _seed_photo_with_metadata(
        db_session,
        "ff-1",
        focal_length=35.0,
        focal_length_35mm=35.0,
        camera_model="ILCE-7M4",
        lens_model="FE 35mm F1.4 GM",
    )
    # Physical-only 85mm without 35mm equivalent (1 photo)
    _seed_photo_with_metadata(
        db_session,
        "phys-only",
        focal_length=85.0,
        focal_length_35mm=None,
        camera_model="ILCE-7M4",
        lens_model="FE 85mm F1.4 GM",
    )
    db_session.commit()

    response = client.get("/api/analytics/stats")
    assert response.status_code == 200
    payload = response.json()

    assert payload["total_photos"] == 6
    assert payload["focal_lengths"] == [
        {"name": "23mm", "count": 2},
        {"name": "35mm", "count": 1},
        {"name": "85mm", "count": 1},
    ]
    assert payload["focal_lengths_35mm"] == [
        {"name": "35mm", "count": 3},
    ]


