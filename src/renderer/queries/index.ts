export { queryClient } from './client';
export { queryKeys } from './keys';
export { useScanCompleteInvalidator } from './scanCompleteInvalidator';
export { useLibraryReady } from './useLibraryReady';

// Tracks
export {
  useTracks,
  useTrack,
  useUpdateTrack,
  useUpdateTrackMetadata,
  useUpdateAlbumMetadata,
  useUpdatePlayCount,
  useDeleteTrack,
  getTracksSnapshot,
  type TracksData,
} from './tracks';

// Playlists
export {
  usePlaylists,
  usePlaylist,
  useSmartPlaylistTracks,
  useCreatePlaylist,
  useUpdatePlaylist,
  useDeletePlaylist,
  useAddTrackToPlaylist,
  useUpdatePlaylistSortPreference,
  getPlaylistsSnapshot,
} from './playlists';

// Settings
export {
  useSettings,
  useUpdateSettings,
  getSettingsSnapshot,
  saveSettings,
  setLibraryViewMode,
  DEFAULT_COLUMNS,
} from './settings';

// Library database backup / restore / reset. Rescans and imports run as
// background library tasks; see utils/libraryTasks.ts.
export {
  useBackupLibrary,
  useRestoreLibrary,
  useResetDatabase,
} from './library';

// Album art
export { useAlbumArt, useDownloadAlbumArt, useSetAlbumArt } from './albumArt';

// File system
export { useFileExists, useDeleteFile } from './fileSystem';

// Dialogs
export { useSelectDirectory, useSelectFiles } from './dialogs';

// App
export { useLogFilePath } from './app';
