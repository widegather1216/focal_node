import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface FullscreenNavigationProps {
  isVisible: boolean;
  onPrevPhoto: () => void;
  onNextPhoto: () => void;
}

const navButtonBaseStyle: React.CSSProperties = {
  position: 'absolute',
  top: '50%',
  transform: 'translateY(-50%)',
  background: 'var(--bg-glass-nav)',
  backdropFilter: 'blur(8px)',
  border: '1px solid var(--border-glass)',
  color: 'var(--text-primary)',
  borderRadius: '50%',
  padding: '14px',
  cursor: 'pointer',
  zIndex: 130,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  boxShadow: 'var(--shadow-nav)',
  transition: 'opacity 0.2s, background-color 0.2s',
};

interface FullscreenNavButtonProps {
  edgeOffset: 'left' | 'right';
  slideOffsetX: number;
  title: string;
  onNavigate: () => void;
  children: React.ReactNode;
}

const FullscreenNavButton: React.FC<FullscreenNavButtonProps> = ({
  edgeOffset,
  slideOffsetX,
  title,
  onNavigate,
  children,
}) => (
  <motion.button
    initial={{ opacity: 0, x: slideOffsetX }}
    animate={{ opacity: 0.8, x: 0 }}
    exit={{ opacity: 0, x: slideOffsetX }}
    whileHover={{ scale: 1.15, opacity: 1, backgroundColor: 'var(--bg-glass-nav-hover)' }}
    whileTap={{ scale: 0.9 }}
    onClick={(event) => {
      event.stopPropagation();
      onNavigate();
    }}
    style={{ ...navButtonBaseStyle, [edgeOffset]: '24px' }}
    title={title}
  >
    {children}
  </motion.button>
);

export const FullscreenNavigation: React.FC<FullscreenNavigationProps> = ({
  isVisible,
  onPrevPhoto,
  onNextPhoto,
}) => {
  return (
    <AnimatePresence>
      {isVisible && (
        <>
          <FullscreenNavButton
            edgeOffset="left"
            slideOffsetX={-20}
            title="이전 사진 (←)"
            onNavigate={onPrevPhoto}
          >
            <ChevronLeft size={24} />
          </FullscreenNavButton>

          <FullscreenNavButton
            edgeOffset="right"
            slideOffsetX={20}
            title="다음 사진 (→)"
            onNavigate={onNextPhoto}
          >
            <ChevronRight size={24} />
          </FullscreenNavButton>
        </>
      )}
    </AnimatePresence>
  );
};
