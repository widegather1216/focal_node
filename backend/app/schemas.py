from datetime import date, datetime, time
import math
import re
from typing import Any, Dict, List, Literal, Optional, Tuple
from pydantic import BaseModel, Field, field_validator

_DATE_ONLY_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_PAGINATION_LIMIT = 500
MAX_SQLITE_INT32 = 2_147_483_647


def normalize_date_filter_bound(raw_value: Any, *, end_of_day: bool) -> Any:
    """Expands date-only values to full-day boundaries and strips tzinfo for naive SQLite comparison."""
    if raw_value is None:
        return None
    if isinstance(raw_value, datetime):
        return raw_value.replace(tzinfo=None) if raw_value.tzinfo is not None else raw_value
    boundary_time = time.max if end_of_day else time.min
    if isinstance(raw_value, date):
        return datetime.combine(raw_value, boundary_time)
    if isinstance(raw_value, str):
        stripped = raw_value.strip()
        if _DATE_ONLY_PATTERN.fullmatch(stripped):
            return datetime.combine(date.fromisoformat(stripped), boundary_time)
    return raw_value

class PhotoListMetadata(BaseModel):
    f_number: Optional[float] = None
    shutter_speed: Optional[str] = None
    iso: Optional[int] = None
    focal_length: Optional[float] = None
    focal_length_35mm: Optional[float] = None


class PhotoListResponse(BaseModel):
    id: str
    file_name: str
    file_path: str
    is_favorite: bool
    capture_date: Optional[str] = None
    camera_model: Optional[str] = None
    width: Optional[int] = None
    height: Optional[int] = None
    metadata: Optional[PhotoListMetadata] = None

class PhotoMetadataSchema(BaseModel):
    width: Optional[int] = None
    height: Optional[int] = None
    color_space: Optional[str] = None
    camera_model: Optional[str] = None
    lens_model: Optional[str] = None
    f_number: Optional[float] = None
    focal_length: Optional[float] = None
    focal_length_35mm: Optional[float] = None
    crop_factor: Optional[float] = None
    sensor_format: Optional[str] = None
    shutter_speed: Optional[str] = None
    iso: Optional[int] = None
    capture_date: Optional[str] = None

class AIAnalysisSchema(BaseModel):
    caption: Optional[str] = None
    tags: List[str] = []
    aesthetic_tags: List[str] = []
    is_user_edited: bool = False
    critique: Optional[str] = None
    critique_en: Optional[str] = None
    overall_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    iaa_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    iqa_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    ista_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    critique_updated_at: Optional[str] = None

class PhotoDetailResponse(BaseModel):
    id: str
    file_name: str
    file_path: str
    file_size: int
    mime_type: str
    is_favorite: bool
    metadata: PhotoMetadataSchema
    ai_analysis: AIAnalysisSchema

class UpdateMetadataRequest(BaseModel):
    caption: str
    tags: List[str]

class UpdateMetadataResponse(BaseModel):
    status: str
    id: str
    ai_analysis: AIAnalysisSchema

class FavoriteToggleResponse(BaseModel):
    id: str
    is_favorite: bool

class IndexStartRequest(BaseModel):
    folder_paths: List[str]

class FolderResponse(BaseModel):
    path: str
    created_at: str

class ExportRequest(BaseModel):
    photo_ids: List[str]
    destination_folder: str

class SearchFilter(BaseModel):
    is_favorite: Optional[bool] = None
    camera_model: Optional[str] = None
    lens_model: Optional[str] = None
    exact_gear_match: bool = False
    iso_min: Optional[int] = Field(default=None, ge=0, le=MAX_SQLITE_INT32)
    iso_max: Optional[int] = Field(default=None, ge=0, le=MAX_SQLITE_INT32)
    f_number_min: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    f_number_max: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    focal_length_min: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    focal_length_max: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    use_35mm_equivalent: bool = True
    date_from: Optional[datetime] = None
    date_to: Optional[datetime] = None

    @field_validator("date_from", mode="before")
    @classmethod
    def _normalize_date_from(cls, raw_value: Any) -> Any:
        return normalize_date_filter_bound(raw_value, end_of_day=False)

    @field_validator("date_to", mode="before")
    @classmethod
    def _normalize_date_to(cls, raw_value: Any) -> Any:
        return normalize_date_filter_bound(raw_value, end_of_day=True)

    @field_validator("date_from", "date_to", mode="after")
    @classmethod
    def _ensure_naive_datetime(cls, parsed_dt: Optional[datetime]) -> Optional[datetime]:
        if parsed_dt is not None and parsed_dt.tzinfo is not None:
            return parsed_dt.replace(tzinfo=None)
        return parsed_dt

class SearchRequest(BaseModel):
    query: Optional[str] = None
    filters: Optional[SearchFilter] = None
    parent_dir: Optional[str] = None
    limit: int = Field(default=50, ge=1, le=MAX_PAGINATION_LIMIT)
    offset: int = Field(default=0, ge=0, le=MAX_SQLITE_INT32)

class SimilarSearchRequest(BaseModel):
    photo_id: str
    filters: Optional[SearchFilter] = None
    parent_dir: Optional[str] = None
    limit: int = Field(default=50, ge=1, le=MAX_PAGINATION_LIMIT)
    offset: int = Field(default=0, ge=0, le=MAX_SQLITE_INT32)

class CritiqueRequest(BaseModel):
    photo_id: str
    engine: Optional[Literal["unipercept", "gemma4", "gemma"]] = "unipercept"

class CritiqueResponse(BaseModel):
    critique: str
    critique_en: Optional[str] = None
    overall_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    iaa_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    iqa_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    ista_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    critique_updated_at: Optional[str] = None
    engine_used: Optional[str] = "unipercept"
    status: Optional[str] = "completed"

