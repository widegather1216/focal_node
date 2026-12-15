import type { PhotoDetail, PhotoSummary, SearchFilters, UpdateMetadataResponse } from '../types/photo.ts';
import type {
  CritiqueCancelResponse,
  CritiqueDeleteResponse,
  CritiqueItem,
  CritiqueLiveScores,
  CritiqueResponse,
  CritiqueStatus,
  CritiqueSubPhase,
  CritiqueSummaryResponse,
} from '../types/critique.ts';
import type { GearStatItem, GearStats } from '../types/analytics.ts';
import type {
  ApiMessageResponse,
  FolderResponse,
  HealthCheckResponse,
  IndexingStatusResponse,
  ModelDownloadStatusResponse,
  TriggerModelDownloadResponse,
} from '../types/system.ts';
import { type ExportResult, parseExportSseStream } from '../utils/exportStream.ts';
import { extractResponseErrorMessage } from '../utils/apiError.ts';
import {
  buildSearchRequestSpec,
  fetchPhotosRequest,
  postJsonRequest,
} from '../utils/searchRequest.ts';

export type {
  CritiqueCancelResponse,
  CritiqueDeleteResponse,
  CritiqueItem,
  CritiqueLiveScores,
  CritiqueResponse,
  CritiqueStatus,
  CritiqueSubPhase,
  CritiqueSummaryResponse,
};
export type { PhotoDetail, PhotoSummary, SearchFilters, UpdateMetadataResponse };
export type { GearStatItem, GearStats };
export type {
  ApiMessageResponse,
  FolderResponse,
  HealthCheckResponse,
  IndexingStatusResponse,
  ModelDownloadStatusResponse,
  TriggerModelDownloadResponse,
};
export type { ExportResult };


export type ApiPortProvider = () => number | null;

let apiPortProvider: ApiPortProvider = () => null;

/**
 * Registers the backend port provider so ApiClient stays decoupled from the Zustand store.
 */
export function configureApiPortProvider(provider: ApiPortProvider): void {
  apiPortProvider = provider;
}

export class ApiHttpError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
}

class ApiClient {
  private get baseUrl(): string {
    const port = apiPortProvider();
    if (!port) {
      throw new Error("Backend port not initialized yet.");
    }
    return `http://127.0.0.1:${port}`;
  }

  private async parseError(response: Response, defaultMessage: string): Promise<string> {
    return extractResponseErrorMessage(response, defaultMessage);
  }

  async healthCheck(): Promise<HealthCheckResponse> {
    const response = await fetch(`${this.baseUrl}/api/health`);
    if (!response.ok) throw new Error(`Health check failed: ${response.status}`);
    return response.json();
  }

  async fetchPhotos(
    limit: number,
    offset: number,
    folder: string | null,
    signal?: AbortSignal,
  ): Promise<PhotoSummary[]> {
    return fetchPhotosRequest({
      baseUrl: this.baseUrl,
      limit,
      offset,
      folder,
      signal,
    });
  }

  private async postJson<T>(
    endpoint: string,
    payload: Record<string, unknown>,
    errorContext: string,
    signal?: AbortSignal,
  ): Promise<T> {
    return postJsonRequest<T>({
      baseUrl: this.baseUrl,
      endpoint,
      payload,
      errorContext,
      signal,
    });
  }

  async searchPhotos(
    query: string | undefined,
    filters: SearchFilters | undefined,
    limit: number,
    offset: number,
    folder?: string | null,
    signal?: AbortSignal,
  ): Promise<PhotoSummary[]> {
    const spec = buildSearchRequestSpec(query, filters, limit, offset, folder);
    return this.postJson<PhotoSummary[]>(
      spec.endpoint,
      spec.payload,
      spec.errorContext,
      signal,
    );
  }

