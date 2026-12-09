import { Loader2, RefreshCw } from 'lucide-react';
import { resolveGalleryLoaderState } from '../../utils/paginationGuard';

interface GalleryLoaderRowProps {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  onRetryNextPage: () => void;
}

export function GalleryLoaderRow({
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  onRetryNextPage,
}: GalleryLoaderRowProps) {
  const loaderState = resolveGalleryLoaderState({
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  });

  if (loaderState === 'hidden') {
    return null;
  }

  if (loaderState === 'error') {
    return (
      <div
        style={{
          width: '100%',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '10px',
          color: 'var(--text-secondary)',
          fontSize: '12px',
        }}
      >
        <span style={{ color: 'var(--accent-focal)' }}>
          추가 사진을 불러오지 못했습니다.
        </span>
        <button
          type="button"
          onClick={onRetryNextPage}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-primary)',
            padding: '4px 10px',
            borderRadius: '6px',
            fontSize: '12px',
            cursor: 'pointer',
          }}
        >
          <RefreshCw size={12} />
          <span>다시 시도</span>
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        width: '100%',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        gap: '8px',
        color: 'var(--text-secondary)',
        fontSize: '12px',
      }}
    >
      <Loader2 size={14} className="spin" color="var(--accent-focal)" />
      <span>추가 사진 불러오는 중...</span>
    </div>
  );
}
