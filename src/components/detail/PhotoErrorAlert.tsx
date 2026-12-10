import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface PhotoErrorAlertProps {
  message: string;
  onDismiss?: () => void;
}

export const PhotoErrorAlert: React.FC<PhotoErrorAlertProps> = ({ message, onDismiss }) => (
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
      border: '1px solid rgba(225, 29, 72, 0.4)',
      backgroundColor: 'rgba(225, 29, 72, 0.1)',
      color: '#fda4af',
      fontSize: '11.5px',
      lineHeight: 1.4,
    }}
  >
    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
      <AlertTriangle size={13} color="var(--accent-focal-hover)" style={{ flexShrink: 0 }} />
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
          color: '#fda4af',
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
