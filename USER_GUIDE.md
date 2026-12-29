<a name="user-guide-top"></a>

# hihat User Guide

This guide covers everything you can do inside hihat once it's installed and set up. For installation and first-time setup, see the [README](README.md).

## Table of Contents

1. [Playing Music](#playing-music)
2. [Choosing an Audio Output](#choosing-an-audio-output)
3. [Sidebar and Navigation](#sidebar-and-navigation)
4. [Playlists](#playlists)
5. [Browsing and Filtering](#browsing-and-filtering)
6. [Notifications](#notifications)
7. [Mini Player](#mini-player)
8. [Editing Metadata](#editing-metadata)
9. [Right-Click Actions](#right-click-actions)
10. [Settings and Preferences](#settings-and-preferences)
11. [Keyboard Shortcuts](#keyboard-shortcuts)
12. [Tips](#tips)

## Playing Music

Double-click any track in the library to start playing. The player bar at the bottom of the window shows:

* **Album art** on the left (click to open the Mini Player)
* **Track title and artist** next to the album art (click the title to scroll back to the current song)
* **Playback controls** in the center: shuffle, previous, play/pause, next, and repeat
* **Seek slider** with elapsed and remaining time below the playback controls
* **Audio output button** (speaker icon), **volume slider**, and **mute button** on the right

![hihat player bar showing album art, track title, playback controls, seek slider, audio output button, and volume](screenshots/usage-player-bar.png)

## Choosing an Audio Output

hihat can play through any speaker or headphones your Mac can see — built-in speakers, wired or Bluetooth headphones, an external DAC or audio interface, or a monitor's speakers.

**To change where your music plays:**
1. Click the **speaker button** in the player bar, just left of the volume slider.
2. A list of available outputs appears. The one currently playing has a checkmark. The list updates on its own if you plug in or unplug a device while it's open.
3. Click the output you want. Music switches over right away, and a notification confirms the change.

**System Default** follows whatever output is selected in macOS (System Settings → Sound, or the Sound menu in the menu bar). Pick it if you'd rather control hihat's output from macOS, the same way other apps work.

**hihat remembers your choice.** The next time you open hihat, it plays through the same output.

**If your chosen output isn't available** — say your Bluetooth headphones are turned off, or you've unplugged your DAC — hihat plays through System Default instead, and switches back automatically as soon as the device reconnects. You don't need to pick it again.

## Sidebar and Navigation

The sidebar on the left is your main navigation:

* **Songs** — your entire music library as a sortable table
* **Albums** — the same library as album covers with their track lists. Search and the browser panel work here too, and playback follows the order you see. Use the **…** button on an album to edit its details or change its artwork
* **Playlists** — your user-created playlists and smart playlists (marked with a sparkle icon)
* **Settings icon** (gear) — opens the Settings drawer
* **Toggle** — collapse or expand the sidebar with the toggle button, or press `Cmd+S`

![hihat sidebar showing Library, smart playlists with sparkle icons, and user-created playlists](screenshots/usage-sidebar-playlists.png)

## Playlists

**Creating a playlist:**
Click the **+** icon next to the "Playlists" header in the sidebar, type a name, and hit Create.

**Adding tracks to a playlist:**
Right-click any track and select **Add to Playlist**, then choose which playlist. You can also multi-select tracks (Cmd+Click or Shift+Click), right-click, and choose **Add All to Playlist**. Alternatively, drag and drop tracks directly onto any playlist in the sidebar.

**Smart playlists:**
Three built-in smart playlists update automatically:
* **Recently Added** — your 50 most recently imported tracks
* **Recently Played** — your 50 most recently played tracks
* **Most Played** — your 50 most played tracks

**Managing playlists:**
Right-click any user-created playlist in the sidebar to **Rename** or **Delete** it, or use the **…** button that appears when you point at it.

![hihat playlist selection dialog after right-clicking a track and choosing Add to Playlist](screenshots/usage-add-to-playlist.png)

## Browsing and Filtering

The toolbar at the top of the track list holds all the tools for finding and organizing music: a search button, a browser button, and a notification button, all grouped at the right edge of the toolbar.

**Search:** Click the search button in the toolbar (or press `Cmd+F`) to filter tracks by title, artist, album, or genre.

**Browser:** Click the browser button in the toolbar (next to search) to open the Browser panel at the top of the track list. It has two columns — Album Artist and Album — so you can drill down by artist and then by album. Click any item to filter; click it again to deselect. From the keyboard, move with the arrow keys, press Return to filter, or type a name to jump to it.

**Sorting:** Click any column header to sort ascending or descending.

**Columns:** Drag a column header to move it, or drag its edge to resize it. Right-click any header to show or hide columns (Title, Artist, Album, Album Artist, Genre, Time, Play Count, Date Added, Last Played, Disc), move the column left or right, or reset its width.

![hihat library with search bar active and Browser panel open at the top](screenshots/usage-search-artist-browser.png)

## Notifications

hihat shows quick, in-app notifications when things happen in the background — for example, when a track is added to a playlist, when metadata is saved, or when a file can't be written.

Click the **bell button** in the toolbar (at the far right, next to the browser button) to open the notification panel. A small badge appears on the bell whenever there are unread notifications. From the panel you can review recent notifications, dismiss them one by one, or clear them all at once. Click the bell again to close the panel.

![hihat notifications panel open from the toolbar bell button showing recent in-app notifications](screenshots/usage-notifications.png)

## Mini Player

Click the album art in the player bar, or press `Cmd+Shift+M`, to open the Mini Player — a compact floating window that stays on top of other apps. It displays the album art as a full background with playback controls overlaid at the bottom. All controls work: play/pause, skip, previous, seek, volume, shuffle, and repeat.

To go back to the main window, press `Cmd+Shift+M` again, press `Escape`, or double-click the artwork.

![hihat Mini Player floating window showing album art with playback controls overlay](screenshots/usage-mini-player.png)

## Editing Metadata

Right-click any track and select **Edit Metadata** to open the metadata editor. You can edit 13 fields:

* **Title**, **Artist**, **Album**, **Album Artist**, **Genre**
* **Track Number**, **Total Tracks**, **Disc Number**, **Total Discs**
* **Year**, **BPM**, **Composer**, **Comment**

When you click **Save**, hihat updates both its database and the actual audio file tags. This means your edits persist even if you re-scan your library or use the files in another music player.

**Supported formats for file tag writing:** MP3 (ID3), M4A/AAC (MP4 atoms), FLAC (Vorbis Comment), and OGG. Album art and any tags you don't edit are always preserved.

> **Note:** If hihat cannot write to the file (e.g. the file is on a read-only drive, or is in an unsupported format like WAV), your edits are still saved to the hihat database. You'll see a warning notification letting you know the file tags could not be updated.

![hihat Edit Metadata dialog showing editable title, artist, album, genre, and track number fields](screenshots/usage-metadata.png)

## Right-Click Actions

Right-click any track to access:

* **Play** — play this track immediately
* **Add to Playlist** — add to any of your playlists
* **Edit Metadata** — edit track metadata and write changes back to the audio file
* **Show in Finder** — reveal the audio file in macOS Finder
* **Find on Spotify** — search for this track on Spotify
* **Find on Apple Music** — search for this track on Apple Music
* **Find on Tidal** — search for this track on Tidal
* **Download Album Art** — save the embedded album art as an image
* **Remove from Library** — remove the track from hihat and move the file to Trash

When viewing a playlist, the delete option becomes **Remove from Playlist** (the file stays in your library).

When multiple tracks are selected (Cmd+Click or Shift+Click), right-click to:
* **Add All to Playlist** — bulk add selected tracks
* **Remove from Library** — bulk remove selected tracks

![hihat right-click context menu on a track showing Play, Add to Playlist, Find on Spotify, and other options](screenshots/usage-right-click-menu.png)

## Settings and Preferences

Click the gear icon in the sidebar to open the Settings drawer:

* **Music Folder** — change where hihat looks for your music. Songs found in both the old and new folders keep their play counts and playlists; songs that aren't in the new folder are removed from hihat. Your music files aren't touched
* **Add Songs** — add new songs or folders to your library
* **Rescan** — scan your existing library folder for new or changed files
* **Back Up** — incremental backup to any external drive (only copies new and changed files)
* **Appearance** — toggle between Dark and Light themes
* **Reduce Motion** — turn off animations and scrolling song titles. hihat also does this by itself when Reduce Motion is on in macOS
* **Column Visibility** — show or hide table columns (also available by right-clicking any column header)
* **Reset** — start fresh by clearing play counts, playlists, and settings. Your music files are never touched.

![hihat Settings drawer showing library operations, theme toggle, and column visibility options](screenshots/usage-settings-drawer.png)

## Keyboard Shortcuts

| Action | Shortcut |
|--------|----------|
| Play / Pause | `Space` |
| Next Track | `Cmd+Right` |
| Previous Track | `Cmd+Left` |
| Volume Up | `Cmd+Up` |
| Volume Down | `Cmd+Down` |
| Toggle Shuffle | `Cmd+Shift+S` |
| Toggle Repeat | `Cmd+R` |
| Toggle Sidebar | `Cmd+S` |
| Toggle Mini Player | `Cmd+Shift+M` |
| Find | `Cmd+F` |
| Zoom In | `Cmd+=` |
| Zoom Out | `Cmd+-` |
| Toggle Full Screen | `Ctrl+Cmd+F` |

Everything in hihat also works without a mouse. Press `Tab` to move between controls, or `F6` to jump between the sidebar, your music and the player (`Shift+F6` goes the other way). Then use these keys in a list of songs:

| Action | Key |
|--------|-----|
| Move to another song | `Up` / `Down`, `Page Up` / `Page Down`, `Home` / `End` |
| Select more songs | `Shift` with any of the keys above |
| Select all songs | `Cmd+A` |
| Play the song | `Return` |
| Open the right-click menu | `Shift+F10` |

In Albums, `Tab` goes from an album's buttons to its songs, then to the next album. `Up` and `Down` carry on from one album to the next.

To resize the sidebar or the Browser panel, press `Tab` until its edge lights up, then use the arrow keys.

`Shift+F10` also opens the menu for a column header. On most Mac keyboards, hold `fn` too for `F6` and `F10`.

hihat also responds to **media keys** on your keyboard and **Bluetooth headphones**, and integrates with the **macOS Now Playing** widget for play/pause, skip, and previous controls.

![macOS Now Playing widget showing the currently playing hihat track with album art](screenshots/usage-media-session.png)

## Tips

* Click the **song name** in the player bar to scroll back to the currently playing track
* Try **resizing the window** — hihat adapts to all sorts of sizes, including a compact view at narrow widths
* Use **Cmd+Click** or **Shift+Click** to select multiple tracks for bulk operations
* Check the **hihat** menu in the menu bar for library stats

<p align="right">(<a href="#user-guide-top">back to top</a>)</p>
