/**
 * IPC Types
 *
 * This file defines TypeScript types for Inter-Process Communication (IPC)
 * between the main Electron process and the renderer process.
 *
 * The contract is split into three maps:
 *   - `IPCRequests` / `IPCResponses` — invoke-shaped channels (request/response).
 *   - `IPCEventPayloads`             — main → renderer push channels (no response).
 *
 * Note on naming inconsistency: the backup-related channels use kebab-case
 * (`backup-library-error`/`-progress`, `menu-backup-library`)
 * instead of the `domain:method` colon convention used elsewhere. Renaming
 * is cosmetic only and would require lockstep main+renderer changes, so the
 * legacy names are preserved.
 */

import { Track, Playlist, Settings, MetadataToWrite } from './dbTypes';

/**
 * Playback state shared between the main player and the mini player.
 * Emitted from the renderer as `player:stateUpdate` and relayed to the
 * mini player renderer as `miniPlayer:stateChanged`.
 */
export interface PlayerPlaybackState {
  paused: boolean;
  duration: number;
  volume: number;
  position: number;
  repeatMode: 'off' | 'track' | 'all';
  shuffleMode: boolean;
  canGoNext: boolean;
}

/** A volume set from the mini player. */
export interface VolumeChange {
  volume: number;
  /** False for the steps of a drag, which are heard but not saved. */
  final: boolean;
}

/** A task and what it needs to run, or to be run again. */
export type LibraryTaskRequest =
  | { kind: 'scan' }
  | { kind: 'import' }
  /** Switch the library to a different music folder. */
  | { kind: 'folderChange'; newLibraryPath: string }
  | { kind: 'backup'; backupPath: string };

/** Long-running library operations. Only one runs at a time. */
export type LibraryTaskKind = LibraryTaskRequest['kind'];

/** Latest progress of the running library task. */
export interface LibraryTaskProgress {
  processed: number;
  /** 0 while the total isn't known yet (e.g. backup planning). */
  total: number;
  currentFile?: string;
  status?: string;
}

export type ActiveLibraryTask = LibraryTaskRequest & {
  startedAt: number;
  progress: LibraryTaskProgress | null;
};

/** A task whose run never finished (crash, force quit, quit mid-task). */
export type InterruptedLibraryTask = LibraryTaskRequest & {
  startedAt: number;
};

/** What a successful backup changed in the backup folder. */
export interface BackupSummary {
  copied: number;
  updated: number;
  moved: number;
  removed: number;
  /** Files not in the library that the user chose to keep. */
  keptExtra: number;
}

/** What a finished task did. */
export type LibraryTaskResult =
  | { kind: 'scan'; tracksAdded: number; tracksRemoved: number }
  | { kind: 'import'; tracksAdded: number }
  | {
      kind: 'folderChange';
      tracksAdded: number;
      tracksRemoved: number;
      /** Songs that kept their history. */
      tracksKept: number;
    }
  | { kind: 'backup'; backup: BackupSummary };

export type LibraryTaskEnded =
  | ({ outcome: 'success' } & LibraryTaskResult)
  | { outcome: 'error'; kind: LibraryTaskKind; message: string }
  /** Quit partway; offered again at the next launch. */
  | { outcome: 'stopped'; kind: LibraryTaskKind };

/** Set when the database file couldn't be opened at launch. */
export interface DatabaseRecovery {
  outcome: 'restoredFromBackup' | 'startedFresh';
  /** Where the unreadable file was moved; it is never deleted. */
  corruptCopyPath: string;
}

export interface LibraryTaskState {
  active: ActiveLibraryTask | null;
  interrupted: InterruptedLibraryTask | null;
  databaseRecovery: DatabaseRecovery | null;
}

export interface ScanCompletePayload {
  /** A folder change also changes the music folder setting. */
  kind: 'scan' | 'folderChange' | 'import';
  tracksAdded: number;
  tracksRemoved: number;
  error?: string;
}

/**
 * All available IPC channels for the application
 */
