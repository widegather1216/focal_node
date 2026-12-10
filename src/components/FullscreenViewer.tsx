import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { usePhotoDetailQuery } from '../hooks/usePhotoDetailQuery';
import { useFullscreenControls } from '../hooks/useFullscreenControls';
import { FullscreenMetadataOverlay } from './fullscreen/FullscreenMetadataOverlay';
import { FullscreenToolbar } from './fullscreen/FullscreenToolbar';
import { FullscreenNavigation } from './fullscreen/FullscreenNavigation';
import { api } from '../services/api';
import {
  clampFullscreenScale,
  KEY_FULLSCREEN_ZOOM_STEP,
  shouldInterceptFullscreenWheel,
  WHEEL_FULLSCREEN_ZOOM_STEP,
  type FullscreenFitMode,
} from '../utils/fullscreenKeyboard';

function getFitModeImageStyle(fitMode: FullscreenFitMode): React.CSSProperties {
  return {
    height: fitMode === 'fit-height' ? '100vh' : 'auto',
    width: 'auto',
    maxHeight: fitMode === 'fit-height' ? '100vh' : '92vh',
    maxWidth: fitMode === 'contain' ? '92vw' : 'none',
    objectFit: 'contain',
  };
}

export function FullscreenViewer() {
  const {
    isFullscreenOpen,
    fullscreenPhotoId,
    scale,
    setScale,
    showMetadata,
    setShowMetadata,
    imgError,
    setImgError,
    fitMode,
    setFitMode,
    isZenMode,
    closeFullscreen,
    handlePrevPhoto,
    handleNextPhoto,
    toggleZenMode,
  } = useFullscreenControls();

  const [viewportElement, setViewportElement] = useState<HTMLDivElement | null>(null);
  const scaleRef = useRef(scale);
  const [isFullLoaded, setIsFullLoaded] = useState(false);
  const { data: photo } = usePhotoDetailQuery(fullscreenPhotoId);

  useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);

  useEffect(() => {
    setIsFullLoaded(false);
  }, [fullscreenPhotoId]);

  useEffect(() => {
    if (!viewportElement) return;

    // Register a non-passive listener because React synthetic onWheel defaults to passive and ignores preventDefault().
    const handleNativeWheel = (event: WheelEvent) => {
      if (!shouldInterceptFullscreenWheel(scaleRef.current, event)) return;
      event.preventDefault();
      if (event.deltaY === 0) return;
      const zoomDelta = event.deltaY < 0 ? WHEEL_FULLSCREEN_ZOOM_STEP : -WHEEL_FULLSCREEN_ZOOM_STEP;
      setScale((prev) => clampFullscreenScale(prev + zoomDelta));
    };

    viewportElement.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => viewportElement.removeEventListener('wheel', handleNativeWheel);
  }, [setScale, viewportElement]);

  const isViewerVisible = Boolean(isFullscreenOpen && fullscreenPhotoId);
  const thumbUrl = fullscreenPhotoId ? api.getPhotoThumbnailUrl(fullscreenPhotoId) : '';
  const originalUrl = fullscreenPhotoId ? `${api.getPhotoOriginalUrl(fullscreenPhotoId)}?raw=true` : '';
  const imageUrl = imgError ? thumbUrl : originalUrl;
  const fitImageStyle = getFitModeImageStyle(fitMode);

  return (
    <AnimatePresence>
      {isViewerVisible && fullscreenPhotoId && (
        <motion.div
          key="fullscreen-viewer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'var(--bg-backdrop)',
            zIndex: 100,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            userSelect: 'none',
          }}
        >
          <FullscreenToolbar
            fileName={photo?.file_name}
            isVisible={!isZenMode}
            scale={scale}
            fitMode={fitMode}
            showMetadata={showMetadata}
            onZoomOut={() => setScale((prev) => clampFullscreenScale(prev - KEY_FULLSCREEN_ZOOM_STEP))}
            onZoomIn={() => setScale((prev) => clampFullscreenScale(prev + KEY_FULLSCREEN_ZOOM_STEP))}
            onResetZoom={() => setScale(1)}
            onSelectFitMode={(mode) => setFitMode(mode)}
            onToggleZenMode={toggleZenMode}
            onToggleMetadata={() => setShowMetadata((prev) => !prev)}
            onClose={closeFullscreen}
          />

          <FullscreenNavigation
            isVisible={!isZenMode}
            onPrevPhoto={handlePrevPhoto}
            onNextPhoto={handleNextPhoto}
          />

          {/* Main Image Container */}
          <div
            ref={setViewportElement}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              cursor: isZenMode ? 'pointer' : scale > 1 ? 'grab' : 'default',
            }}
            onClick={toggleZenMode}
          >
            <motion.div
              key={fullscreenPhotoId}
              drag={scale > 1}
              dragConstraints={{
                left: -window.innerWidth * (scale - 0.8),
                right: window.innerWidth * (scale - 0.8),
                top: -window.innerHeight * (scale - 0.8),
                bottom: window.innerHeight * (scale - 0.8),
              }}
              dragMomentum={false}
              dragElastic={0}
              onPointerDown={(event) => {
                if (scale > 1) {
                  event.stopPropagation();
                }
              }}
              animate={{
                scale,
                x: scale === 1 ? 0 : undefined,
                y: scale === 1 ? 0 : undefined,
              }}
              transition={scale === 1 ? { type: 'spring', stiffness: 300, damping: 30 } : { duration: 0 }}
              style={{
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                width: '100%',
                height: '100%',
                touchAction: 'none',
                position: 'relative',
              }}
            >
              {/* Thumbnail Placeholder while Full Res is loading */}
              {!isFullLoaded && !imgError && (
                <img
                  src={thumbUrl}
                  alt="미리보기"
                  style={{
                    ...fitImageStyle,
                    position: 'absolute',
                    filter: 'blur(8px)',
                    opacity: 0.8,
                    pointerEvents: 'none',
                  }}
                />
              )}

              {/* Full-resolution Image */}
              <img
                src={imageUrl}
                alt={photo?.file_name || '원본 사진'}
                draggable={false}
                onDragStart={(event) => event.preventDefault()}
                onLoad={() => setIsFullLoaded(true)}
                onError={() => {
                  setImgError(true);
                  setIsFullLoaded(true);
                }}
                onDoubleClick={() => setScale((prev) => (prev === 1 ? 2 : 1))}
                style={{
                  ...fitImageStyle,
                  display: 'block',
                  userSelect: 'none',
                  WebkitUserSelect: 'none',
                  boxShadow: 'var(--shadow-viewer)',
                  position: 'relative',
                  zIndex: 2,
                }}
              />

              {/* Decoding RAW spinner badge */}
              {!isFullLoaded && !imgError && (
                <div
                  style={{
                    position: 'absolute',
                    bottom: '24px',
                    right: '24px',
                    background: 'var(--bg-scrim-strong)',
                    backdropFilter: 'blur(8px)',
                    padding: '6px 12px',
                    borderRadius: '20px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    color: 'var(--text-primary)',
                    fontSize: '12px',
                    zIndex: 10,
                    border: '1px solid var(--border-default)',
                  }}
                >
                  <Loader2 size={13} className="spin" color="var(--accent-focal)" style={{ flexShrink: 0 }} />
                  <span style={{ whiteSpace: 'nowrap' }}>고해상도 디코딩 중...</span>
                </div>
              )}
            </motion.div>
          </div>

          {/* Bottom Floating Metadata Overlay */}
          <FullscreenMetadataOverlay photo={photo} isVisible={!isZenMode && showMetadata} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
