import type { QueryClient } from '@tanstack/react-query';
import { resolveAdjacentPhotoId, type WorkspaceTab } from './activePhotoList.ts';

export interface KeyboardTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
}

export interface BlockingOverlayState {
  critiqueDocumentPhotoId: string | null;
  isDownloadingModel?: boolean;
  hasOpenModalDialog?: boolean;
}

export interface DetailKeyboardContext extends BlockingOverlayState {
  selectedPhotoId: string | null;
  isFullscreenOpen: boolean;
  editing: boolean;
  activeTab: WorkspaceTab;
  queryClient: QueryClient;
}

export interface DetailKeyboardEventLike {
  key: string;
  defaultPrevented?: boolean;
  target: KeyboardTargetLike | null;
}

export type DetailKeyboardAction =
  | { type: 'ignore' }
  | { type: 'close' }
  | { type: 'select'; photoId: string };

export interface DetailKeyboardDispatchState extends BlockingOverlayState {
  selectedPhotoId: string | null;
  isFullscreenOpen: boolean;
  activeTab: WorkspaceTab;
  setSelectedPhotoId: (id: string | null) => void;
}

/**
 * Returns true when the keyboard event target is an editable form element or contentEditable node.
 */
export function isEditableKeyboardTarget(target: KeyboardTargetLike | null): boolean {
  if (!target) return false;
  const tagName = target.tagName?.toUpperCase();
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true;
  }
  return Boolean(target.isContentEditable);
}

/**
 * Returns true when an upper modal overlay (such as CritiqueDocumentModal, ModelDownloadModal,
 * or an aria-modal dialog) owns keyboard focus above DetailPanel or FullscreenViewer.
 */
export function hasBlockingPhotoOverlay(state: BlockingOverlayState): boolean {
  return (
    state.critiqueDocumentPhotoId !== null ||
    Boolean(state.isDownloadingModel) ||
    Boolean(state.hasOpenModalDialog)
  );
}

/**
 * Checks whether an open modal dialog element is currently mounted in the DOM.
 */
export function hasDomModalDialogOpen(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.querySelector('[role="dialog"][aria-modal="true"]') !== null
  );
}

/**
 * Determines whether DetailPanel's global keydown listener should handle the keyboard event.
 */
export function canHandlePhotoDetailKeyboardEvent(
  event: DetailKeyboardEventLike,
  context: Omit<DetailKeyboardContext, 'activeTab' | 'queryClient'>,
): boolean {
  if (!context.selectedPhotoId || context.isFullscreenOpen || context.editing) {
    return false;
  }
  if (event.defaultPrevented || hasBlockingPhotoOverlay(context)) {
    return false;
  }
  return !isEditableKeyboardTarget(event.target);
}

/**
 * Resolves the DetailPanel keyboard action (close, adjacent photo select, or ignore).
 */
export function resolveDetailKeyboardAction(
  event: DetailKeyboardEventLike,
  context: DetailKeyboardContext,
): DetailKeyboardAction {
  if (!canHandlePhotoDetailKeyboardEvent(event, context) || !context.selectedPhotoId) {
    return { type: 'ignore' };
  }
  if (event.key === 'Escape') {
    return { type: 'close' };
  }
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
    return { type: 'ignore' };
  }
  const nextPhotoId = resolveAdjacentPhotoId(
    context.queryClient,
    context.selectedPhotoId,
    event.key,
    context.activeTab,
  );
  return nextPhotoId ? { type: 'select', photoId: nextPhotoId } : { type: 'ignore' };
}

/**
 * Resolves and dispatches a DetailPanel keyboard event against store selection state.
 */
export function dispatchDetailKeyboardEvent(
  event: DetailKeyboardEventLike,
  state: DetailKeyboardDispatchState,
  editing: boolean,
  queryClient: QueryClient,
): DetailKeyboardAction {
  const action = resolveDetailKeyboardAction(event, {
    selectedPhotoId: state.selectedPhotoId,
    isFullscreenOpen: state.isFullscreenOpen,
    critiqueDocumentPhotoId: state.critiqueDocumentPhotoId,
    isDownloadingModel: state.isDownloadingModel,
    hasOpenModalDialog: state.hasOpenModalDialog ?? hasDomModalDialogOpen(),
    editing,
    activeTab: state.activeTab,
    queryClient,
  });
  if (action.type === 'close') {
    state.setSelectedPhotoId(null);
  } else if (action.type === 'select') {
    state.setSelectedPhotoId(action.photoId);
  }
  return action;
}
