# Domino Studio — Implementation Tracker

Phase 1 is the current scope. Check an implementation task only after its behavior is verified. Open Phase 2 after the Phase 1 acceptance workflow passes on Windows.

## Baseline

- [x] Inspect the target directory. `D:\Personal\Domino` is empty and has no Git repository.
- [x] Inventory the development machine. Windows build 22631 x64, Node.js 24.22.1, npm 11.19.1, Git 2.33.0, Chrome and Edge available. FFmpeg and FFprobe were not found on PATH or in the common locations checked.
- [x] Record the implementation order, architectural decisions, and technical risks.
- [x] Pin direct dependencies, generate the lockfile, and complete a Windows `npm ci`.
- [x] Verify the project-local Windows FFmpeg and FFprobe binaries and the H.264 and AAC encoders.

## Phase 1

1. [x] Establish the Vite/React/TypeScript workspace, Tailwind and shadcn/ui button, linting, Vitest and Playwright. Build, strict type checking, and lint pass.
2. [x] Implement and test geometry, placement, orientation, manual overrides, overlap detection, global budgets, seeded colors, and versioned serialization.
3. [x] Exercise the desktop drawing, anchor editing, palette, project save/reload, and 100/500-piece counts in Playwright.
4. [x] Connect instanced Three.js rendering to fixed-step Rapier. Test the known-good 24-piece chain, exact reset, repeated output, and pause/resume in the browser.
5. [x] Trigger an export through the editor in Playwright and check the result with FFprobe and FFmpeg. The clip is 1080 × 1920 at 30 FPS with H.264 `yuv420p` and audible AAC collision audio.
6. [x] Provide and simulate three editable sample projects. Provide Windows setup and launch scripts and the operating guide.
7. [x] Render and verify `output/giant-domino-chain.sample.mp4` from the Windows production build. FFprobe measured 62 frames at 1080 × 1920, 30 FPS, and 2.067 seconds. Chrome played the video from the loopback server. Cancelling a separate job released its slot and cleaned the temporary output.

## Architecture decisions

- Use npm workspaces under this directory. The React application lives in `apps/web`, the loopback Node backend in `apps/server`, and pure geometry, shared schemas, and the simulation runtime in separate packages.
- Store world positions and dimensions in meters, time in seconds, and persisted angles in radians. Store editable anchors, curve handles, placement settings, and individual overrides. Derive rendered transforms and placement warnings from the editable project.
- Share Zod schemas across import, IndexedDB persistence, and export. Version serialization and validate saved projects at the boundary. Keep editor state and undo history in Zustand, with physics state outside React render updates.
- Use Rapier WASM for dynamic rigid bodies with cuboid colliders, contact forces, and a default 120 Hz timestep. Build both live and offline simulations from the same validated initial state, with deterministic insertion order and a fixed seed. Detect falls from orientation and keep stable body IDs for audio and playback.
- Use GPU instances in React Three Fiber. Keep the editor camera independent of the export camera. Advance offline physics and camera state at explicit output timestamps and capture one frame at a time with Chromium. Stream PNG frames with backpressure to FFmpeg and derive audio from the recorded collision timestamps.
- Make Windows setup check for FFmpeg and FFprobe via explicit configuration, project-local tools, and PATH. Run FFmpeg with argument arrays and controlled output paths. Bind the server to loopback and keep render inputs and output paths inside the local job lifecycle.

## Risks and verification

| Risk | Verification or mitigation |
| --- | --- |
| npm access | The configured registry initially timed out. Installed using a reachable mirror and verified tarball integrity. The lockfile uses canonical npm package URLs. |
| Dependency compatibility | Clean install, strict type checking, lint, Vitest, Playwright and the Vite build passed on Node.js 24 with Windows 11. Native Windows 10 verification remains open. |
| Chain reliability | The known-good chain passed with identical initial poses after reset and deterministic replay. Separate Rapier runs toppled all pieces in the Rainbow Spiral (500), Domino Race (500), and Giant Domino Chain (24). |
| Windows Chromium WebGL | The browser workflow used installed Chrome on Windows. The export test validated that Chromium produced frames and FFmpeg encoded 1080p H.264 and AAC. |
| Export cost | The job streams one JPEG frame at a time and mixes timestamped impacts. FFmpeg receives explicit limited-range YUV conversion. Export speed and hardware support depend on the machine. |
| Scale | Verified exact placement for 10,000 pieces separately from real-time rendering. Large-scene render and physics benchmarks remain open. |

## Later phases

- [ ] Phase 2 — Branch editing, physics objects and ball triggers, camera shots and keyframes, chain-following camera, background music, text overlays and safe-area guides, SVG import, and library thumbnails. A local rendered-video list and a 60 FPS setting exist. The 60 FPS pipeline has not been verified.
- [ ] Phase 3 — Supported multi-level layouts, advanced visual effects, batch rendering, performance benchmarks, local social metadata suggestions, 4K verification, and the remaining track templates.
- [ ] Persist an interactive trigger recording for offline rendering and seeking. Phase 1 replays configured project triggers.
