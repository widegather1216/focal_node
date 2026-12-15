import datetime
import json
from sqlalchemy import Column, String, Integer, Float, DateTime, Boolean, ForeignKey
from sqlalchemy.orm import relationship
from database import Base, sanitize_finite_float

def utcnow():
    return datetime.datetime.now(datetime.timezone.utc)

def _parse_json_list(val: str | None) -> list:
    if not val:
        return []
    try:
        res = json.loads(val)
        if isinstance(res, list):
            return [str(item) for item in res if item is not None]
        if isinstance(res, str) and res.strip():
            return [res.strip()]
        return []
    except (json.JSONDecodeError, TypeError):
        return []

class Image(Base):
    __tablename__ = "images"

    id = Column(String(64), primary_key=True)  # SHA-256 hash
    parent_dir = Column(String(1024), index=True, nullable=False)
    file_path = Column(String(1024), unique=True, nullable=False)
    file_name = Column(String(256), nullable=False)
    file_size = Column(Integer, nullable=False)
    file_mtime = Column(Float, nullable=False)
    mime_type = Column(String(50), nullable=False)
    is_favorite = Column(Boolean, default=False, index=True, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    # Relationships
    metadata_rel = relationship("ImageMetadata", back_populates="image", uselist=False, cascade="all, delete-orphan")
    ai_analysis_rel = relationship("AIAnalysis", back_populates="image", uselist=False, cascade="all, delete-orphan")

    def to_list_response_dict(self):
        image_metadata = self.metadata_rel
        capture_date_str = image_metadata.capture_date.isoformat() if image_metadata and image_metadata.capture_date else None
        lightweight_metadata = (
            {
                "f_number": sanitize_finite_float(image_metadata.f_number),
                "shutter_speed": image_metadata.shutter_speed,
                "iso": image_metadata.iso,
                "focal_length": sanitize_finite_float(image_metadata.focal_length),
                "focal_length_35mm": sanitize_finite_float(image_metadata.focal_length_35mm),
            }
            if image_metadata
            else None
        )

        return {
            "id": self.id,
            "file_name": self.file_name,
            "file_path": self.file_path,
            "is_favorite": self.is_favorite,
            "capture_date": capture_date_str,
            "camera_model": image_metadata.camera_model if image_metadata else None,
            "width": image_metadata.width if image_metadata else None,
            "height": image_metadata.height if image_metadata else None,
            "metadata": lightweight_metadata,
        }

    def to_detail_dict(self):
        meta = self.metadata_rel
        ai = self.ai_analysis_rel
        
        meta_data = {
            "width": meta.width if meta else None,
            "height": meta.height if meta else None,
            "color_space": meta.color_space if meta else "sRGB",
            "camera_model": meta.camera_model if meta else None,
            "lens_model": meta.lens_model if meta else None,
            "f_number": sanitize_finite_float(meta.f_number) if meta else None,
            "focal_length": sanitize_finite_float(meta.focal_length) if meta else None,
            "focal_length_35mm": sanitize_finite_float(meta.focal_length_35mm) if meta else None,
            "crop_factor": sanitize_finite_float(meta.crop_factor) if meta else None,
            "sensor_format": meta.sensor_format if meta else None,
            "shutter_speed": meta.shutter_speed if meta else None,
            "iso": meta.iso if meta else None,
            "capture_date": meta.capture_date.isoformat() if meta and meta.capture_date else None,
        }

        ai_data = ai.to_dict() if ai else AIAnalysis.empty_dict()
        
        return {
            "id": self.id,
            "file_name": self.file_name,
            "file_path": self.file_path,
            "file_size": self.file_size,
            "mime_type": self.mime_type,
            "is_favorite": self.is_favorite,
            "metadata": meta_data,
            "ai_analysis": ai_data
        }


class ImageMetadata(Base):
    __tablename__ = "image_metadata"

    image_id = Column(String(64), ForeignKey("images.id", ondelete="CASCADE"), primary_key=True)
    width = Column(Integer, nullable=True)
    height = Column(Integer, nullable=True)
    color_space = Column(String(30), nullable=True)
    camera_model = Column(String(100), index=True, nullable=True)
    lens_model = Column(String(100), index=True, nullable=True)
    f_number = Column(Float, index=True, nullable=True)
    focal_length = Column(Float, index=True, nullable=True)
    focal_length_35mm = Column(Float, nullable=True)
    crop_factor = Column(Float, nullable=True)
    sensor_format = Column(String(50), nullable=True)
    shutter_speed = Column(String(30), nullable=True)
    iso = Column(Integer, index=True, nullable=True)
    capture_date = Column(DateTime, index=True, nullable=True)

    # Relationships
    image = relationship("Image", back_populates="metadata_rel")


class AIAnalysis(Base):
    __tablename__ = "ai_analysis"

    image_id = Column(String(64), ForeignKey("images.id", ondelete="CASCADE"), primary_key=True)
    caption = Column(String, nullable=True)
    tags = Column(String, nullable=True)  # Stored as JSON string (e.g. '["tag1", "tag2"]')
    aesthetic_tags = Column(String, nullable=True)  # Stored as JSON string for professional tags
    is_user_edited = Column(Boolean, default=False, nullable=False)
    critique = Column(String, nullable=True)
    critique_updated_at = Column(DateTime, nullable=True)
    overall_score = Column(Float, index=True, nullable=True)
    iaa_score = Column(Float, index=True, nullable=True)
    iqa_score = Column(Float, nullable=True)
    ista_score = Column(Float, nullable=True)
    critique_en = Column(String, nullable=True)

    # Relationships
    image = relationship("Image", back_populates="ai_analysis_rel")

    @staticmethod
    def empty_dict() -> dict:
        return {
            "caption": None,
            "tags": [],
            "aesthetic_tags": [],
            "is_user_edited": False,
            "critique": None,
            "critique_en": None,
            "overall_score": None,
            "iaa_score": None,
            "iqa_score": None,
            "ista_score": None,
            "critique_updated_at": None,
        }

    def to_dict(self) -> dict:
        updated_at = self.critique_updated_at
        updated_at_str = updated_at.isoformat() if hasattr(updated_at, "isoformat") else (str(updated_at) if updated_at else None)
        return {
            "caption": self.caption,
            "tags": _parse_json_list(self.tags),
            "aesthetic_tags": _parse_json_list(self.aesthetic_tags),
            "is_user_edited": bool(self.is_user_edited),
            "critique": self.critique,
            "critique_en": self.critique_en,
            "overall_score": sanitize_finite_float(self.overall_score),
            "iaa_score": sanitize_finite_float(self.iaa_score),
            "iqa_score": sanitize_finite_float(self.iqa_score),
            "ista_score": sanitize_finite_float(self.ista_score),
            "critique_updated_at": updated_at_str,
        }


class IndexedFolder(Base):
    __tablename__ = "indexed_folders"

    path = Column(String(1024), primary_key=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)
