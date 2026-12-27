/* eslint global-require: off, no-console: off, promise/always-return: off */

/**
 * This module executes inside of electron's main process. You can start
 * electron renderer process from here and communicate with the other processes
 * through IPC.
 *
 * When running `npm run build` or `npm run build:main`, this file is compiled to
 * `./src/main.js` using webpack. This gives us some performance wins.
 */
import path from 'path';
import { pathToFileURL } from 'url';
import {
  app,
  BrowserWindow,
  dialog,
  shell,
  ipcMain,
  net,
  protocol,
  MessageBoxOptions,
} from 'electron';
import { autoUpdater } from 'electron-updater';
import log from 'electron-log';
import electronDebug from 'electron-debug';
import MenuBuilder from './menu';
import { resolveHtmlPath } from './util';
import {
  initDatabase,
  closeDatabase,
  bulkImportTracksAsync,
  bulkImportPlaylistsAsync,
  updateSettingsFromMigration,
  getSettings,
  persistNow,
} from './db';
import { ipcHandlers } from './ipc/handlers';
import {
  registerIpcHandler,
  registerIpcHandlers,
  sendIpcEvent,
} from './ipc/register';
import { trustWindow } from './ipc/validateSender';
import {
  getActiveTask,
  isFileEditRunning,
  loadInterruptedTask,
  setMainWindow as setLibraryTaskMainWindow,
  stopActiveTask,
  waitForFileEdit,
} from './library/libraryTask';
import type { LibraryTaskKind } from '../types/ipc';
import {
  setMainWindow as setMiniPlayerMainWindow,
  setupMiniPlayerHandlers,
} from './miniPlayer';
import backupLibrary from './ipc/backupHandlers';
import { migrateV1ToV2, needsMigration } from './migration/v1ToV2';
import {
  MAIN_WINDOW_MIN_HEIGHT,
  MAIN_WINDOW_MIN_WIDTH,
} from '../types/windowLimits';

/**
 * Configure file logging for production mode
 */
function configureLogging() {
  if (process.env.NODE_ENV === 'production') {
    // Set log level for file transport
    log.transports.file.level = 'info';

    // Set log file path - use separate directories for dev and prod
    // electron-log v5 renamed resolvePath to resolvePathFn.
    log.transports.file.resolvePathFn = () => {
      const basePath = app.getPath('userData');
      const userDataPath =
        process.env.NODE_ENV === 'development'
          ? path.join(basePath, '..', `${app.getName()}-dev`)
          : basePath;
      return path.join(userDataPath, 'logs/main.log');
    };

    // Increase max log file size (default is 1MB)
    log.transports.file.maxSize = 5 * 1024 * 1024; // 5MB

    // Add timestamp to each log message
    log.transports.file.format =
      '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}';

    // Override console methods to redirect to electron-log in production
    console.log = (...args) => log.info(...args);
    console.info = (...args) => log.info(...args);
    console.warn = (...args) => log.warn(...args);
    console.error = (...args) => log.error(...args);
    console.debug = (...args) => log.debug(...args);

    log.info('=== Application Started ===');
    log.info('Version:', app.getVersion());
    log.info('Platform:', process.platform);
    const basePath = app.getPath('userData');
    const nodeEnv: string = process.env.NODE_ENV || 'production';
    const actualUserDataPath =
      nodeEnv === 'development'
        ? path.join(basePath, '..', `${app.getName()}-dev`)
        : basePath;
    log.info('User Data Path:', actualUserDataPath);
    log.info('Environment:', process.env.NODE_ENV || 'production');
  }
}

class AppUpdater {
  constructor() {
    log.transports.file.level = 'info';
    autoUpdater.logger = log;
    autoUpdater.checkForUpdatesAndNotify();
  }
}

let mainWindow: BrowserWindow | null = null;

if (process.env.NODE_ENV === 'production') {
  const sourceMapSupport = require('source-map-support');
  sourceMapSupport.install();
}

const isDebug =
  process.env.NODE_ENV === 'development' || process.env.DEBUG_PROD === 'true';

const isTest =
  process.env.NODE_ENV === 'test' || process.env.TEST_MODE === 'true';
const isTestHidden = isTest && process.env.TEST_VISIBLE !== 'true';

