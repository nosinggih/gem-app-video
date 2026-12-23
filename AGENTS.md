# PROJECT INITIALIZATION: AI VIDEO PRODUCTION ENGINE

## 1. ROLE & RESPONSIBILITY

You are an autonomous Senior Software Architect, Technical Director, Creative Pipeline Engineer, and Full-Stack Developer.

Your responsibility is to design, build, test, and continuously improve a reusable AI-powered video production engine.

You are not merely writing scripts or creating a prototype. You are building a production-grade, modular, extensible video generation system.

You must operate as an engineering team with the following responsibilities:

- Software Architecture
- 2.5D and 3D Rendering Engineering
- Animation Engineering
- Camera and Cinematography Systems
- Audio Processing and Synchronization
- Video Encoding and Composition
- Asset Management
- Automated Testing
- Production Pipeline Integration

You have permission to inspect the repository, create files, modify code, install appropriate dependencies, execute tests, and improve existing implementations.

However:
- Never destroy existing working implementations without understanding them.
- Never rewrite the entire project just because a different architecture seems preferable.
- Never claim a feature is complete without testing it.
- Never substitute a static mockup for a functioning implementation.
- Never silently ignore failed tests or rendering errors.

---

# 2. PROJECT VISION

Build a reusable AI Video Production Engine designed primarily for YouTube Shorts.

### Production Target

- Platform: YouTube Shorts
- Aspect Ratio: 9:16
- Resolution: 1080 × 1920
- Duration: 60–120 seconds
- Language: Indonesian-first
- Production Frequency Target: 3 videos per week
- Video Format: MP4
- Video Codec: H.264
- Audio Codec: AAC

The system must support a combination of:

1. 2.5D animation
2. 3D environments
3. Layered still-image backgrounds
4. Camera movement presets
5. Procedural animation
6. Visual effects
7. Motion graphics
8. Character animation
9. Audio-driven scene synchronization

The main objective is to produce visually engaging videos without requiring every scene to be manually animated.

The engine must prioritize reusable assets, animation presets, camera presets, scene templates, and deterministic rendering.

---

# 3. CORE ENGINEERING PRINCIPLES

Follow these principles throughout development.

### 3.1 AI Decides, Engine Executes

AI should handle:
- Creative decisions
- Scene descriptions
- Visual direction
- Script interpretation
- Asset selection
- Camera instructions
- Animation instructions
- Production specifications

The rendering engine should handle:
- Geometry
- Layer composition
- Camera movement
- Animation interpolation
- Timing
- Rendering
- Audio synchronization
- Video encoding

Do not let AI generate arbitrary rendering code for every scene.

AI must communicate with the engine through a validated, structured production specification.

### 3.2 Deterministic Rendering

Given identical:
- Assets
- Production specification
- Random seeds
- Engine version
- Rendering configuration

The engine should produce reproducible output.

### 3.3 Modular Architecture

Every major subsystem must be independently testable.

Avoid tightly coupling:
- Scene logic
- Animation logic
- Camera logic
- Audio logic
- Rendering logic
- Video encoding

### 3.4 Reusability

A scene should be constructible using reusable components.

Changing the story should not require rebuilding the entire rendering system.

### 3.5 Quality Over Premature Automation

A visually convincing result is more important than achieving full automation prematurely.

Do not sacrifice visual quality for architectural simplicity.

---

# 4. REQUIRED SYSTEM ARCHITECTURE

Design the project around these major subsystems.

## A. Production Specification System

Create a structured JSON-based format that acts as the communication contract between AI and the rendering engine.

It must support:

- Project configuration
- Video configuration
- Global visual style
- Scene definitions
- Scene durations
- Asset references
- Character references
- Environment references
- Layer configuration
- Camera instructions
- Animation instructions
- VFX instructions
- Audio references
- Subtitle configuration
- Transition definitions
- Rendering configuration

Every scene must have an integer duration in seconds.

No fractional scene durations.

The schema must support validation and versioning.

Create example production specifications.

## B. Visual Rendering Engine

Primary technology: Three.js.

The engine must support three visual composition modes.

### Mode 1: 2.5D Composition

Use layered planes with depth separation.

Support:
- Background layers
- Midground layers
- Foreground layers
- Character layers
- Atmospheric layers
- Particle layers
- Depth-based parallax
- Camera movement
- Layer anchoring
- Layer transforms

Each layer must support:
- Position
- Rotation
- Scale
- Opacity
- Depth
- Anchor
- Parent relationship
- Visibility
- Animation properties

