import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, ZoomOut, ZoomIn, RotateCcw, Eye, Info } from 'lucide-react';
import type { FullscreenFitMode } from '../../utils/fullscreenKeyboard';

const FIT_MODE_OPTIONS: ReadonlyArray<{ mode: FullscreenFitMode; label: string }> = [
  { mode: 'fit-height', label: '높이 맞춤' },
  { mode: 'contain', label: '전체 맞춤' },
];

const glassGroupStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  borderRadius: '10px',
  padding: '4px',
  flexShrink: 0,
};

interface ToolbarIconButtonProps {
  title: string;
  color: string;
  onClick: () => void;
  children: React.ReactNode;
}

const ToolbarIconButton: React.FC<ToolbarIconButtonProps> = ({
  title,
  color,
  onClick,
  children,
}) => (
  <button
    onClick={onClick}
    style={{
      background: 'none',
      border: 'none',
      color,
      padding: '6px',
      cursor: 'pointer',
      display: 'flex',
    }}
    title={title}
  >
    {children}
  </button>
);

interface FitModeButtonProps {
  label: string;
  isSelected: boolean;
  onClick: () => void;
}

const FitModeButton: React.FC<FitModeButtonProps> = ({ label, isSelected, onClick }) => (
  <button
    onClick={onClick}
    style={{
      background: isSelected ? 'var(--bg-elevated)' : 'none',
      border: 'none',
      color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
      padding: '6px 10px',
      borderRadius: '6px',
      fontSize: '12px',
      cursor: 'pointer',
      fontWeight: 500,
      whiteSpace: 'nowrap',
      flexShrink: 0,
    }}
    title={label}
  >
    {label}
  </button>
);

interface ToolbarGlassActionButtonProps {
  icon: React.ReactNode;
  label: string;
  title: string;
  isActive?: boolean;
  onClick: () => void;
}

const ToolbarGlassActionButton: React.FC<ToolbarGlassActionButtonProps> = ({
  icon,
  label,
  title,
  isActive = false,
  onClick,
}) => (
  <motion.button
    whileHover={{ scale: 1.05 }}
    whileTap={{ scale: 0.95 }}
    onClick={onClick}
    className="glass-button"
    style={{
      borderColor: isActive ? 'var(--accent-focal)' : undefined,
      color: isActive ? 'var(--accent-focal)' : undefined,
      padding: '8px 12px',
      fontSize: '12px',
      fontWeight: 500,
      whiteSpace: 'nowrap',
      flexShrink: 0,
    }}
    title={title}
  >
    {icon} {label}
  </motion.button>
);

interface FullscreenToolbarProps {
  fileName?: string;
  isVisible: boolean;
  scale: number;
  fitMode: FullscreenFitMode;
  showMetadata: boolean;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onResetZoom: () => void;
  onSelectFitMode: (mode: FullscreenFitMode) => void;
  onToggleZenMode: () => void;
  onToggleMetadata: () => void;
  onClose: () => void;
}

export const FullscreenToolbar: React.FC<FullscreenToolbarProps> = ({
  fileName,
  isVisible,
  scale,
  fitMode,
  showMetadata,
  onZoomOut,
  onZoomIn,
  onResetZoom,
  onSelectFitMode,
  onToggleZenMode,
  onToggleMetadata,
  onClose,
}) => {
  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ y: -50, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -50, opacity: 0 }}
          transition={{ duration: 0.2 }}
          style={{
            position: 'absolute',
            top: '20px',
            left: '20px',
            right: '20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            zIndex: 120,
            pointerEvents: 'none',
          }}
        >
          {/* File Title */}
          <div
            className="glass-panel"
            style={{
              padding: '8px 16px',
              borderRadius: '10px',
              color: 'var(--text-primary)',
              fontSize: '14px',
              fontWeight: 500,
              maxWidth: '300px',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              pointerEvents: 'auto',
            }}
          >
            {fileName || '사진 뷰어'}
          </div>

          {/* Toolbar Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', pointerEvents: 'auto' }}>
            {/* Zoom Controls */}
            <div className="glass-panel" style={glassGroupStyle}>
              <ToolbarIconButton title="축소 (-)" color="var(--text-secondary)" onClick={onZoomOut}>
                <ZoomOut size={16} />
              </ToolbarIconButton>
              <span
                style={{
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  minWidth: '45px',
                  textAlign: 'center',
                  fontWeight: 600,
                }}
              >
                {Math.round(scale * 100)}%
              </span>
              <ToolbarIconButton title="확대 (+)" color="var(--text-secondary)" onClick={onZoomIn}>
                <ZoomIn size={16} />
              </ToolbarIconButton>
              <ToolbarIconButton
                title="100% 원본 비율 (0)"
                color={scale !== 1 ? 'var(--accent-focal-hover)' : 'var(--text-muted)'}
                onClick={onResetZoom}
              >
                <RotateCcw size={15} />
              </ToolbarIconButton>
            </div>

            {/* Fit Mode Switcher */}
            <div className="glass-panel" style={glassGroupStyle}>
              {FIT_MODE_OPTIONS.map((option) => (
                <FitModeButton
                  key={option.mode}
                  label={option.label}
                  isSelected={fitMode === option.mode}
                  onClick={() => onSelectFitMode(option.mode)}
                />
              ))}
            </div>

            <ToolbarGlassActionButton
              icon={<Eye size={15} style={{ flexShrink: 0 }} />}
              label="몰입 모드"
              title="몰입 모드 (F)"
              onClick={onToggleZenMode}
            />

            <ToolbarGlassActionButton
              icon={<Info size={15} style={{ flexShrink: 0 }} />}
              label="EXIF 오버레이"
              title="메타데이터 오버레이 토글 (I)"
              isActive={showMetadata}
              onClick={onToggleMetadata}
            />

            {/* Close Button */}
            <motion.button
              whileHover={{ scale: 1.1, backgroundColor: 'var(--status-danger)', color: 'var(--text-primary)' }}
              whileTap={{ scale: 0.9 }}
              onClick={onClose}
              style={{
                background: 'var(--bg-elevated)',
                border: 'none',
                color: 'var(--text-primary)',
                borderRadius: '50%',
                padding: '8px',
                cursor: 'pointer',
                display: 'flex',
                marginLeft: '8px',
                transition: 'all 0.15s ease',
              }}
              title="닫기 (Esc)"
            >
              <X size={20} />
            </motion.button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
