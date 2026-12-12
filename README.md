# Astra Companion (AgyCliAgentUI)

Local Windows Electron companion backed by Antigravity CLI (`agy acp`), with a reactive character stage, custom wallpaper controls, browser-side `bibibobo` audio synthesis, Google Calendar and Drive skills, and persistent cron loop tasks.

## Requirements

- Node.js 22 or newer (`v24.19.0` verified)
- Antigravity CLI (`agy.exe`) installed and signed in (`agy` uses your existing Antigravity plan quota and connected plugins such as `gcalendar` and `gdrive`)

## Architecture

- `shared/` holds Zod schemas for WebSocket commands and events, the 4-state turn reducer (`idle`, `thinking`, `awaiting_permission`, `speaking`), and the dual-channel markdown and speech filter with optional English syllable splitting.
- `server/` spawns `agy.exe acp` over stdio JSON-RPC, relays permission requests, runs the disk-backed cron loop scheduler (`data/loops.json`), and serves the localhost HTTP and WebSocket gateway (`127.0.0.1`).
- `web/` renders the companion stage, custom wallpaper controls, reactive `SpriteAvatarAdapter` behind `AvatarAdapter`, browser-side `BibiboboVoiceOutput` behind `VoiceOutput`, frosted-glass transcript drawer, Tweak Studio, and Loops panel.
- `electron/` bundles `electron/src/main.ts` and the bridge server into `electron/dist/main.cjs` via `esbuild` and packages a standalone Windows portable `.exe` via `electron-builder`.

## Commands

```powershell
npm.cmd install
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
npm.cmd run start:electron
npm.cmd run package:exe
```

Packaged executables are written to `release/AstraCompanion-<version>-portable.exe` and `release/win-unpacked/AstraCompanion.exe`.

## Attribution

Browser character speech synthesis in `web/src/audio/bibibobo.ts` is derived from [hakihakii/bibibobo](https://github.com/hakihakii/bibibobo) under the MIT License.
