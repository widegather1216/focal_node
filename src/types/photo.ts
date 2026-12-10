export interface SearchFilters {
  is_favorite?: boolean;
  camera_model?: string;
  lens_model?: string;
  exact_gear_match?: boolean;
  iso_min?: number;
  iso_max?: number;
  f_number_min?: number;
  f_number_max?: number;
  focal_length_min?: number;
  focal_length_max?: number;
  use_35mm_equivalent?: boolean;
  date_from?: string;
  date_to?: string;
}

export interface PhotoSummaryMetadata {
  f_number?: number | null;
  shutter_speed?: string | null;
  iso?: number | null;
  focal_length?: number | null;
  focal_length_35mm?: number | null;
}

export interface PhotoSummary {
  id: string;
  file_name: string;
  file_path: string;
  is_favorite: boolean;
  capture_date?: string | null;
  camera_model?: string | null;
  width?: number | null;
  height?: number | null;
  metadata?: PhotoSummaryMetadata | null;
}

export interface PhotoDetail {
  id: string;
  file_name: string;
  file_path: string;
  file_size: number;
  mime_type: string;
  is_favorite: boolean;
  metadata: {
    width: number | null;
    height: number | null;
    color_space: string | null;
    camera_model: string | null;
    lens_model: string | null;
    f_number: number | null;
    focal_length: number | null;
    focal_length_35mm: number | null;
    crop_factor: number | null;
    sensor_format: string | null;
    shutter_speed: string | null;
    iso: number | null;
    capture_date: string | null;
  };
  ai_analysis: {
    caption: string | null;
    tags: string[];
    aesthetic_tags?: string[];
    is_user_edited: boolean;
    critique?: string | null;
    critique_en?: string | null;
    overall_score?: number | null;
    iaa_score?: number | null;
    iqa_score?: number | null;
    ista_score?: number | null;
    critique_updated_at?: string | null;
  };
}

export interface UpdateMetadataResponse {
  status: string;
  id: string;
  ai_analysis: PhotoDetail['ai_analysis'];
}
