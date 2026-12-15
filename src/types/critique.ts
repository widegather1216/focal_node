export interface CritiqueItem {
  photo_id: string;
  file_name: string;
  file_path: string;
  capture_date?: string | null;
  camera_model?: string | null;
  lens_model?: string | null;
  f_number?: number | null;
  shutter_speed?: string | null;
  iso?: number | null;
  critique: string;
  critique_en?: string | null;
  overall_score?: number | null;
  iaa_score?: number | null;
  iqa_score?: number | null;
  ista_score?: number | null;
  critique_updated_at?: string | null;
}

export interface CritiqueSummaryResponse {
  summary: string;
  total_critiques_analyzed: number;
  created_at: string;
}

export type CritiqueSubPhase =
  | 'loading_model'
  | 'vision_encode'
  | 'scoring'
  | 'prefill'
  | 'generating'
  | 'polishing'
  | 'saving';

export interface CritiqueLiveScores {
  iaa?: number | null;
  iqa?: number | null;
  ista?: number | null;
  overall?: number | null;
}

export interface CritiqueStatus {
  photo_id: string;
  step: number;
  total_steps: number;
  message: string;
  progress: number;
  status: 'idle' | 'processing' | 'completed' | 'error' | 'cancelled';
  critique?: string | null;
  critique_en?: string | null;
  overall_score?: number | null;
  iaa_score?: number | null;
  iqa_score?: number | null;
  ista_score?: number | null;
  critique_updated_at?: string | null;
  sub_phase?: CritiqueSubPhase | null;
  model_name?: string | null;
  loaded_items?: number | null;
  total_items?: number | null;
  generated_tokens?: number | null;
  expected_tokens?: number | null;
  tokens_per_sec?: number | null;
  prompt_tokens?: number | null;
  prompt_tps?: number | null;
  elapsed_sec?: number | null;
  live_scores?: CritiqueLiveScores | null;
  active_section?: number | null;
  skipped_steps?: number[] | null;
  step_durations?: Record<string, number> | null;
  model_cache_hit?: boolean | null;
}

export interface CritiqueResponse {
  critique: string;
  critique_en?: string | null;
  overall_score?: number | null;
  iaa_score?: number | null;
  iqa_score?: number | null;
  ista_score?: number | null;
  critique_updated_at?: string | null;
  engine_used?: string;
  status?: string;
}

export interface CritiqueCancelResponse {
  photo_id: string;
  status: string;
  message?: string;
}

export interface CritiqueDeleteResponse {
  status: string;
  photo_id: string;
}
