# Domino Studio

Domino Studio is a local Windows editor for designing domino layouts, running rigid-body simulations, and producing short MP4 clips. Projects are editable in the browser and saved in IndexedDB. The loopback server manages rendering, FFmpeg, and the local video files.

## Windows 10 and 11 setup

Install Node.js LTS 22.12 or newer and npm 10 or newer. Use an up-to-date Chrome, Edge, or Playwright Chromium for offline capture. Extract the ZIP or clone the repository, then open PowerShell in the project folder that contains `setup.ps1`.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Use the same URL each time to keep access to the same browser database. Stop the server with Ctrl+C. Use `-Development` on `start.ps1` for Vite development mode and `-Port 5175` to change the port.

Setup installs the exact direct dependency versions from the manifest and uses `npm ci` when a lockfile is present. If your network requires an npm mirror, pass `-Registry 'https://your-approved-registry.example'` to `setup.ps1`. Add `-InstallChromium` to install the browser bundled with Playwright. The server can use a local Chrome or Edge installation when that browser is missing. For a custom executable, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its full path.

### FFmpeg and FFprobe

Get a Windows build that includes **libx264** and **AAC**. Install both tools through WinGet with `winget install --id Gyan.FFmpeg -e`, or extract `ffmpeg.exe` and `ffprobe.exe` from an official linked Windows build into `.tools\ffmpeg\bin\` inside the project. Reopen PowerShell if the installer updates PATH. [FFmpeg downloads](https://ffmpeg.org/download.html)

For an existing standalone install, set these values in the shell used to launch Domino Studio.

```powershell
$env:FFMPEG_PATH = 'C:\Tools\ffmpeg\bin\ffmpeg.exe'
$env:FFPROBE_PATH = 'C:\Tools\ffmpeg\bin\ffprobe.exe'
```

## Edit a track

1. Choose **New**, then select **Freehand**, **Line**, **Bezier**, or **Spiral** in the Workspace panel. Drag to draw. For **Polyline**, click each point and press Enter to finish.
2. Choose **Select**. Drag an anchor to reshape the track, or double-click a segment to insert an anchor. A selected Bezier anchor exposes its handles. Delete removes the selected anchor when the track has other anchors, or removes the selected track or pieces when those are selected.
3. Use **Fixed count** to place an exact count between 2 and 10,000, or **Fixed spacing** to space pieces by real-world distance. The displayed spacing is center-to-center. The Scene tab switches the editor between meters and centimeters.
4. Use **Manual placement** to edit individual pieces. Switching a populated track to manual captures its current positions. The **Domino** tool adds pieces and Shift-click selects several for bulk editing. Drag the selected pieces in the 2D editor, or edit their rotation, color, or dimensions in Properties.
5. Use the **Palette** section to set a pattern and its colors. Change the visual surface and the physical properties independently in **Domino Properties**. Set an optional global budget in the **Scene** tab.

Use **Properties → Selection → Bulk Domino Color** to apply one color. Shift-click tracks in the Workspace list or manual dominoes on the map, then apply the color to the selection. **Apply to all** recolors the whole project. Each application can be undone in one step.

Use **Import Image** in the toolbar to turn a PNG, JPEG, or WebP into a new domino mosaic project. Pick the maximum grid size from 16 to 64 tiles on the longest side, then check the preview before creating the project. The mosaic preserves the image proportions and uses the visible cells as editable dominoes. The production camera opens with an overhead shot, and Play starts all rows together. Transparent gaps can interrupt a row's chain reaction.

Middle-mouse dragging pans the 2D view. Scroll over the map or pinch on a trackpad to zoom around the pointer. Use the **+** and **−** buttons in the lower-right corner to zoom from the center, or click the percentage to fit the tracks. With the map focused, **+**, **−**, and **0** do the same. The grid icon toggles snapping. In 3D, drag to orbit, right-drag to pan, and scroll to zoom. Drag the borders between panels to resize them.

Select an intact Rainbow Spiral track and set **Spiral layers** under **Properties → Selection**. Enter a number from 1 to 20. Each layer is one complete turn. The editor changes the spiral radius to preserve the track length and placement settings, and the new path is saved with the project.

| Shortcut | Action |
| --- | --- |
| V / P / B / L / S | Select / Freehand / Bezier / Line / Spiral |
| Space | Play or pause from the workspace |
| Delete | Remove the selected anchor, pieces, or tracks |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Ctrl+D | Duplicate the selection |
| Ctrl+S | Save to IndexedDB |

## Simulate

The timeline runs Rapier with a fixed 120 Hz default timestep. Play uses the configured trigger. The hand button in the viewport lets you click a piece to push it. Use pause, step, the playback speed selector, or reset. Scrubbing rebuilds and replays the configured initial scene when moving backward. Interactive click impulses are transient.

Placement warnings flag overlaps, sharp turns, unsupported elevation, and gaps that may stop a chain. For the supplied 6 cm domino, 2.5 cm center spacing is the starting point. For a fixed count, draw a path approximately `(count − 1) × 0.025 m` long before adjusting for turns and endpoint offsets. Reset restores the initial rigid-body poses so you can adjust the layout and try again.

Use Save and Open to work with local projects. Autosave follows changes. The JSON import and download actions transfer the editable initial scene between browsers or computers.

## Render an MP4

1. Open **Production** in the 3D viewport and choose a shot in **Properties → Camera**. The preview uses the production lens and environment while the 3D editor retains its own orbit, pan and zoom. Choose an aspect ratio and optional platform guides in the preview controls.
2. Use **Environment** to set studio lighting, surfaces, shadows and post-processing. Use **Audio** for impact volume and stereo. Enable **Auto Director** under **Camera** to generate shots from the simulation and preview them on the camera timeline. The same tab lets you configure manual keyframes, slow motion and the closing hold.
3. Choose **Export Video**. New projects default to 9:16, 1080 × 1920, and 60 FPS. Choose 30 FPS for a faster render. For a short test, use manual duration and **Ultrafast** encoding. Set a repeatable trigger in Scene, such as First domino or All track starts.
4. Select **Render MP4**. Review the stage, frame counter, ETA, and logs. At completion, play the preview, download the video, or open the output folder. Use the batch export control to queue up to six saved project JSON files.

The server validates and freezes a project at submission. It drives a dedicated Chromium page through the simulation at explicit frame timestamps and streams one frame at a time to FFmpeg. The encoder uses H.264 with `yuv420p` and stereo AAC. Impact timing and stereo placement come from the physics events and production camera. Slow motion remaps the video frames and impact audio on the same timeline. Platform guides appear in the preview only. Output is stored in `output\` with metadata for the video library. The final hold freezes the simulation at the end of the chosen range.

## Samples

| Project | File | Layout |
| --- | --- | --- |
| Rainbow Spiral | `samples\cinematic-rainbow-spiral.domino.json` | 500 pieces, Clean White Studio, cinematic follow |
| Wooden Wave | `samples\wooden-wave.domino.json` | Light oak, ground-level tracking |
| Pastel Heart | `samples\pastel-heart.domino.json` | Pastel Studio, overhead pattern |
| Red vs Blue Race | `samples\red-vs-blue-race.domino.json` | 250 pieces per lane, simultaneous trigger and wide tracking |
| Giant Domino Challenge | `samples\giant-domino-challenge.domino.json` | 24 progressively larger pieces, Industrial Lab, macro tracking and final overview |

Open any sample from the Workspace panel or import its JSON. With the application running on its default port, request the Giant Domino Challenge render from another PowerShell window.

```powershell
npm.cmd run export:sample
```

The sample command writes `output\giant-domino-challenge.cinematic.mp4`. The clip contains 244 frames at 1080 × 1920 and 60 FPS, with H.264 video and stereo AAC collision audio. [Giant Domino Challenge MP4](output/giant-domino-challenge.cinematic.mp4)

## Checks

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run test
npm.cmd run build
npm.cmd run test:e2e
```