class CritiqueCancelResponse(BaseModel):
    photo_id: str
    status: str = "cancelled"
    message: str

class CritiqueItemResponse(BaseModel):
    photo_id: str
    file_name: str
    file_path: str
    capture_date: Optional[str] = None
    camera_model: Optional[str] = None
    lens_model: Optional[str] = None
    f_number: Optional[float] = None
    shutter_speed: Optional[str] = None
    iso: Optional[int] = None
    critique: str
    critique_en: Optional[str] = None
    overall_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    iaa_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    iqa_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    ista_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    critique_updated_at: Optional[str] = None

class CritiqueSummaryRequest(BaseModel):
    photo_ids: Optional[List[str]] = None

class CritiqueSummaryResponse(BaseModel):
    summary: str
    total_critiques_analyzed: int
    created_at: str

CRITIQUE_TOTAL_STEPS = 3
CRITIQUE_MIN_SECTION_INDEX = 0
CRITIQUE_MAX_SECTION_INDEX = 3
CRITIQUE_MIN_STEP_INDEX = 1
CRITIQUE_STEP_DURATION_KEYS: Tuple[str, ...] = ("1", "2", "3")

CritiqueSubPhase = Literal[
    "loading_model",
    "vision_encode",
    "scoring",
    "prefill",
    "generating",
    "polishing",
    "saving",
]


class CritiqueLiveScores(BaseModel):
    iaa: Optional[float] = Field(default=None, allow_inf_nan=False)
    iqa: Optional[float] = Field(default=None, allow_inf_nan=False)
    ista: Optional[float] = Field(default=None, allow_inf_nan=False)
    overall: Optional[float] = Field(default=None, allow_inf_nan=False)


class CritiqueStatusResponse(BaseModel):
    photo_id: str
    step: int
    total_steps: int = Field(default=CRITIQUE_TOTAL_STEPS, ge=1)
    message: str
    progress: int
    status: str
    critique: Optional[str] = None
    critique_en: Optional[str] = None
    overall_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    iaa_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    iqa_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    ista_score: Optional[float] = Field(default=None, allow_inf_nan=False)
    critique_updated_at: Optional[str] = None
    sub_phase: Optional[CritiqueSubPhase] = None
    model_name: Optional[str] = None
    loaded_items: Optional[int] = Field(default=None, ge=0)
    total_items: Optional[int] = Field(default=None, ge=0)
    generated_tokens: Optional[int] = Field(default=None, ge=0)
    expected_tokens: Optional[int] = Field(default=None, ge=0)
    tokens_per_sec: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    prompt_tokens: Optional[int] = Field(default=None, ge=0)
    prompt_tps: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    elapsed_sec: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    live_scores: Optional[CritiqueLiveScores] = None
    active_section: Optional[int] = Field(
        default=None,
        ge=CRITIQUE_MIN_SECTION_INDEX,
        le=CRITIQUE_MAX_SECTION_INDEX,
    )
    skipped_steps: Optional[List[int]] = None
    step_durations: Optional[Dict[str, float]] = None
    model_cache_hit: Optional[bool] = None

    @field_validator("active_section", mode="before")
    @classmethod
    def _validate_active_section(cls, raw_value: Any) -> Optional[int]:
        if raw_value is None:
            return None
        if isinstance(raw_value, bool) or not isinstance(raw_value, int):
            raise ValueError("active_section must be an integer between 0 and 3")
        return raw_value

    @field_validator("skipped_steps", mode="before")
    @classmethod
    def _validate_skipped_steps(cls, raw_value: Any) -> Optional[List[int]]:
        if raw_value is None:
            return None
        if not isinstance(raw_value, (list, tuple)):
            raise ValueError("skipped_steps must be a list of step numbers (1..3)")
        normalized: List[int] = []
        for item in raw_value:
            is_valid_int = isinstance(item, int) and not isinstance(item, bool)
            if not is_valid_int or not (CRITIQUE_MIN_STEP_INDEX <= item <= CRITIQUE_TOTAL_STEPS):
                raise ValueError("skipped_steps entries must be integers between 1 and 3")
            normalized.append(item)
        return sorted(set(normalized)) or None

    @field_validator("step_durations", mode="before")
    @classmethod
    def _validate_step_durations(cls, raw_value: Any) -> Optional[Dict[str, float]]:
        if raw_value is None:
            return None
        if not isinstance(raw_value, dict):
            raise ValueError("step_durations must be a mapping of step keys ('1'..'3') to non-negative finite seconds")
        normalized: Dict[str, float] = {}
        for key, val in raw_value.items():
            if not isinstance(key, str) or key not in CRITIQUE_STEP_DURATION_KEYS:
                raise ValueError("step_durations keys must be '1', '2', or '3'")
            is_valid_num = isinstance(val, (int, float)) and not isinstance(val, bool)
            if not is_valid_num or not math.isfinite(val) or val < 0:
                raise ValueError("step_durations values must be non-negative finite numbers")
            normalized[key] = round(float(val), 1)
        return normalized or None

    @field_validator("model_cache_hit", mode="before")
    @classmethod
    def _validate_model_cache_hit(cls, raw_value: Any) -> Optional[bool]:
        if raw_value is None:
            return None
        if not isinstance(raw_value, bool):
            raise ValueError("model_cache_hit must be a boolean")
        return raw_value


class GearStatItem(BaseModel):
    name: str
    count: int


class GearStatsResponse(BaseModel):
    total_photos: int
    cameras: List[GearStatItem]
    lenses: List[GearStatItem]
    focal_lengths: List[GearStatItem]
    focal_lengths_35mm: List[GearStatItem]
    apertures: List[GearStatItem]





