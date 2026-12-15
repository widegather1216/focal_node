import React from 'react';
import { motion } from 'framer-motion';
import { Folder, Trash2, Library, AlertCircle, RotateCcw, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useAppStore } from '../../store/useAppStore';
import { executeFolderRemoval } from '../../utils/folderDeletion';

interface FolderItem {
  path: string;
}

interface FolderListProps {
  folders: FolderItem[];
  folderError?: string | null;
  selectedFolder: string | null;
  apiPort: number | null;
  isIndexing?: boolean;
  onSelectFolder: (path: string | null) => void;
  setActiveTab: (tab: 'gallery' | 'analytics' | 'critique') => void;
  removeFolder: (path: string) => Promise<string[] | void>;
  onRetryFetchFolders?: () => void;
  onDismissFolderError?: () => void;
}

export const FolderList: React.FC<FolderListProps> = ({
  folders,
  folderError = null,
  selectedFolder,
  apiPort,
  isIndexing = false,
  onSelectFolder,
  setActiveTab,
  removeFolder,
  onRetryFetchFolders,
  onDismissFolderError,
}) => {
  const queryClient = useQueryClient();

  return (
    <div style={{ flex: 1, overflowY: 'auto', paddingRight: '2px' }}>
      <div style={{
        fontSize: '10px',
        fontWeight: 600,
        color: 'var(--text-muted)',
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
        padding: '0 8px 6px 8px',
        marginTop: '4px'
      }}>
        보관함 폴더
      </div>

      {folderError && (
        <div
          role="alert"
          style={{
            margin: '0 4px 8px 4px',
            padding: '8px 10px',
            borderRadius: '6px',
            backgroundColor: 'rgba(225, 29, 72, 0.1)',
            border: '1px solid rgba(225, 29, 72, 0.35)',
            color: '#fda4af',
            fontSize: '11px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '6px',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
            <AlertCircle size={13} style={{ flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={folderError}>
              {folderError}
            </span>
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            {onRetryFetchFolders && (
              <button
                type="button"
                onClick={onRetryFetchFolders}
                title="폴더 목록 다시 불러오기"
                style={{ background: 'none', border: 'none', color: '#fda4af', cursor: 'pointer', padding: '2px', display: 'flex', alignItems: 'center' }}
              >
                <RotateCcw size={12} />
              </button>
            )}
            {onDismissFolderError && (
              <button
                type="button"
                onClick={onDismissFolderError}
                title="닫기"
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px', display: 'flex', alignItems: 'center' }}
              >
                <X size={12} />
              </button>
            )}
          </span>
        </div>
      )}

      {/* All Photos Root Item */}
      <motion.div 
        onClick={() => {
          setActiveTab('gallery');
          onSelectFolder(null);
        }}
        whileHover={{ 
          backgroundColor: selectedFolder === null ? 'var(--bg-elevated)' : 'var(--bg-hover)',
          color: 'var(--text-primary)'
        }}
        whileTap={{ scale: 0.98 }}
        transition={{ type: "spring", stiffness: 400, damping: 20 }}
        style={{
          padding: '7px 10px',
          borderRadius: '6px',
          cursor: 'pointer',
          backgroundColor: selectedFolder === null ? 'var(--bg-elevated)' : 'transparent',
          borderLeft: selectedFolder === null ? '2px solid var(--accent-focal)' : '2px solid transparent',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          color: selectedFolder === null ? 'var(--text-primary)' : 'var(--text-secondary)',
          transition: 'background-color 0.15s ease'
        }}
      >
        <Library size={14} color={selectedFolder === null ? 'var(--text-primary)' : 'var(--text-muted)'} style={{ flexShrink: 0 }} />
        <span style={{ fontSize: '13px', fontWeight: selectedFolder === null ? 500 : 400, whiteSpace: 'nowrap' }}>모든 사진</span>
      </motion.div>
      
      {/* Individual Indexed Folders */}
      {folders.map(folder => {
        const isSelected = selectedFolder === folder.path;
        const folderName = folder.path.split('/').filter(Boolean).pop() || folder.path;

        return (
          <motion.div 
            key={folder.path}
            whileHover={{ 
              backgroundColor: isSelected ? 'var(--bg-elevated)' : 'var(--bg-hover)' 
            }}
            transition={{ type: "spring", stiffness: 400, damping: 20 }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '6px 10px',
              borderRadius: '6px',
              backgroundColor: isSelected ? 'var(--bg-elevated)' : 'transparent',
              borderLeft: isSelected ? '2px solid var(--accent-focal)' : '2px solid transparent',
              marginTop: '2px',
              transition: 'background-color 0.15s ease'
            }}
          >
            <motion.div 
              onClick={() => {
                setActiveTab('gallery');
                onSelectFolder(folder.path);
              }}
              whileTap={{ scale: 0.98 }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                cursor: 'pointer',
                overflow: 'hidden',
                flex: 1
              }}
              title={folder.path}
            >
              <Folder size={14} color={isSelected ? 'var(--text-primary)' : 'var(--text-muted)'} style={{ flexShrink: 0 }} />
              <span style={{ fontSize: '13px', fontWeight: isSelected ? 500 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {folderName}
              </span>
            </motion.div>
            
            <motion.button
              disabled={isIndexing}
              onClick={async (e) => {
                e.stopPropagation();
                if (!apiPort || isIndexing) {
                  return;
                }
                if (!confirm(`폴더 "${folderName}" 및 관련 인덱스를 삭제하시겠습니까?`)) {
                  return;
                }
                try {
                  await executeFolderRemoval({
                    folderPath: folder.path,
                    selectedFolder,
                    removeFolder,
                    queryClient,
                    onSelectFolder,
                    getActiveCritiqueJob: () => useAppStore.getState().activeCritiqueJob,
                    onCleanupCritiquePhotoIds: (photoIds) => {
                      const storeState = useAppStore.getState();
                      photoIds.forEach((photoId) => storeState.removeGeneratingCritiquePhotoId(photoId));
                      if (
                        storeState.activeCritiqueJob &&
                        photoIds.includes(storeState.activeCritiqueJob.photoId)
                      ) {
                        storeState.setActiveCritiqueJob(null);
                      }
                    },
                  });
                } catch (err) {
                  const message = err instanceof Error ? err.message : '폴더 삭제에 실패했습니다.';
                  alert(`폴더 삭제 실패: ${message}`);
                }
              }}
              whileHover={isIndexing ? {} : { scale: 1.1, color: 'var(--accent-focal)' }}
              whileTap={isIndexing ? {} : { scale: 0.9 }}
              transition={{ type: "spring", stiffness: 500, damping: 15 }}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: isIndexing ? 'not-allowed' : 'pointer',
                opacity: isIndexing ? 0.4 : 1,
                padding: '3px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              title={isIndexing ? '인덱싱 중에는 폴더를 삭제할 수 없습니다' : '폴더 제외'}
            >
              <Trash2 size={13} />
            </motion.button>
          </motion.div>
        );
      })}
    </div>
  );
};