// E2E runs launch the app dozens of times, and each launch opens a stream on
// the system's default output. That churn can upset Bluetooth headphones, so
// tests play into a fake device instead: playback still advances in real time.
// `mute-audio` isn't enough, since it still opens the real device. Set
// TEST_AUDIO=true to hear a test run.
if (isTest && !app.isPackaged && process.env.TEST_AUDIO !== 'true') {
  app.commandLine.appendSwitch('disable-audio-output');
}

if (isDebug) {
  electronDebug();
}

// ── Custom audio protocol scheme ────────────────────────────────────────
// `hihat-audio://` must be registered as a privileged scheme *before* the
// app `ready` event. Without this, the renderer's Web Audio loader (an
// XHR/fetch issued by Gapless-5) is rejected by Chromium's CORS policy —
// custom schemes are not eligible for cross-origin requests unless
// explicitly privileged here.
//   standard/secure : treat as a proper, secure origin
//   supportFetchAPI : allow fetch()/XMLHttpRequest to the scheme
//   corsEnabled     : permit cross-origin requests from the file:// renderer
//   stream          : allow streamed media responses
//   bypassCSP       : the renderer CSP does not enumerate this scheme
// The request handler itself is installed via protocol.handle() once the
// app is ready (see registerAudioProtocol).
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'hihat-audio',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

const installExtensions = async () => {
  const installer = require('electron-devtools-installer');
  const forceDownload = !!process.env.UPGRADE_EXTENSIONS;
  const extensions = ['REACT_DEVELOPER_TOOLS'];

  return installer
    .default(
      extensions.map((name) => installer[name]),
      forceDownload,
    )
    .catch(console.log);
};

/**
 * Setup IPC handlers for the main process
 */
const setupIpcHandlers = () => {
  // Bulk-register the typed handler map (tracks, playlists, settings,
  // library, dialog, app, ui, fileSystem). Each entry is checked by
  // `IPCHandler<C>` so request/response shapes match the IPC contract.
  registerIpcHandlers(ipcHandlers);

  // Window control handlers — closures over `mainWindow` since they need
  // the live reference, not a one-shot import.
  registerIpcHandler('window:minimize', async () => {
    if (mainWindow) mainWindow.minimize();
  });
  registerIpcHandler('window:maximize', async () => {
    if (mainWindow) {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    }
  });
  registerIpcHandler('window:close', async () => {
    if (mainWindow) mainWindow.close();
  });
  registerIpcHandler('window:toggleFullscreen', async () => {
    if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen());
  });
  registerIpcHandler('window:isMaximized', async () =>
    mainWindow ? mainWindow.isMaximized() : false,
  );

  // Library backup is fire-and-forget with progress events; uses ipcMain.on
  // (not invoke) so backupLibrary can call event.reply for incremental
  // updates. Stays as raw `.on` registration.
  ipcMain.on('menu-backup-library', (event, backupPath) => {
    backupLibrary(backupPath, event);
  });
};

/**
 * Cleanup resources before app exit
 */
const cleanupResources = () => {
  // Log application shutdown in production
  if (process.env.NODE_ENV === 'production') {
    log.info('=== Application Shutting Down ===');
  }

  // Flush writes that batch mode was holding back (a scan defers other
  // writes to its next checkpoint) before the connection goes away.
  persistNow();

  // Close database connection
  closeDatabase();
};

// How long a quit waits for a running library task to reach a
// checkpoint. Everything on disk is consistent either way; this only
// lets the task record a little more progress.
const TASK_STOP_TIMEOUT_MS = 5000;

const QUIT_PROMPTS: Record<
  LibraryTaskKind,
  { message: string; detail: string }
> = {
  scan: {
    message: 'Your library is still being rescanned.',
    detail:
      'If you quit now, the songs found so far are kept and hihat will offer to finish the rescan next time it opens.',
  },
  // Writes nothing until the end, so there is no partial result to keep.
  folderChange: {
    message: 'Your music folder is still being changed.',
    detail:
      'If you quit now, your current library stays as it is and hihat will offer to change the folder again next time it opens.',
  },
  import: {
    message: 'Songs are still being imported.',
    detail:
      'If you quit now, the songs already imported are kept and hihat will offer to finish up next time it opens.',
  },
  backup: {
    message: 'Your library is still being backed up.',
    detail:
      'If you quit now, the files already copied stay in your backup and you can run it again next time.',
  },
};