export type Channels =
  // Library operations
  | 'library:scan'
  | 'library:changeFolder'
  | 'library:openFolder'
  | 'library:import'
  | 'library:backup'
  | 'library:restore'
  | 'library:scanProgress'
  | 'library:scanComplete'
  | 'library:resetDatabase'
  | 'library:resetTracks'
  | 'library:getTaskState'
  | 'library:dismissInterruptedTask'
  | 'menu-backup-library'
  | 'backup-library-error'
  | 'backup-library-progress'

  // Track operations
  | 'tracks:getAll'
  | 'tracks:getById'
  | 'tracks:add'
  | 'tracks:update'
  | 'tracks:updateMetadata'
  | 'tracks:updateAlbumMetadata'
  | 'albumArt:setForTracks'
  | 'tracks:updatePlayCount'
  | 'tracks:delete'

  // Playlist operations
  | 'playlists:getAll'
  | 'playlists:getById'
  | 'playlists:create'
  | 'playlists:update'
  | 'playlists:delete'
  | 'playlists:getSmartTracks'

  // Settings operations
  | 'settings:get'
  | 'settings:update'

  // Dialog operations
  | 'dialog:select-directory'
  | 'dialog:select-files'

  // App operations
  | 'app:restart'
  | 'app:open-in-browser'
  | 'app:getLogFilePath'
  | 'app:settingsLoaded'

  // UI operations
  | 'ui:toggleSidebar'
  | 'ui:openSettings'
  | 'ui:find'

  // File system operations
  | 'fileSystem:fileExists'
  | 'fileSystem:showInFinder'
  | 'fileSystem:downloadAlbumArt'
  | 'fileSystem:deleteFile'

  // MiniPlayer operations
  | 'miniPlayer:open'
  | 'miniPlayer:close'
  | 'miniPlayer:requestState'
  | 'miniPlayer:playPause'
  | 'miniPlayer:nextTrack'
  | 'miniPlayer:previousTrack'
  | 'miniPlayer:seek'
  | 'miniPlayer:setVolume'
  | 'miniPlayer:toggleRepeat'
  | 'miniPlayer:toggleShuffle'
  | 'miniPlayer:trackChanged'
  | 'miniPlayer:stateChanged'
  | 'miniPlayer:positionChanged'
  | 'miniPlayer:albumArtChanged'

  // Player-MiniPlayer sync operations
  | 'player:stateUpdate'
  | 'player:trackUpdate'
  | 'player:positionUpdate'
  | 'player:pausePlayback'
  | 'player:resumePlayback'
  | 'player:seek'
  | 'player:setVolume'
  | 'player:toggleRepeat'
  | 'player:toggleShuffle'

  // Menu-driven playback shortcuts (separate from player:* which carries
  // miniPlayer commands; these come from the application menu / keyboard).
  | 'playback:playPause'
  | 'playback:next'
  | 'playback:previous'
  | 'playback:volumeUp'
  | 'playback:volumeDown'
  | 'playback:toggleRepeat'
  | 'playback:toggleShuffle'

  // Album Art operations
  | 'albumArt:get'

  // Migration operations
  | 'migration:start'
  | 'migration:progress'
  | 'migration:complete'

  // Window control operations
  | 'window:minimize'
  | 'window:maximize'
  | 'window:close'
  | 'window:toggleFullscreen'
  | 'window:isMaximized'
  | 'window:maximized';

/**
 * Album-level fields to change on every track of an album. A field that is
 * left out keeps whatever each track already has.
 */
export type AlbumMetadataChanges = Partial<
  Pick<MetadataToWrite, 'album' | 'albumArtist' | 'genre' | 'year'>
>;

/** Outcome of writing tags to several files. */
export interface TagWriteResult {
  canceled?: false;
  writtenCount: number;
  failures: Array<{ filePath: string; message: string }>;
}

/**
 * Request types for each IPC channel
 */
export interface IPCRequests {
  // Library operations
  'library:scan': { libraryPath: string };
  /** Switch the library to this folder, keeping matching songs' history. */
  'library:changeFolder': { libraryPath: string };
  'library:openFolder': void;
  'library:import': { files: string[] };
  'library:backup': { backupPath: string };
  'library:restore': { restorePath: string };
  'library:scanProgress': {
    processed: number;
    total: number;
    current: string;
  };
  'library:scanComplete': ScanCompletePayload;
  'library:resetDatabase': void;
  'library:resetTracks': void;
  'library:getTaskState': void;
  'library:dismissInterruptedTask': void;

