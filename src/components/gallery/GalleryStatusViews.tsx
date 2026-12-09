import { RefreshCw, SearchX } from 'lucide-react';
import { LoadingSpinner } from '../common/LoadingSpinner';

interface GalleryPendingViewProps {
  effectiveSearchQuery: string;
}

export function GalleryPendingView({ effectiveSearchQuery }: GalleryPendingViewProps) {
  let spinnerMessage = '사진 라이브러리를 불러오는 중...';
  if (effectiveSearchQuery) {
    spinnerMessage = effectiveSearchQuery.startsWith('similar:')
      ? '유사한 무드 사진을 찾는 중...'
      : `"${effectiveSearchQuery}" 시각 임베딩 분석 및 검색 중...`;
  }

  return (
    <div
      style={{
        padding: '20px',
        color: 'var(--text-primary)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        backgroundColor: 'var(--bg-canvas)',
      }}
    >
      <LoadingSpinner message={spinnerMessage} />
    </div>
  );
}

interface GalleryErrorViewProps {
  onRetry: () => void;
}

export function GalleryErrorView({ onRetry }: GalleryErrorViewProps) {
  return (
    <div
      style={{
        padding: '20px',
        color: 'var(--accent-focal)',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100%',
        backgroundColor: 'var(--bg-canvas)',
      }}
    >
      <span>사진 목록을 불러오는 도중 오류가 발생했습니다.</span>
      <button
        type="button"
        onClick={onRetry}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          color: 'var(--text-primary)',
          padding: '6px 14px',
          borderRadius: '8px',
          fontSize: '13px',
          cursor: 'pointer',
        }}
      >
        <RefreshCw size={14} />
        <span>다시 시도</span>
      </button>
    </div>
  );
}

export function GalleryEmptyView() {
  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        height: '100%',
        backgroundColor: 'var(--bg-canvas)',
        userSelect: 'none',
      }}
    >
      <div
        style={{
          width: '56px',
          height: '56px',
          borderRadius: '50%',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: '16px',
        }}
      >
        <SearchX size={24} color="var(--text-muted)" />
      </div>
      <h2 style={{ fontSize: '16px', marginBottom: '6px', color: 'var(--text-primary)', fontWeight: 600 }}>
        일치하는 사진이 없습니다
      </h2>
      <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
        자연어 검색어 또는 EXIF 필터 조건을 변경하거나, 새 사진 폴더를 추가해 보세요.
      </p>
    </div>
  );
}