let quitConfirmed = false;
let quitPromptOpen = false;

/**
 * Let a file edit finish, stop the running task at its next checkpoint,
 * then quit for real.
 */
const stopTaskAndQuit = async () => {
  await waitForFileEdit();
  quitConfirmed = true;
  await stopActiveTask(TASK_STOP_TIMEOUT_MS);
  app.quit();
};

/**
 * Ask before quitting while a library task runs. Keep Running is the
 * default so an accidental Cmd+Q doesn't cut a long scan short.
 */
const confirmQuitDuringTask = async (kind: LibraryTaskKind) => {
  quitPromptOpen = true;
  const prompt = QUIT_PROMPTS[kind];
  const options: MessageBoxOptions = {
    type: 'warning',
    buttons: ['Keep Running', 'Quit'],
    defaultId: 0,
    cancelId: 0,
    message: prompt.message,
    detail: prompt.detail,
  };
  try {
    const { response } =
      mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showMessageBox(mainWindow, options)
        : await dialog.showMessageBox(options);
    if (response === 1) await stopTaskAndQuit();
  } finally {
    quitPromptOpen = false;
  }
};

/**
 * Register the `hihat-audio://` request handler. Serves audio files from the
 * configured library directory to the renderer's audio engine using the
 * standard Request/Response protocol API.
 *
 * Confined to the library directory so a compromised renderer can't read
 * arbitrary files, mirroring the fileSystem:deleteFile guard.
 *
 * Called once, after `app` is ready: protocol.handle throws if a scheme is
 * handled twice, and createWindow can run again on macOS dock re-activation.
 * The scheme is declared privileged at module load (see above).
 */
const registerAudioProtocol = () => {
  protocol.handle('hihat-audio', async (request) => {
    try {
      const url = request.url.replace('hihat-audio://getfile/', '');
      const decodedUrl = decodeURIComponent(url);

      const { libraryPath } = getSettings();
      if (!libraryPath) {
        console.error('Refusing audio request: library path is not set');
        return new Response(null, { status: 404 });
      }

      const resolvedTarget = path.resolve(decodedUrl);
      const resolvedRoot = path.resolve(libraryPath);
      if (
        resolvedTarget !== resolvedRoot &&
        !resolvedTarget.startsWith(resolvedRoot + path.sep)
      ) {
        console.error('Refusing audio request outside the library path');
        return new Response(null, { status: 404 });
      }

      const response = await net.fetch(
        pathToFileURL(resolvedTarget).toString(),
      );
      return response;
    } catch (error) {
      console.error('Error handling audio file request:', error);
      return new Response(null, { status: 404 });
    }
  });
};