  // Track operations
  'tracks:getAll': void;
  'tracks:getById': { id: string };
  'tracks:add': Omit<Track, 'id'>;
  'tracks:update': Track;
  'tracks:updateMetadata': {
    id: string;
    metadata: MetadataToWrite;
  };
  'tracks:updateAlbumMetadata': {
    trackIds: string[];
    metadata: AlbumMetadataChanges;
  };
  'albumArt:setForTracks': { trackIds: string[]; action: 'choose' | 'remove' };
  'tracks:updatePlayCount': { id: string; date: string };
  'tracks:delete': { id: string };

  // Playlist operations
  'playlists:getAll': void;
  'playlists:getById': { id: string };
  'playlists:create': Omit<Playlist, 'id'>;
  'playlists:update': Playlist;
  'playlists:delete': { id: string };
  'playlists:getSmartTracks': { ruleSet: Playlist['ruleSet'] };

  // Settings operations
  'settings:get': void;
  'settings:update': { settings: Partial<Settings> };

  // Dialog operations
  'dialog:select-directory': void;
  'dialog:select-files': void;

  // App operations
  'app:restart': void;
  'app:open-in-browser': { link: string };
  'app:getLogFilePath': void;
  'app:settingsLoaded': void;

  // UI operations
  'ui:toggleSidebar': void;
  'ui:openSettings': void;
  'ui:find': void;

  // File system operations
  'fileSystem:fileExists': { filePath: string };
  'fileSystem:showInFinder': { filePath: string };
  'fileSystem:downloadAlbumArt': { track: Track };
  'fileSystem:deleteFile': { filePath: string };

  // MiniPlayer operations
  'miniPlayer:open': void;
  'miniPlayer:close': void;
  'miniPlayer:requestState': void;
  'miniPlayer:playPause': void;
  'miniPlayer:nextTrack': void;
  'miniPlayer:previousTrack': void;
  'miniPlayer:seek': number;
  'miniPlayer:setVolume': VolumeChange;
  'miniPlayer:toggleRepeat': void;
  'miniPlayer:toggleShuffle': void;
  'miniPlayer:trackChanged': Track | null;
  'miniPlayer:stateChanged': PlayerPlaybackState;
  'miniPlayer:positionChanged': number;
  'miniPlayer:albumArtChanged': string | null;

  // Player-MiniPlayer sync operations
  'player:stateUpdate': PlayerPlaybackState;
  'player:trackUpdate': Track | null;
  'player:positionUpdate': number;
  'player:pausePlayback': void;
  'player:resumePlayback': void;
  'player:seek': number;
  'player:setVolume': VolumeChange;
  'player:toggleRepeat': void;
  'player:toggleShuffle': void;

  // Menu-driven playback shortcuts
  'playback:playPause': void;
  'playback:next': void;
  'playback:previous': void;
  'playback:volumeUp': void;
  'playback:volumeDown': void;
  'playback:toggleRepeat': void;
  'playback:toggleShuffle': void;

  // Album Art operations
  'albumArt:get': string;

  // Migration operations
  'migration:start': void;
  'migration:progress': {
    phase: 'starting' | 'reading' | 'converting' | 'importing' | 'complete';
    message: string;
  };
  'migration:complete': {
    tracksCount: number;
    playlistsCount: number;
  };

  // Backup channels (kebab-case for legacy reasons)
  'menu-backup-library': string;
  'backup-library-error': string;
  'backup-library-progress': {
    phase: string;
    status: string;
    currentFile?: string;
    progress?: number;
    currentTransfer?: number;
    remaining?: number;
    total?: number;
    transferSpeed?: string;
    filesProcessed?: number;
    totalFiles?: number;
  };

  // Window control operations
  'window:minimize': void;
  'window:maximize': void;
  'window:close': void;
  'window:toggleFullscreen': void;
  'window:isMaximized': void;
  'window:maximized': boolean;
}