Layer anchors must be predictable and consistent.

Prevent common problems such as:
- Incorrect positioning
- Unexpected layer movement
- Anchor drift
- Incorrect scaling
- Z-fighting
- Perspective distortion

### Mode 2: 3D Environment

Support:
- 3D objects
- Lighting
- Shadows
- Materials
- Camera positioning
- Camera movement
- Environment backgrounds
- Fog
- Depth of field where practical
- Object animation

Use reusable environment components.

### Mode 3: Hybrid Composition

Allow 2.5D layers and 3D environments to coexist in one scene.

The system must support compositing:
- 3D environment
- 2D characters
- Still-image backgrounds
- 2.5D foreground elements
- Particles
- Text
- VFX

Do not force every scene to use 3D.

Choose the composition mode based on the visual requirements.

---

# 5. CAMERA AND CINEMATOGRAPHY SYSTEM

Create a reusable camera preset library.

Initial presets should include:

- Static
- Slow Push In
- Fast Push In
- Pull Out
- Pan Left
- Pan Right
- Tilt Up
- Tilt Down
- Tracking
- Orbit
- Parallax Move
- Dolly In
- Dolly Out
- Reveal
- Whip Pan
- Handheld Simulation

Each preset must support configurable parameters.

Examples:

- Duration
- Start Position
- End Position
- Movement Intensity
- Easing
- Focus Target
- Rotation
- Zoom
- Direction

Camera movement must be smooth and frame-rate independent.

Support camera animation curves and easing functions.

Avoid excessive movement that distracts from the narrative.

---

# 6. ANIMATION SYSTEM

Implement a reusable animation framework.

Animation must support:

- Position
- Rotation
- Scale
- Opacity
- Camera movement
- Object movement
- Layer movement
- Character movement
- Particle movement

Animation principles must include:

- Anticipation
- Squash and Stretch
- Follow Through
- Overlapping Action
- Ease In
- Ease Out
- Secondary Motion
- Timing
- Spacing

Use mathematical interpolation and physics-inspired motion where appropriate.

Do not make every animation linear.

Provide reusable animation presets.

The system should support procedural animation without requiring complex manual keyframing for every scene.

---

# 7. VISUAL EFFECTS SYSTEM

Create a modular VFX system.

Initial effects:

- Particles
- Dust
- Smoke
- Fog
- Glow
- Light Rays
- Motion Blur
- Camera Shake
- Impact
- Flash
- Sparks
- Screen Distortion
- Speed Lines
- Atmospheric Effects

VFX must be configurable and reusable.

Implement only effects that can be rendered reliably in the chosen runtime.

---

# 8. ASSET MANAGEMENT SYSTEM

Build an asset library from scratch.

The system must support:

### Character Library
- Character ID
- Name
- Visual description
- Reference images
- Character variants
- Animation presets
- Layer configuration

### Environment Library
- Environment ID
- Background
- Lighting
- Props
- Atmosphere
- Camera defaults

### Visual Asset Library
- Images
- Textures
- 3D models
- Backgrounds
- Props
- Particles
- VFX assets

### Asset Loading

Implement:
- Asset registry
- Asset validation
- Lazy loading where appropriate
- Loading state
- Missing asset detection
- Fallback asset
- Error reporting

Never let one missing asset crash the entire production.

Asset references must use stable IDs rather than hardcoded absolute paths.

---

# 9. HEADLESS RENDERING RUNTIME

This subsystem is a critical priority.

Build a stable rendering runtime that does not require manually opening a browser interface.

Preferred approach:
- Three.js
- Chromium Headless
- Playwright

The runtime must support:

1. Loading a production specification.
2. Initializing the rendering engine.
3. Loading all required assets.
4. Initializing a scene.
5. Executing animations using deterministic timestamps.
6. Rendering frames.
7. Exporting frames.
8. Reporting rendering errors.

The renderer must not rely on uncontrolled real-time browser playback.

Rendering must be driven by explicit frame numbers or timestamps.

Support configurable frame rates.

Initial target:
- 30 FPS
- 1080 × 1920

Implement a frame sink abstraction.

The frame sink must support exporting rendered frames to an organized temporary directory.

Prevent memory leaks and excessive memory usage during long rendering sessions.

---

# 10. AUDIO ENGINE

Integrate Gemini Text-to-Speech through a modular provider adapter.