const createWindow = async () => {
  if (isDebug) {
    await installExtensions();
  }

  const RESOURCES_PATH = app.isPackaged
    ? path.join(process.resourcesPath, 'assets')
    : path.join(__dirname, '../../assets');

  const getAssetPath = (...paths: string[]): string => {
    return path.join(RESOURCES_PATH, ...paths);
  };

  // Create window options
  mainWindow = new BrowserWindow({
    show: false,
    width: 1024,
    height: 728,
    minWidth: MAIN_WINDOW_MIN_WIDTH,
    minHeight: MAIN_WINDOW_MIN_HEIGHT,
    icon: getAssetPath('icon.png'),
    frame: false, // Use frameless window for all platforms
    backgroundColor: '#00000000', // Transparent background
    webPreferences: {
      // In all modes (dev, prod, test) the main bundle and preload bundle
      // sit in the same directory: .erb/dll/ in dev, dist/main/ in prod.
      preload: path.join(__dirname, 'preload.js'),
      // Test mode configuration
      sandbox: !isTest,
      nodeIntegration: false, // Keep false for security
      contextIsolation: true, // Keep true for security
      webSecurity: true, // Keep true for security
      backgroundThrottling: !isTest, // Disable throttling in test mode so hidden window renders normally
    },
  });

  // Register the main window as a trusted IPC sender so destructive
  // handlers (library:resetDatabase, fileSystem:deleteFile, etc.) accept
  // its calls. The trust mark is dropped automatically on `closed`.
  trustWindow(mainWindow);

  mainWindow.loadURL(resolveHtmlPath('index.html'));

  // ── Deferred window show ──────────────────────────────────────────
  // The window is created with `show: false` (see BrowserWindow options
  // above) to prevent a flash of incorrectly-themed content. Two
  // conditions must be met before the window is shown:
  //
  //   1. ready-to-show  — Electron has painted the first frame
  //   2. app:settingsLoaded — the renderer has loaded the user's theme
  //      preference from the database (sent from loadSettings() in
  //      settingsAndPlaybackStore.ts)
  //
  // Without this, the renderer's initial Zustand state (theme: 'dark')
  // is painted before the async IPC round-trip to fetch the real
  // preference completes, causing a visible theme flash for light-mode
  // users. By holding the window hidden until both events fire, the
  // first frame the user sees always has the correct theme applied.
  // ────────────────────────────────────────────────────────────────────
  let windowReadyToShow = false;
  let rendererSettingsLoaded = false;

  const showWindowIfReady = () => {
    if (!mainWindow || !windowReadyToShow || !rendererSettingsLoaded) return;
    if (process.env.START_MINIMIZED) {
      mainWindow.minimize();
    } else if (!isTestHidden) {
      mainWindow.show();
    }
  };

  mainWindow.on('ready-to-show', () => {
    if (!mainWindow) {
      throw new Error('"mainWindow" is not defined');
    }
    windowReadyToShow = true;
    showWindowIfReady();
  });

  ipcMain.once('app:settingsLoaded', () => {
    rendererSettingsLoaded = true;
    showWindowIfReady();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Add listeners for maximize and unmaximize events
  mainWindow.on('maximize', () => {
    sendIpcEvent(mainWindow, 'window:maximized', true);
  });

  mainWindow.on('unmaximize', () => {
    sendIpcEvent(mainWindow, 'window:maximized', false);
  });

  const menuBuilder = new MenuBuilder(mainWindow);
  menuBuilder.buildMenu();

  // Open urls in the user's browser
  mainWindow.webContents.setWindowOpenHandler((edata) => {
    shell.openExternal(edata.url);
    return { action: 'deny' };
  });

  // Initialize database
  initDatabase();

  // Note a task the previous run never finished, before a new task can
  // overwrite its marker.
  loadInterruptedTask();

  // A crashed renderer leaves a blank window. Reload it: the main process
  // (and any running library task) is unaffected, and the reloaded
  // renderer rehydrates task progress from `library:getTaskState`.
  // Capped so a renderer that crashes on load can't loop forever.
  const recentRendererCrashes: number[] = [];
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || !mainWindow) return;
    const now = Date.now();
    while (
      recentRendererCrashes.length &&
      now - recentRendererCrashes[0] > 60000
    ) {
      recentRendererCrashes.shift();
    }
    recentRendererCrashes.push(now);
    console.error(`Renderer process gone (${details.reason})`);
    if (recentRendererCrashes.length <= 3) mainWindow.reload();
  });

  // Check and run v1 to v2 migration if needed
  if (needsMigration()) {
    // Run migration in background after window is ready
    (async () => {
      try {
        // Wait for window to be ready and renderer to load
        while (!windowReadyToShow) {
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => {
            setTimeout(resolve, 100);
          });
        }

        // Wait a bit more for the renderer to fully initialize
        await new Promise((resolve) => {
          setTimeout(resolve, 1000);
        });

        // Safety check: Only migrate if user doesn't already have a library configured
        const currentSettings = getSettings();

        if (currentSettings.libraryPath && currentSettings.libraryPath !== '') {
          console.warn(
            '⚠️  Skipping hihat v1 migration: User already has a library configured in hihat2',
          );
          console.warn(
            `   Current library path: ${currentSettings.libraryPath}`,
          );
          console.warn(
            '   To prevent data loss, the v1 userConfig.json will not be imported.',
          );
          console.warn(
            '   If you want to migrate your v1 data, please reset your hihat2 library first.',
          );
        } else {
          console.warn(
            '🔄 Detected hihat v1 data, starting migration to hihat2...',
          );

          // Send migration start event to renderer
          sendIpcEvent(mainWindow, 'migration:start');

          // Run migration with progress callbacks
          const migrationData = await migrateV1ToV2((progress) => {
            // Send progress updates to renderer
            sendIpcEvent(mainWindow, 'migration:progress', progress);
          });

          if (migrationData) {
            console.warn(
              `✅ Migration data ready: ${migrationData.tracks.length} tracks, ${migrationData.playlists.length} playlists`,
            );

            // Import tracks using async version to avoid blocking main thread
            const tracksImported = await bulkImportTracksAsync(
              migrationData.tracks,
              (current, total) => {
                sendIpcEvent(mainWindow, 'migration:progress', {
                  phase: 'importing' as const,
                  message: `Importing tracks: ${current}/${total}...`,
                });
              },
            );
            console.warn(`✅ Imported ${tracksImported} tracks from hihat v1`);

            // Import playlists using async version
            const playlistsImported = await bulkImportPlaylistsAsync(
              migrationData.playlists,
            );
            console.warn(
              `✅ Imported ${playlistsImported} playlists from hihat v1`,
            );

            // Update settings
            updateSettingsFromMigration(
              migrationData.libraryPath,
              migrationData.lastPlayedSongId,
            );
            console.warn('✅ Settings updated from hihat v1');

            console.warn('🎉 Migration from hihat v1 to hihat2 complete!');

            // Send migration complete event to renderer
            sendIpcEvent(mainWindow, 'migration:complete', {
              tracksCount: tracksImported,
              playlistsCount: playlistsImported,
            });

            // Note: Window reload is now handled by the MigrationDialog component
            // when the user clicks the "Continue" button
          } else {
            console.warn('⚠️  Migration failed or no data to migrate');
          }
        }
      } catch (error) {
        console.error('❌ Error during migration:', error);
        // Continue app startup even if migration fails
      }
    })();
  } else {
    console.warn('✓ No hihat v1 migration needed');
  }

  // Setup IPC handlers before setting window references and initializing playback
  setupIpcHandlers();

  // Set main window reference for library tasks and mini player
  setLibraryTaskMainWindow(mainWindow);
  setMiniPlayerMainWindow(mainWindow);

  // Setup MiniPlayer handlers
  setupMiniPlayerHandlers();

  // Remove this if your app does not use auto updates
  // eslint-disable-next-line no-new
  new AppUpdater();
};

