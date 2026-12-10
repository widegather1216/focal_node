import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Camera, Focus, Aperture, Clock, Zap } from 'lucide-react';
import { PhotoDetail } from '../../types/photo';
import {
  formatAperture,
  formatFocalLength,
  formatIso,
  formatShutterSpeed,
  roundPositiveFocalLength,
} from '../../utils/exif';

interface ExifHudItemProps {
  icon: React.ReactNode;
  label: string;
}

const ExifHudItem: React.FC<ExifHudItemProps> = ({ icon, label }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
    {icon}
    <span>{label}</span>
  </div>
);

interface FullscreenMetadataOverlayProps {
  photo: PhotoDetail | null | undefined;
  isVisible: boolean;
}

export const FullscreenMetadataOverlay: React.FC<FullscreenMetadataOverlayProps> = ({ photo, isVisible }) => {
  const metadata = isVisible && photo?.metadata ? photo.metadata : null;
  const primaryFocalLength = roundPositiveFocalLength(metadata?.focal_length);
  const equivalentFocalLength = roundPositiveFocalLength(metadata?.focal_length_35mm);
  const focalLabel = formatFocalLength(primaryFocalLength);
  const equivalentFocalLabel =
    primaryFocalLength !== null &&
    equivalentFocalLength !== null &&
    equivalentFocalLength !== primaryFocalLength
      ? formatFocalLength(equivalentFocalLength)
      : '';
  const apertureLabel = formatAperture(metadata?.f_number);
  const shutterLabel = formatShutterSpeed(metadata?.shutter_speed);
  const isoLabel = formatIso(metadata?.iso);

  return (
    <AnimatePresence>
      {metadata && (
        <motion.div
          key="fullscreen-metadata-overlay"
          initial={{ y: 50, opacity: 0, x: '-50%' }}
          animate={{ y: 0, opacity: 1, x: '-50%' }}
          exit={{ y: 50, opacity: 0, x: '-50%' }}
          transition={{ duration: 0.18 }}
          style={{
            position: 'absolute',
            bottom: '24px',
            left: '50%',
            backgroundColor: 'var(--bg-glass-surface)',
            backdropFilter: 'blur(16px)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '8px',
            padding: '10px 18px',
            display: 'flex',
            alignItems: 'center',
            gap: '16px',
            boxShadow: 'var(--shadow-overlay)',
            maxWidth: '92%',
            zIndex: 110,
            userSelect: 'none'
          }}
        >
          {/* Camera */}
          {metadata.camera_model && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-primary)' }}>
              <Camera size={13} color="var(--text-muted)" />
              <span style={{ fontWeight: 600 }}>{metadata.camera_model}</span>
            </div>
          )}

          {/* Lens */}
          {metadata.lens_model && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-primary)' }}>
              <Focus size={13} color="var(--text-muted)" />
              <span style={{ fontWeight: 500 }}>{metadata.lens_model}</span>
            </div>
          )}

          {/* Divider */}
          <div style={{ width: '1px', height: '14px', backgroundColor: 'var(--border-subtle)' }} />

          {/* Hardware EXIF HUD (Monospace Numbers) */}
          <div className="font-mono" style={{ display: 'flex', alignItems: 'center', gap: '14px', fontSize: '12px', color: 'var(--text-secondary)' }}>
            {focalLabel && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span>{focalLabel}</span>
                {equivalentFocalLabel && (
                  <span style={{ color: 'var(--text-muted)', fontSize: '10px' }}>
                    ({equivalentFocalLabel} eq)
                  </span>
                )}
              </div>
            )}

            {apertureLabel && (
              <ExifHudItem
                icon={<Aperture size={12} color="var(--text-muted)" />}
                label={apertureLabel}
              />
            )}

            {shutterLabel && (
              <ExifHudItem
                icon={<Clock size={12} color="var(--text-muted)" />}
                label={shutterLabel}
              />
            )}

            {isoLabel && (
              <ExifHudItem
                icon={<Zap size={12} color="var(--text-muted)" />}
                label={isoLabel}
              />
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