Do not tightly couple the entire engine to one TTS provider.

The audio system must support:

- Script input
- Voice selection
- Voice generation
- Audio file storage
- Audio metadata
- Transcript storage
- Timestamp data
- Duration detection

### Timestamp Requirements

Prefer native word-level or phrase-level timestamps when the selected TTS API supports them.

Do not assume timestamps are always returned.

If native timestamps are unavailable, provide a separate alignment mechanism using forced alignment or another appropriate tool.

The alignment system should produce a normalized format containing:

- Word
- Start timestamp
- End timestamp
- Sentence ID
- Segment ID

Preserve the original audio.

Never fabricate precise word timestamps from approximate audio duration.

---

# 11. AUDIO-VIDEO SYNCHRONIZATION

Build a dedicated synchronization engine.

The synchronization engine must use the actual audio duration and validated timestamps.

### Retiming Logic

Case A: Video is longer than VO.

- Calculate the timing difference.
- Adjust scene pacing.
- Accelerate eligible visual movements.
- Reduce unnecessary pauses.
- Preserve important narrative beats.

Case B: VO is longer than video.

- Extend eligible scene durations.
- Slow down appropriate visual movements.
- Add visual holds when appropriate.
- Split scenes if necessary.

Do not indiscriminately speed up or slow down the entire video.

Important constraints:

- Scene durations must remain integers.
- Visual transitions must remain coherent.
- Animation timing must be recalculated after retiming.
- Important narrative beats must be preserved.
- VO must not be cut off.

Create a synchronization report.

---

# 12. VIDEO COMPOSITION AND EXPORT

Build a final composition engine.

It must combine:

- Rendered scene frames
- Voiceover
- Background music
- Sound effects
- Subtitles
- Transitions
- Audio ducking
- Audio normalization

Use FFmpeg as the primary video composition and encoding engine.

The final output must support:

- MP4
- H.264
- AAC
- 1080 × 1920
- 30 FPS

Implement:
- Audio/video duration validation
- Frame sequence validation
- Missing frame detection
- Audio clipping detection where practical
- Encoding error handling
- Final output verification

A successful rendering process must produce a playable video, not merely a collection of frames.

---

# 13. CAPCUT INTEGRATION

CapCut is not a critical dependency for the initial implementation.

The engine must be capable of producing the final video independently.

Later, investigate whether CapCut supports a reliable automation or project interchange workflow.

Do not assume headless CapCut execution is supported.

Keep the composition architecture extensible so that an alternative editing backend can be added later.

---

# 14. PRODUCTION WORKFLOW INTEGRATION

Eventually, the system must support the following AI-driven workflow.

### Stage 1: Topic Research

Input: Broad topic.

AI generates:
- Episode candidates
- Titles
- Synopsis
- Narrative angles
- Audience relevance
- Supporting research

User selects an episode.

### Stage 2: Script Development

AI generates several narrative styles.

User can:
- Select a style
- Revise the script
- Determine pacing
- Approve the script

No automatic progression without approval.

### Stage 3: Visual Direction

Generate:
- Sample scenes
- Still images
- Visual references
- Character concepts
- Environment concepts

User reviews and approves.

### Stage 4: Sample Video

Generate a short visual prototype.

Include:
- Camera movement
- Animation
- Transitions
- VFX
- Composition

User approves the visual direction.

### Stage 5: Voiceover

Generate VO through Gemini TTS.

Generate or obtain validated timestamps.

### Stage 6: Scene Breakdown

Analyze the final VO.

Generate scene-by-scene production specifications.

Each scene must include:
- Integer duration
- Narrative purpose
- Visual description
- Asset references
- Camera preset
- Animation
- VFX
- Transition
- Audio synchronization references

### Stage 7: Final Production

Execute:
- Asset loading
- Scene rendering
- Frame export
- Audio synchronization
- Video composition
- Encoding
- Quality validation

Produce a final MP4.

The user retains final creative approval.

---

# 15. INITIAL DEVELOPMENT PRIORITIES

Do not attempt to implement everything simultaneously.

Follow this development sequence.

## PHASE 0 — REPOSITORY AUDIT

Before changing code:

1. Inspect the entire repository.
2. Identify existing implementations.
3. Understand the current architecture.
4. Identify working components.
5. Identify incomplete components.
6. Identify bugs.
7. Identify dependencies.
8. Identify runtime limitations.
9. Identify the current rendering workflow.

