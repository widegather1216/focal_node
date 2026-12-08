"""
Perceptual scoring module for focal_node AI photo critique.
Implements the EXIF-adaptive perceptual scoring model (ADR-04):
- Resolves 4-mode optical weights based on aperture (F) and ISO.
- Computes aesthetic excellence bonus when artistic value (IAA) exceeds technical quality (IQA).
- Fuses and clamps the final overall score to [0, 100].
"""

import math
from typing import Any, Optional, Tuple


def _validate_finite_score(value: Any, label: str) -> float:
    """Validates a perceptual score is a real finite number (not bool, NaN, or Inf)."""
    if value is None or isinstance(value, bool):
        raise ValueError(f"Invalid non-numeric perceptual score '{label}': {value!r}")
    try:
        numeric = float(value)
    except (TypeError, ValueError) as err:
        raise ValueError(f"Invalid perceptual score '{label}': {value!r}") from err
    if not math.isfinite(numeric):
        raise ValueError(f"Non-finite perceptual score '{label}': {value!r}")
    return numeric


def _coerce_finite_optic(value: Any) -> Optional[float]:
    """Normalizes optional EXIF numeric fields, discarding bool or non-finite values."""
    if value is None or isinstance(value, bool):
        return None
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return None
    return numeric if math.isfinite(numeric) else None


def resolve_perceptual_weights(
    f_number: Optional[float] = None,
    iso: Optional[float] = None
) -> Tuple[float, float, float]:
    """
    Resolves optical weights (w_iaa, w_iqa, w_ista) based on EXIF optics:
    - Mode A (Shallow depth of field / Portrait): F <= 2.8 -> (0.65, 0.25, 0.10)
    - Mode B (Pan-focus / Landscape): F >= 5.6 -> (0.45, 0.30, 0.25)
    - Mode C (Night / Street snap): ISO >= 1600 -> (0.70, 0.20, 0.10)
    - Mode D (Standard / Fallback): otherwise or missing EXIF -> (0.55, 0.30, 0.15)
    """
    safe_f = _coerce_finite_optic(f_number)
    safe_iso = _coerce_finite_optic(iso)

    if safe_f is not None and 0.0 < safe_f <= 2.8:
        return 0.65, 0.25, 0.10

    if safe_f is not None and safe_f >= 5.6:
        return 0.45, 0.30, 0.25

    if safe_iso is not None and safe_iso >= 1600:
        return 0.70, 0.20, 0.10

    return 0.55, 0.30, 0.15


def calculate_aesthetic_bonus(iaa: float, iqa: float) -> float:
    """
    Calculates aesthetic excellence bonus when IAA >= 75 and IAA > IQA:
    Delta_aesthetic = (IAA - IQA) * 0.25 * (IAA / 100)
    """
    safe_iaa = _validate_finite_score(iaa, "iaa")
    safe_iqa = _validate_finite_score(iqa, "iqa")
    if safe_iaa >= 75.0 and safe_iaa > safe_iqa:
        return (safe_iaa - safe_iqa) * 0.25 * (safe_iaa / 100.0)
    return 0.0


def calculate_overall_vr_score(
    iaa: float,
    iqa: float,
    ista: float,
    f_number: Optional[float] = None,
    iso: Optional[float] = None
) -> int:
    """
    Calculates the final clamped overall perceptual score:
    S_base = (w_iaa * IAA) + (w_iqa * IQA) + (w_ista * ISTA)
    overall_score = min(100, max(0, round(S_base + Delta_aesthetic)))
    """
    safe_iaa = _validate_finite_score(iaa, "iaa")
    safe_iqa = _validate_finite_score(iqa, "iqa")
    safe_ista = _validate_finite_score(ista, "ista")
    w_iaa, w_iqa, w_ista = resolve_perceptual_weights(f_number, iso)
    base_score = (w_iaa * safe_iaa) + (w_iqa * safe_iqa) + (w_ista * safe_ista)
    bonus = calculate_aesthetic_bonus(safe_iaa, safe_iqa)
    return min(100, max(0, round(base_score + bonus)))
