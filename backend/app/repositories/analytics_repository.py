import math
from typing import Any, Callable, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

import models

APERTURE_ROUND_PRECISION = 2
TOP_CAMERA_LIMIT = 10
TOP_LENS_LIMIT = 10
TOP_EXIF_LIMIT = 15


def _is_finite_real(value: Any) -> bool:
    """Returns True only for finite int/float values, excluding booleans."""
    return (
        not isinstance(value, bool)
        and isinstance(value, (int, float))
        and math.isfinite(float(value))
    )


class AnalyticsRepository:
    """Aggregates camera, lens, focal length, and aperture statistics from SQLite metadata."""

    def __init__(self, db: Session) -> None:
        self.db = db

    @staticmethod
    def _format_focal_length_label(value: Any) -> str:
        """Formats a finite focal length value as an integer or float mm label."""
        if _is_finite_real(value):
            numeric_value = float(value)
            if numeric_value.is_integer():
                return f"{int(numeric_value)}mm"
            return f"{numeric_value}mm"
        return f"{value}mm"

    @staticmethod
    def _format_aperture_label(value: Any) -> str:
        """Formats a finite f-number rounded to APERTURE_ROUND_PRECISION."""
        if _is_finite_real(value):
            return f"f/{round(float(value), APERTURE_ROUND_PRECISION)}"
        return f"f/{value}"

    def _aggregate_field_stats(
        self,
        column: Any,
        limit: int = TOP_CAMERA_LIMIT,
        asc: bool = False,
        format_fn: Optional[Callable[[Any], str]] = None,
        filter_empty_str: bool = False,
        positive_only: bool = False,
    ) -> list[dict[str, Any]]:
        """Aggregates top-N non-null metadata values ordered by frequency then optionally ascending."""
        count_expr = func.count(models.ImageMetadata.image_id)
        query = self.db.query(column, count_expr).filter(column.isnot(None))
        if filter_empty_str:
            query = query.filter(column != "", func.trim(column) != "")
        if positive_only:
            # Exclude +Inf in SQLite REAL because +Inf > 0 evaluates to true in SQL.
            query = query.filter(column > 0, column < float("inf"))

        rows = (
            query.group_by(column)
            .order_by(count_expr.desc(), column.asc())
            .limit(limit)
            .all()
        )
        if positive_only:
            rows = [
                (value, count)
                for value, count in rows
                if _is_finite_real(value) and float(value) > 0
            ]
        if asc:
            # Sort after frequency-based LIMIT so sparse outliers cannot displace top values.
            rows = sorted(rows, key=lambda row: row[0])

        return [
            {"name": format_fn(value) if format_fn else str(value), "count": count}
            for value, count in rows
        ]

    def get_gear_analytics(self) -> dict[str, Any]:
        """Aggregates photo metadata into camera, lens, focal length, and aperture stats."""
        total_photos = self.db.query(func.count(models.Image.id)).scalar() or 0

        return {
            "total_photos": total_photos,
            "cameras": self._aggregate_field_stats(
                models.ImageMetadata.camera_model,
                limit=TOP_CAMERA_LIMIT,
                filter_empty_str=True,
            ),
            "lenses": self._aggregate_field_stats(
                models.ImageMetadata.lens_model,
                limit=TOP_LENS_LIMIT,
                filter_empty_str=True,
            ),
            "focal_lengths": self._aggregate_field_stats(
                models.ImageMetadata.focal_length,
                limit=TOP_EXIF_LIMIT,
                asc=True,
                format_fn=self._format_focal_length_label,
                positive_only=True,
            ),
            "focal_lengths_35mm": self._aggregate_field_stats(
                models.ImageMetadata.focal_length_35mm,
                limit=TOP_EXIF_LIMIT,
                asc=True,
                format_fn=self._format_focal_length_label,
                positive_only=True,
            ),
            "apertures": self._aggregate_field_stats(
                func.round(models.ImageMetadata.f_number, APERTURE_ROUND_PRECISION),
                limit=TOP_EXIF_LIMIT,
                asc=True,
                format_fn=self._format_aperture_label,
                positive_only=True,
            ),
        }