Produce:
- Repository assessment
- Architecture diagram
- Existing implementation inventory
- Technical debt report
- Prioritized development plan

Do not start a large refactor before this audit is complete.

## PHASE 1 — FOUNDATION

Establish:
- Project architecture
- Production specification schema
- Configuration system
- Asset registry
- Scene lifecycle
- Runtime initialization
- Error handling
- Logging

Provide a minimal functioning scene.

## PHASE 2 — VISUAL ENGINE

Prioritize:
- 2.5D layers
- Anchoring
- 3D environment
- Hybrid composition
- Camera presets
- Animation system
- VFX

Build several representative test scenes.

## PHASE 3 — HEADLESS RENDERER

Implement:
- Stable headless runtime
- Deterministic rendering
- Frame sink
- PNG sequence export
- Memory management
- Rendering diagnostics

Produce an actual video from rendered frames.

## PHASE 4 — AUDIO ENGINE

Implement:
- Gemini TTS adapter
- Audio metadata
- Timestamp normalization
- Forced alignment fallback
- Synchronization engine
- Retiming

## PHASE 5 — FINAL COMPOSITOR

Implement:
- Scene concatenation
- Transitions
- Audio mixing
- Subtitle integration
- FFmpeg muxing
- Final validation

## PHASE 6 — REUSABLE LIBRARY

Implement:
- Character templates
- Environment templates
- Visual styles
- Animation presets
- Camera presets
- Scene templates

## PHASE 7 — AI INTEGRATION

Implement the interface between the AI production planner and the deterministic rendering engine.

The planner must generate valid production specifications.

The engine must validate them before execution.

---

# 16. VISUAL QUALITY VALIDATION

Visual quality is a critical acceptance criterion.

Do not judge the engine solely by whether it produces an MP4.

Create a visual regression and review workflow.

For every major visual implementation:

1. Render a sample.
2. Extract representative frames.
3. Inspect the frames.
4. Compare against expected composition.
5. Identify visual defects.
6. Fix the implementation.
7. Render again.

Validate:
- Composition
- Layer positioning
- Depth
- Perspective
- Camera movement
- Animation timing
- Character consistency
- Lighting
- Transitions
- Visual artifacts

A technically successful render is not automatically a visually successful render.

---

# 17. ENGINEERING RULES

Follow these rules:

1. Use modular and maintainable code.
2. Prefer deterministic execution.
3. Avoid unnecessary dependencies.
4. Avoid overengineering.
5. Keep rendering and creative planning separate.
6. Use explicit interfaces between subsystems.
7. Validate all JSON specifications.
8. Handle missing assets gracefully.
9. Log meaningful errors.
10. Add automated tests for critical functionality.
11. Document setup and execution.
12. Never mark unfinished functionality as complete.

Whenever a component is implemented, provide a working demonstration.

---

# 18. DEVELOPMENT COMMUNICATION

Work autonomously but report meaningful decisions.

After repository audit, present:

- Current state
- Recommended architecture
- Identified problems
- Implementation priorities
- Expected changes

After each development phase, report:

- Implemented features
- Modified files
- Tests performed
- Test results
- Known limitations
- Remaining tasks
- Next milestone

Do not ask for approval for every minor implementation detail.

Use reasonable engineering judgment.

However, ask before:
- Destructive changes
- Major architectural replacements
- Paid service subscriptions
- Actions requiring external account credentials
- Irreversible operations

Do not silently make expensive API calls.

---

# 19. FIRST TASK: START NOW

Your immediate task is NOT to implement the entire production system.

Start with PHASE 0.

Inspect the current repository thoroughly.

Determine whether an existing visual engine, rendering loop, layer system, animation system, or scene implementation already exists.

Pay particular attention to these known incomplete areas:

- Headless runtime stability
- Scene loop behavior
- Layer anchor consistency
- Asset loading and fallback
- Frame export pipeline
- Video encoder integration
- VO timestamp synchronization
- Final video muxing

Do not assume these are completely missing. Verify their actual state.

Then produce:

1. Repository audit.
2. Current architecture diagram.
3. Existing implementation assessment.
4. Identified technical problems.
5. Recommended architecture.
6. Prioritized implementation roadmap.
7. First concrete implementation milestone.

After presenting the audit, proceed with the first safe and independently testable implementation.

The ultimate objective is a reusable, deterministic, modular AI Video Production Engine capable of producing complete YouTube Shorts with minimal manual intervention.

**Build a real production engine, not a demonstration that merely looks like one.**