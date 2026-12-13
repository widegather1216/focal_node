import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface CritiqueErrorBannerProps {
  message: string;
  onDismiss?: () => void;
}

export const CritiqueErrorBanner: React.FC<CritiqueErrorBannerProps> = ({
  message,
  onDismiss,
}) => {
  return (
    <div
      role="alert"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        padding: '8px 10px',
        marginBottom: '10px',
        borderRadius: '6px',
        border: '1px solid var(--status-danger-border)',
        backgroundColor: 'var(--status-danger-subtle)',
        color: 'var(--status-danger-text)',
        fontSize: '11.5px',
        lineHeight: 1.4,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
        <AlertTriangle size={13} color="var(--status-danger)" style={{ flexShrink: 0 }} />
        <span style={{ wordBreak: 'break-word' }}>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          title="오류 닫기"
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--status-danger-text)',
            cursor: 'pointer',
            padding: '2px',
            display: 'flex',
            alignItems: 'center',
            flexShrink: 0,
          }}
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
};