/**
 * Response types for each IPC channel
 */
export interface IPCResponses {
  // Library operations
  'library:scan': {
    success: boolean;
    message: string;
    tracksAdded: number;
    tracksRemoved: number;
  };
  'library:changeFolder': { success: boolean; message: string };
  /** False when the folder can't be opened, e.g. its drive is unplugged. */
  'library:openFolder': boolean;
  'library:import': { success: boolean; message: string; tracksAdded: number };
  'library:backup': void;
  'library:restore': void;
  'library:scanProgress': {
    processed: number;
    total: number;
    current: string;
  };
  'library:scanComplete': ScanCompletePayload;
  'library:resetDatabase': { success: boolean; message: string };
  'library:resetTracks': { success: boolean; message: string };
  'library:getTaskState': LibraryTaskState;
  'library:dismissInterruptedTask': void;

  // Track operations
  'tracks:getAll': Track[];
  'tracks:getById': Track | null;
  'tracks:add': Track;
  'tracks:update': Track;
  'tracks:updateMetadata': {
    success: boolean;
    fileWriteSuccess: boolean;
    message?: string;
  };
  'tracks:updateAlbumMetadata': TagWriteResult;
  'albumArt:setForTracks': { canceled: true } | TagWriteResult;
  'tracks:updatePlayCount': boolean;
  'tracks:delete': boolean;

  // Playlist operations
  'playlists:getAll': Playlist[];
  'playlists:getById': Playlist | null;
  'playlists:create': Playlist;
  'playlists:update': void;
  'playlists:delete': void;
  'playlists:getSmartTracks': Track[];

  // Settings operations
  'settings:get': Settings;
  'settings:update': boolean;

  // Dialog operations
  'dialog:select-directory':
    | { canceled: boolean; filePaths: string[] }
    | { error: string };
  'dialog:select-files':
    | { canceled: boolean; filePaths: string[] }
    | { error: string };

  // App operations
  'app:restart': boolean;
  'app:open-in-browser': { success: boolean; message?: string };
  'app:getLogFilePath': { path: string | null; exists: boolean };
  'app:settingsLoaded': void;

  // UI operations
  'ui:toggleSidebar': boolean;
  'ui:openSettings': void;
  'ui:find': void;

  // File system operations
  'fileSystem:fileExists': boolean;
  'fileSystem:showInFinder': { success: boolean; message?: string };
  'fileSystem:downloadAlbumArt': {
    success: boolean;
    message?: string;
    filePath?: string;
  };
  'fileSystem:deleteFile': {
    success: boolean;
    message?: string;
  };

  // MiniPlayer operations
  'miniPlayer:open': void;
  'miniPlayer:close': void;
  'miniPlayer:requestState': void;
  'miniPlayer:playPause': void;
  'miniPlayer:nextTrack': void;
  'miniPlayer:previousTrack': void;
  'miniPlayer:seek': void;
  'miniPlayer:setVolume': void;
  'miniPlayer:toggleRepeat': void;
  'miniPlayer:toggleShuffle': void;
  'miniPlayer:trackChanged': void;
  'miniPlayer:stateChanged': void;
  'miniPlayer:positionChanged': void;
  'miniPlayer:albumArtChanged': void;

  // Player-MiniPlayer sync operations
  'player:stateUpdate': void;
  'player:trackUpdate': void;
  'player:positionUpdate': void;
  'player:pausePlayback': void;
  'player:resumePlayback': void;
  'player:seek': void;
  'player:setVolume': void;
  'player:toggleRepeat': void;
  'player:toggleShuffle': void;

  // Menu-driven playback shortcuts
  'playback:playPause': void;
  'playback:next': void;
  'playback:previous': void;
  'playback:volumeUp': void;
  'playback:volumeDown': void;
  'playback:toggleRepeat': void;
  'playback:toggleShuffle': void;

  // Album Art operations
  'albumArt:get': string | null;

  // Migration operations
  'migration:start': void;
  'migration:progress': void;
  'migration:complete': void;

  // Backup channels
  'menu-backup-library': void;
  'backup-library-error': void;
  'backup-library-progress': void;