  async getPhotoDetail(id: string): Promise<PhotoDetail> {
    const response = await fetch(`${this.baseUrl}/api/photos/${id}`);
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to fetch photo detail");
      throw new Error(errorMessage);
    }
    return response.json();
  }

  async updatePhotoMetadata(id: string, caption: string, tags: string[]): Promise<UpdateMetadataResponse> {
    const response = await fetch(`${this.baseUrl}/api/photos/${id}/metadata`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caption, tags })
    });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to update photo metadata");
      throw new Error(errorMessage);
    }
    return response.json();
  }

  async exportPhotos(
    photoIds: string[],
    destinationFolder: string,
    signal?: AbortSignal,
  ): Promise<ExportResult> {
    const uniquePhotoIds = Array.from(new Set(photoIds));
    const response = await fetch(`${this.baseUrl}/api/photos/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        photo_ids: uniquePhotoIds,
        destination_folder: destinationFolder,
      }),
      signal,
    });

    if (!response.ok) {
      const errorDetail = await this.parseError(response, 'Failed to export photos');
      throw new Error(errorDetail);
    }
    if (!response.body) {
      throw new Error('No response body');
    }

    return parseExportSseStream(response.body, signal);
  }

  async fetchFolders(): Promise<FolderResponse[]> {
    const response = await fetch(`${this.baseUrl}/api/folders`);
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to fetch folders");
      throw new Error(errorMessage);
    }
    return response.json();
  }

  async removeFolder(path: string): Promise<string[]> {
    const response = await fetch(`${this.baseUrl}/api/folders?path=${encodeURIComponent(path)}`, {
      method: 'DELETE',
    });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to remove folder");
      throw new ApiHttpError(errorMessage, response.status);
    }
    if (response.status === 204) {
      return [];
    }
    try {
      const payload = (await response.json()) as { deleted_photo_ids?: unknown };
      if (Array.isArray(payload?.deleted_photo_ids)) {
        return payload.deleted_photo_ids.filter((id): id is string => typeof id === 'string');
      }
    } catch (parseErr) {
      console.debug('[api.removeFolder] Ignoring empty or non-JSON delete response:', parseErr);
    }
    return [];
  }

  async startIndexing(folderPaths: string[]): Promise<ApiMessageResponse> {
    const response = await fetch(`${this.baseUrl}/api/index/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder_paths: folderPaths })
    });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to start indexing");
      throw new Error(`Failed to start indexing: ${errorMessage}`);
    }
    return response.json();
  }

  async syncDatabase(): Promise<ApiMessageResponse> {
    const response = await fetch(`${this.baseUrl}/api/index/sync`, { method: 'POST' });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Sync failed");
      throw new Error(`Sync failed: ${errorMessage}`);
    }
    return response.json();
  }

  async pauseIndexing(): Promise<ApiMessageResponse> {
    const response = await fetch(`${this.baseUrl}/api/index/pause`, { method: 'POST' });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to pause indexing");
      throw new Error(`Failed to pause indexing: ${errorMessage}`);
    }
    return response.json();
  }

  async resumeIndexing(): Promise<ApiMessageResponse> {
    const response = await fetch(`${this.baseUrl}/api/index/resume`, { method: 'POST' });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to resume indexing");
      throw new Error(`Failed to resume indexing: ${errorMessage}`);
    }
    return response.json();
  }

  async cancelIndexing(): Promise<ApiMessageResponse> {
    const response = await fetch(`${this.baseUrl}/api/index/cancel`, { method: 'POST' });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to cancel indexing");
      throw new Error(`Failed to cancel indexing: ${errorMessage}`);
    }
    return response.json();
  }

  async getIndexingStatus(): Promise<IndexingStatusResponse> {
    const response = await fetch(`${this.baseUrl}/api/index/status`);
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to fetch indexing status");
      throw new Error(errorMessage);
    }
    return response.json();
  }

  async getPhotoCritique(photoId: string, signal?: AbortSignal): Promise<CritiqueResponse> {
    const response = await fetch(`${this.baseUrl}/api/chat/critique`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photo_id: photoId }),
      signal
    });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to get photo critique");
      throw new Error(errorMessage);
    }
    return response.json();
  }

  async cancelCritique(photoId: string): Promise<CritiqueCancelResponse> {
    const response = await fetch(`${this.baseUrl}/api/chat/critique/cancel/${encodeURIComponent(photoId)}`, {
      method: 'POST'
    });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to cancel photo critique");
      throw new Error(errorMessage);
    }
    return response.json();
  }

  async getCritiques(sortBy?: 'recent' | 'overall_score' | 'iaa_score'): Promise<CritiqueItem[]> {
    const url = sortBy ? `${this.baseUrl}/api/chat/critiques?sort_by=${sortBy}` : `${this.baseUrl}/api/chat/critiques`;
    const response = await fetch(url);
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to fetch critiques");
      throw new Error(errorMessage);
    }
    return response.json();
  }

  async deleteCritique(photoId: string): Promise<CritiqueDeleteResponse> {
    const response = await fetch(`${this.baseUrl}/api/chat/critique/${encodeURIComponent(photoId)}`, {
      method: 'DELETE'
    });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to delete critique");
      throw new Error(errorMessage);
    }
    return response.json();
  }

  async getCritiqueSummary(photoIds?: string[]): Promise<CritiqueSummaryResponse> {
    const response = await fetch(`${this.baseUrl}/api/chat/critique-summary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photo_ids: photoIds || null })
    });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to generate critique summary");
      throw new Error(errorMessage);
    }
    return response.json();
  }

  async getCritiqueStatus(photoId: string, signal?: AbortSignal): Promise<CritiqueStatus> {
    const response = await fetch(
      `${this.baseUrl}/api/chat/critique/status/${encodeURIComponent(photoId)}`,
      ...(signal ? [{ signal }] : []),
    );
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to fetch critique status");
      throw new Error(errorMessage);
    }
    return response.json();
  }


  async reindexPhoto(id: string): Promise<PhotoDetail> {
    const response = await fetch(`${this.baseUrl}/api/photos/${id}/reindex`, {
      method: 'POST'
    });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to reindex photo");
      throw new Error(`Failed to reindex photo: ${errorMessage}`);
    }
    return response.json();
  }

  async toggleFavorite(id: string): Promise<{ id: string, is_favorite: boolean }> {
    const response = await fetch(`${this.baseUrl}/api/photos/${id}/favorite`, {
      method: 'POST'
    });
    if (!response.ok) {
      const errorMessage = await this.parseError(response, "Failed to toggle favorite");
      throw new Error(`Failed to toggle favorite: ${errorMessage}`);
    }
    return response.json();
  }

  getPhotoThumbnailUrl(id: string): string {
    return `${this.baseUrl}/api/photos/${id}/thumbnail`;
  }

  getPhotoOriginalUrl(id: string): string {
    return `${this.baseUrl}/api/photos/${id}/original`;
  }

  async getAnalyticsStats(): Promise<GearStats> {
    const response = await fetch(`${this.baseUrl}/api/analytics/stats`);
    if (!response.ok) throw new Error("Failed to fetch analytics stats");
    return response.json();
  }

  async getModelDownloadStatus(): Promise<ModelDownloadStatusResponse> {
    const response = await fetch(`${this.baseUrl}/api/system/models/status`);
    if (!response.ok) throw new Error("Failed to fetch model download status");
    return response.json();
  }

  async triggerModelDownload(): Promise<TriggerModelDownloadResponse> {
    const response = await fetch(`${this.baseUrl}/api/system/models/download`, {
      method: 'POST',
    });
    if (!response.ok) throw new Error("Failed to trigger model download");
    return response.json();
  }
}

export const api = new ApiClient();