The Playwright suite starts a separate local server on port 5174. It checks the editor, project persistence, production preview, camera timeline, and render queue. It renders a short vertical video and uses FFprobe and FFmpeg to verify the media format and impact audio.

The cinematic export was verified at 60 FPS on Windows 11. Windows 10 execution and 4K export verification remain open. [Implementation tracker](TASKS.md)

## Troubleshooting and performance

- **npm shows 407 or timeout**. Use an npm registry available on your network, or correct npm's proxy settings and retry setup. The script accepts `-Registry` to select a mirror for that install.
- **The preview can't initialize WebGL or the render browser fails to start**. Update Chrome or Edge, or install Playwright Chromium with `setup.ps1 -InstallChromium`. The render browser supports software WebGL for offline capture.
- **An export says FFmpeg is unavailable**. Check the tool location with `Get-Command ffmpeg,ffprobe`, set the two executable paths, or copy the binaries to the project-local bin directory.
- **The video is slow to render**. Try 720p, 24 FPS, Low or Medium visual quality, a shorter duration, and a faster CPU encoder preset. Hardware encoding is optional.
- **A large project is slow to edit or simulate**. Start with 100 to 1,000 pieces, lower visual quality, and keep continuous collision detection for scenes that need it. CPU simulation, viewport draw submission time, active bodies, and FPS appear in the timeline.

## Source layout

`apps/web` contains the React editor and offline renderer. `apps/server` owns local requests, jobs, audio mixing, and FFmpeg. `packages/geometry` handles editable paths and arc-length sampling, `packages/core` handles placement, project factories and sound, `packages/shared-types` contains the project schema, and `packages/physics` owns Rapier and event recording. `TASKS.md` tracks implementation and verification.
