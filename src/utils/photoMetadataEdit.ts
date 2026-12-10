export interface MetadataSaveDeps {
  targetId: string | null;
  caption: string;
  tags: string[];
  saveMetadata: (payload: { photoId: string; caption: string; tags: string[] }) => Promise<unknown>;
  isMounted: () => boolean;
  getSelectedPhotoId: () => string | null;
  onStart: (targetId: string) => void;
  onSuccessActive: () => void;
  onError: (targetId: string, errorMessage: string) => void;
}

export interface PhotoActionDeps {
  targetId: string | null;
  runAction: () => Promise<unknown>;
  actionPrefix: string;
  defaultErrorMessage: string;
  logContext: string;
  isMounted: () => boolean;
  onStart: (targetId: string) => void;
  onError: (targetId: string, errorMessage: string) => void;
}

export function setPhotoErrorById(
  currentErrors: Readonly<Record<string, string>>,
  photoId: string,
  errorMessage: string,
): Record<string, string> {
  if (currentErrors[photoId] === errorMessage) {
    return currentErrors as Record<string, string>;
  }
  return { ...currentErrors, [photoId]: errorMessage };
}

export function clearPhotoErrorById(
  currentErrors: Readonly<Record<string, string>>,
  photoId: string,
): Record<string, string> {
  if (!Object.prototype.hasOwnProperty.call(currentErrors, photoId)) {
    return currentErrors as Record<string, string>;
  }
  const nextErrors: Record<string, string> = { ...currentErrors };
  delete nextErrors[photoId];
  return nextErrors;
}

export function formatPhotoErrorMessage(
  actionPrefix: string,
  defaultMessage: string,
  caughtError: unknown,
): string {
  if (!(caughtError instanceof Error)) {
    return defaultMessage;
  }
  const trimmedMessage = caughtError.message.trim();
  if (!trimmedMessage) {
    return defaultMessage;
  }
  return trimmedMessage.startsWith(actionPrefix)
    ? trimmedMessage
    : `${actionPrefix}: ${trimmedMessage}`;
}

export async function executePhotoMetadataSave(deps: MetadataSaveDeps): Promise<boolean> {
  const { targetId, caption, tags } = deps;
  if (!targetId) {
    return false;
  }

  deps.onStart(targetId);
  try {
    await deps.saveMetadata({ photoId: targetId, caption, tags });
    // Guard against unmounted hook or photo selection switch while save was in flight.
    if (deps.isMounted() && deps.getSelectedPhotoId() === targetId) {
      deps.onSuccessActive();
    }
    return true;
  } catch (caughtError: unknown) {
    console.error('Failed to save metadata:', caughtError);
    if (deps.isMounted()) {
      const errorMessage = formatPhotoErrorMessage(
        '메타데이터 저장 실패',
        '메타데이터 저장 중 오류가 발생했습니다.',
        caughtError,
      );
      deps.onError(targetId, errorMessage);
    }
    return false;
  }
}

export async function executePhotoDetailAction(deps: PhotoActionDeps): Promise<boolean> {
  const { targetId } = deps;
  if (!targetId) {
    return false;
  }

  deps.onStart(targetId);
  try {
    await deps.runAction();
    return true;
  } catch (caughtError: unknown) {
    console.error(`${deps.logContext}:`, caughtError);
    if (deps.isMounted()) {
      const errorMessage = formatPhotoErrorMessage(
        deps.actionPrefix,
        deps.defaultErrorMessage,
        caughtError,
      );
      deps.onError(targetId, errorMessage);
    }
    return false;
  }
}
