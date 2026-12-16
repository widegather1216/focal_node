import { useCallback, useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import { FolderList } from './sidebar/FolderList';
import { IndexingProgressCard } from './sidebar/IndexingProgressCard';
import { SidebarFolderActions } from './sidebar/SidebarFolderActions';
import { SidebarSearchControls } from './sidebar/SidebarSearchControls';
import { SidebarViewTabs } from './sidebar/SidebarViewTabs';

interface SidebarProps {
  onSelectFolder: (folderPath: string | null) => void;
  selectedFolder: string | null;
}

export function Sidebar({ onSelectFolder, selectedFolder }: SidebarProps) {
  const {
    apiPort,
    activeTab,
    setActiveTab,
    isIndexing,
    indexingState,
    indexingProgress,
    indexingError,
    searchQuery,
    setSearchQuery,
    searchFilters,
    setSearchFilters,
    folders,
    folderError,
    clearFolderError,
    fetchFolders,
    removeFolder,
    dismissIndexingError,
    removeGeneratingCritiquePhotoId,
    setActiveCritiqueJob,
  } = useAppStore(
    useShallow((state) => ({
      apiPort: state.apiPort,
      activeTab: state.activeTab,
      setActiveTab: state.setActiveTab,
      isIndexing: state.isIndexing,
      indexingState: state.indexingState,
      indexingProgress: state.indexingProgress,
      indexingError: state.indexingError,
      searchQuery: state.searchQuery,
      setSearchQuery: state.setSearchQuery,
      searchFilters: state.searchFilters,
      setSearchFilters: state.setSearchFilters,
      folders: state.folders,
      folderError: state.folderError,
      clearFolderError: state.clearFolderError,
      fetchFolders: state.fetchFolders,
      removeFolder: state.removeFolder,
      dismissIndexingError: state.dismissIndexingError,
      removeGeneratingCritiquePhotoId: state.removeGeneratingCritiquePhotoId,
      setActiveCritiqueJob: state.setActiveCritiqueJob,
    })),
  );

  const handleGetActiveCritiqueJob = useCallback(
    () => useAppStore.getState().activeCritiqueJob,
    [],
  );

  const handleCleanupCritiquePhotoIds = useCallback(
    (photoIds: readonly string[]) => {
      const currentJob = useAppStore.getState().activeCritiqueJob;
      photoIds.forEach((photoId) => removeGeneratingCritiquePhotoId(photoId));
      if (currentJob && photoIds.includes(currentJob.photoId)) {
        setActiveCritiqueJob(null);
      }
    },
    [removeGeneratingCritiquePhotoId, setActiveCritiqueJob],
  );

  useEffect(() => {
    if (apiPort) {
      fetchFolders();
    }
  }, [apiPort, fetchFolders]);

  return (
    <aside
      className="sidebar"
      style={{
        width: '260px',
        height: '100vh',
        backgroundColor: 'var(--bg-surface)',
        borderRight: '1px solid var(--border-subtle)',
        display: 'flex',
        flexDirection: 'column',
        padding: '16px 12px',
        boxSizing: 'border-box',
        userSelect: 'none',
      }}
    >
      <div style={{ padding: '0 4px', marginBottom: '14px' }}>
        <SidebarViewTabs activeTab={activeTab} onSelectTab={setActiveTab} />

        <SidebarSearchControls
          searchQuery={searchQuery}
          searchFilters={searchFilters}
          onSearchQueryChange={setSearchQuery}
          onSearchFiltersChange={setSearchFilters}
        />

        <SidebarFolderActions />
      </div>

      <FolderList
        folders={folders}
        folderError={folderError}
        selectedFolder={selectedFolder}
        apiPort={apiPort}
        isIndexing={isIndexing}
        onSelectFolder={onSelectFolder}
        setActiveTab={setActiveTab}
        removeFolder={removeFolder}
        onRetryFetchFolders={fetchFolders}
        onDismissFolderError={clearFolderError}
        getActiveCritiqueJob={handleGetActiveCritiqueJob}
        onCleanupCritiquePhotoIds={handleCleanupCritiquePhotoIds}
      />

      <IndexingProgressCard
        isIndexing={isIndexing}
        indexingState={indexingState}
        indexingProgress={indexingProgress}
        indexingError={indexingError}
        onDismissError={dismissIndexingError}
      />
    </aside>
  );
}
