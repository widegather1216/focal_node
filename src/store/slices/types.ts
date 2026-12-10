import type { StateCreator } from 'zustand';
import type { CritiqueSlice } from './critiqueSlice.ts';
import type { FolderSlice } from './folderSlice.ts';
import type { IndexingSlice } from './indexingSlice.ts';
import type { SearchSlice } from './searchSlice.ts';
import type { SelectionSlice } from './selectionSlice.ts';
import type { SystemSlice } from './systemSlice.ts';

export type AppState =
  & SystemSlice
  & IndexingSlice
  & SearchSlice
  & SelectionSlice
  & CritiqueSlice
  & FolderSlice;

export type AppSliceCreator<TSlice> = StateCreator<AppState, [], [], TSlice>;