  // Window control operations
  'window:minimize': void;
  'window:maximize': void;
  'window:close': void;
  'window:toggleFullscreen': void;
  'window:isMaximized': boolean;
  'window:maximized': void;
}

/**
 * Type for IPC handler functions.
 *
 * The `event` parameter is optional and typed `unknown` so call sites
 * that need it (sender validation, replying to a specific window) can
 * narrow with a local cast. The `registerIpcHandler<C>` helper in
 * src/main/ipc/register.ts exposes the fully-typed
 * `(req, event: IpcMainInvokeEvent)` shape for new handlers.
 */
export type IPCHandler<C extends Channels> = (
  args: IPCRequests[C],
  event?: unknown,
) => Promise<IPCResponses[C]>;

/**
 * Type for IPC invoker functions
 */
export type IPCInvoker<C extends Channels> = (
  args: IPCRequests[C],
) => Promise<IPCResponses[C]>;

/**
 * IPC event channels that are sent from main to renderer
 */
export type IPCEvents =
  | 'library:scanProgress'
  | 'library:scanComplete'
  | 'library:taskStarted'
  | 'library:taskEnded'
  | 'backup-library-error'
  | 'backup-library-progress'
  | 'ui:toggleSidebar'
  | 'ui:openSettings'
  | 'ui:find'
  | 'player:playPause'
  | 'player:nextTrack'
  | 'player:previousTrack'
  | 'player:seek'
  | 'player:setVolume'
  | 'player:toggleRepeat'
  | 'player:toggleShuffle'
  | 'player:pausePlayback'
  | 'player:resumePlayback'
  | 'miniPlayer:trackChanged'
  | 'miniPlayer:stateChanged'
  | 'miniPlayer:positionChanged'
  | 'miniPlayer:albumArtChanged'
  | 'migration:start'
  | 'migration:progress'
  | 'migration:complete'
  | 'window:maximized'
  | 'playback:playPause'
  | 'playback:next'
  | 'playback:previous'
  | 'playback:volumeUp'
  | 'playback:volumeDown'
  | 'playback:toggleRepeat'
  | 'playback:toggleShuffle';

/**
 * Payload types for main → renderer push events.
 * Use this with `sendIpcEvent(win, event, payload)` and the typed
 * `on*(cb)` wrappers in preload.ts.
 */
export interface IPCEventPayloads {
  'library:scanProgress': {
    processed: number;
    total: number;
    current: string;
  };
  'library:scanComplete': ScanCompletePayload;
  'library:taskStarted': ActiveLibraryTask;
  'library:taskEnded': LibraryTaskEnded;
  'backup-library-error': string;
  'backup-library-progress': {
    phase: string;
    status: string;
    currentFile?: string;
    progress?: number;
    currentTransfer?: number;
    remaining?: number;
    total?: number;
    transferSpeed?: string;
    filesProcessed?: number;
    totalFiles?: number;
  };
  'ui:toggleSidebar': void;
  'ui:openSettings': void;
  'ui:find': void;
  'player:playPause': void;
  'player:nextTrack': void;
  'player:previousTrack': void;
  'player:seek': number;
  'player:setVolume': VolumeChange;
  'player:toggleRepeat': void;
  'player:toggleShuffle': void;
  'player:pausePlayback': void;
  'player:resumePlayback': void;
  'miniPlayer:trackChanged': Track | null;
  'miniPlayer:stateChanged': PlayerPlaybackState;
  'miniPlayer:positionChanged': number;
  'miniPlayer:albumArtChanged': string | null;
  'migration:start': void;
  'migration:progress': {
    phase: 'starting' | 'reading' | 'converting' | 'importing' | 'complete';
    message: string;
  };
  'migration:complete': {
    tracksCount: number;
    playlistsCount: number;
  };
  'window:maximized': boolean;
  'playback:playPause': void;
  'playback:next': void;
  'playback:previous': void;
  'playback:volumeUp': void;
  'playback:volumeDown': void;
  'playback:toggleRepeat': void;
  'playback:toggleShuffle': void;
}

/**
 * Union type for all IPC channels
 */
export type IPCChannel = Channels | IPCEvents;
