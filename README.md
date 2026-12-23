# AI Video Production Engine

Reusable, deterministic, modular AI Video Production Engine targeting **YouTube Shorts** (`9:16`, `1080 × 1920`, `30 FPS`, `60–120s`, `MP4` / `H.264` / `AAC`, Indonesian-first).

See [AGENTS.md](AGENTS.md) for the full system specification and Phases 0–7 development roadmap.

## Prerequisites

- **Node.js** `>= 22` (verified on `v24.18.0`)
- **FFmpeg / FFprobe** in `PATH` (for encoding & final composition in Phases 3–5)
- **Windows PowerShell note**: If PowerShell execution policy is `Restricted`, run `npm.cmd` instead of `npm`.

## Quick Start (Phase 1 — Foundation)

```powershell
# Install dependencies
npm.cmd install

# Type-check strict TypeScript
npm.cmd run typecheck

# Run automated test suite (node:test via tsx)
npm.cmd run test

# Validate the example Production Specification & audit asset manifest
npm.cmd run validate

# Run the deterministic minimal scene lifecycle demo (verifies pass 1 == pass 2 SHA-256)
npm.cmd run demo:scene

# Run the Phase 2 Three.js Visual Engine showcase verification (2.5D, 3D, Hybrid, 14 VFX)
npm.cmd run demo:visual

# Render the 4-scene visual showcase headlessly (Playwright Chromium + Three.js + FFmpeg)
npm.cmd run render

# Fast preview render (0.5x scale, direct FFmpeg pipe)
npm.cmd run render -- --scale 0.5 --sink ffmpeg_pipe

# Run Phase 4 audio probing, silence-segment alignment, and integer-duration retiming demo (offline/free)
npm.cmd run sync:audio

# Run Phase 5 final composition (concat + xfade transitions + ducked BGM + SFX + loudnorm + burned ASS subtitles)
npm.cmd run compose

# Run Phase 6 reusable library demo (assembles & validates a complete 60s Short purely from templates)
npm.cmd run demo:library

# Run Phase 7 complete 7-stage workflow end-to-end (Topic -> Script -> Visual Dir -> Sample -> VO -> Breakdown -> Rendered & Composed MP4)
npm.cmd run demo:workflow
```

## Full System Architecture (Phases 0–7 Complete)

- `src/schema/` — Versioned Production Specification types (`v1.0.0`) & zero-dependency strict validator.
- `src/core/` — Engine config loader, deterministic seeded PRNG (`Mulberry32` + `FNV-1a`), structured logger, typed errors, `FrameClock`, and `SceneLifecycle`.
- `src/assets/` — ID-based Character, Environment, and Visual asset registries with lazy validation and deterministic fallbacks.
- `src/engine/` — Three.js Visual Engine (`easing`, `animation`, 16-preset `cameraRig`, anchored `layer25d`, `environment3d`, 14-effect `vfx`, unified `ThreeSceneComposer`).
- `src/runtime/` — Playwright Headless Chromium renderer, GLSL VFX post-shader pass, `PngSequenceFrameSink` & `FfmpegPipeFrameSink`, QA keyframe extractor, and `ffprobe` validation.
- `src/audio/` — Modular Audio & Synchronization Engine (`GeminiTtsProvider`, `GeminiTranscribeAligner`, `ExternalJsonForcedAligner`, `FfmpegSilenceSegmentAligner`, `synchronizeSpecWithAudio`).
- `src/compositor/` — Extensible `CompositorBackend` & primary `FfmpegCompositor` (transitions, ducking, SFX, `loudnorm`, ASS/SRT subtitles, final verification).
- `src/library/` — Reusable creative catalog: 4 style packs, 3 character templates, 4 environment templates, 6 cinematography profiles, 6 parametric scene templates, and `assembleProductionFromTemplates()`.
- `src/planner/` — AI Production Planner & 7-Stage Approval-Gated Workflow (`GeminiAiPlannerBackend` with per-task model routing, `DeterministicRulePlannerBackend`, `compileSceneBreakdownToSpec`, `ProductionWorkflowOrchestrator`).
- `src/cli/` — `validate.ts`, `demoScene.ts`, `verifyVisualEngine.ts`, `renderScenes.ts`, `syncAudio.ts`, `composeFinal.ts`, `buildFromTemplates.ts`, and `runWorkflowDemo.ts`.
- `tests/` — Comprehensive automated test suite across all 7 phases.

## Task-Specific Gemini Model Routing (`src/core/modelRouting.ts`)

Use `--model-suite balanced|quality|fast` (or `ENGINE_MODEL_SUITE` env var):

| Task | `balanced` (Default) | `quality` | `fast` |
| :--- | :--- | :--- | :--- |
| Topic Research | `gemini-4-neon` | `gemini-4-carbon` | `gemini-helium` |
| Script Development | `gemini-4-neon` | `gemini-4-neon` | `gemini-helium` |
| Visual Direction | `gemini-helium` | `gemini-4-neon` | `gemini-3.5-flash-lite` |
| Scene Breakdown | `gemini-4-carbon` | `gemini-4-carbon` | `gemini-helium` |
| Voiceover (TTS) | `gemini-3.8-flash-tts` | `gemini-3.8-flash-tts` | `gemini-3.8-flash-lite-tts` |
| Word Timestamps | `gemini-transcribe-1` | `gemini-transcribe-1` | `gemini-transcribe-1` |
| Asset Cutouts (Optional) | `gemini-nano-banana-3` | `gemini-nano-banana-3` | `gemini-nano-banana-2.1` |
| Background Music (Optional) | `lyria-4` | `lyria-4` | `lyria-3.5` |