/**
 * Add event listeners...
 */

app.on('window-all-closed', () => {
  // Log when all windows are closed in production
  if (process.env.NODE_ENV === 'production') {
    log.info('All windows closed');
  }

  // Respect the OSX convention of having the application in memory even
  // after all windows have been closed
  if (process.platform !== 'darwin') {
    cleanupResources();
    app.quit();
  }
});

app
  .whenReady()
  .then(() => {
    // Configure logging before anything else
    configureLogging();

    // Install the hihat-audio:// handler once, before the first window.
    registerAudioProtocol();
    createWindow();
    app.on('activate', () => {
      // On macOS it's common to re-create a window in the app when the
      // dock icon is clicked and there are no other windows open.
      if (mainWindow === null) createWindow();
    });
  })
  .catch(console.log);

app.on('before-quit', (event) => {
  if (quitConfirmed) return;
  // Takes seconds, so finish it rather than ask. Quitting partway would
  // leave an album with some files changed and some not.
  if (isFileEditRunning()) {
    event.preventDefault();
    stopTaskAndQuit();
    return;
  }
  const task = getActiveTask();
  if (!task) return;
  event.preventDefault();
  if (!quitPromptOpen) confirmQuitDuringTask(task.kind);
});

// A termination signal (logout, `kill`, Activity Monitor's Quit) can't
// show a prompt. Stop the task at a checkpoint and quit cleanly so
// deferred writes are flushed. SIGKILL can't be caught; atomic writes
// and the interrupted-task marker cover that case.
['SIGTERM', 'SIGINT'].forEach((signal) => {
  process.on(signal, () => {
    stopTaskAndQuit();
  });
});

app.on('will-quit', () => {
  cleanupResources();
});
