# Apertus AR (Meta Quest 3) — Project Handoff Guide

This document brings the next AI assistant up to speed on the repository structure, what was built recently for the **Meta Quest 3 AR frontend**, how it connects to the **shared web frontend** and **Java backend**, and what remains to finish or harden.

---

## 1. Repository Map & Important Rules

Do **not** rename or move top-level submission paths listed in [README.md](README.md) (`README.md`, `technical_report.md`, `challenge_description.md`, `LICENSE`, etc.).

```text
apertus/
├── backend/                     # Java 21 + Spring Boot + LangChain4j + Lucene API (127.0.0.1:8080)
├── frontend/                    # Angular 21 chatbot SPA (127.0.0.1:4200, proxies /api -> 8080)
│   └── src/app/chat-core.ts     # Shared framework-free API/types/validation used by BOTH web & AR
├── frontend-ar/ar/              # Meta Immersive Web SDK (IWSDK 1.2.0) AR app (https://localhost:8081)
├── data/                        # Challenge sample audio/PDFs (use only fictional/public data)
├── README.md                    # Submission rules & backend/Angular startup
└── technical_report.md          # arc42 architecture & backend endpoint contract
```

### Git Branches
- `ar` tracks the AR app and shared chatbot core as ordinary files in the root repository.
- Local AR/photo work was preserved in commit `69ff789`. Upstream `origin/apertus-initial-setup` through `ac41be4` was then merged into `ar`, retaining direct-image questions, thumbnails and view-following UI alongside upstream guardrails, follow-up resolution, language detection and configurable speech transcription.
- The former empty nested repository metadata was backed up outside the project; `frontend-ar/ar` is no longer an independent repository.
- Merge verification: backend Maven package, Angular build, and AR typecheck/build passed. An isolated merged backend returned French for an automatically detected French greeting and computed CHF 370 patient / CHF 630 insurer shares from an amount-only follow-up. Live synthetic photo requests reached the multimodal model: one returned a handoff; another returned CHF 370 with contradictory wording and an ALLOW verdict. Photo-answer quality remains inconsistent despite the preserved direct-image path. The isolated verification server was stopped; restart the normal backend to load the rebuilt JAR.

### Read Before Editing `frontend-ar/ar`
IWSDK has strict conventions (no direct `three` imports, native `*.iwsdk.scene.json` scenes, UIKitML constraints, `getVectorView` for ECS vector fields, etc.). Read these before touching AR code:
- `frontend-ar/ar/AGENTS.md`
- `frontend-ar/ar/src/AGENTS.md`
- `frontend-ar/ar/public/ui/AGENTS.md`
- `frontend-ar/ar/public/scenes/AGENTS.md`

---

## 2. Backend & Shared Frontend Contract

### Java Backend (`backend/`)
- Exposes HTTP JSON endpoints on `127.0.0.1:8080` (`backend/src/main/java/ch/hackapertus/insurance/InsuranceApi.java`):
  - `POST /api/transcribe` — WAV or MP3 audio (up to 5 MiB), optional `?language=de|fr|it|en` -> `{ "transcript": "..." }`
  - `POST /api/extract` — PDF, UTF-8 TXT, PNG or JPEG (up to 5 MiB) -> `{ "text": "..." }`
  - `POST /api/ask` — `{ question, language?, previous?, previousAnswer?, previousAnswerFromDocument?, document?, image? }` -> `{ mode, text, sources, language? }`; `image` is `{ mediaType: "image/jpeg" | "image/png", data: "<raw base64>" }`.
- **Direct photo questions:** AR keeps the captured JPEG in memory and submits its actual bytes with the question to `/api/ask`. No OCR, TXT conversion, or `/api/extract` call occurs for AR photos. PNG/JPEG extraction remains available for the Angular upload flow. Use fictional images without personal data: the complete photo goes to the configured model.
- Configuration lives in `backend/.env` (copy from `backend/.env.example`: `LLM_NAME`, `LLM_BASE_URL`, `LLM_API_KEY`). Note: CSCS endpoint inference fails with HTTP `503` if `LLM_API_KEY` is missing.

### Shared Logic (`frontend/src/app/`)
The AR app does **not** duplicate chatbot protocol or localization logic; it imports directly from `frontend/src/app/`:
- `chat-core.ts` — shared API/types, including `QuestionContext`, `QuestionImage`, `askQuestion(question, context)`, attachment validation and voice transcription. Angular and AR share the same question/context contract.
- `ui-text.ts` — `UI_TEXT` (`en`, `de`, `fr`, `it`).
- `audio.ts` — `recordingToWav` (converts browser `MediaRecorder` WebM/MP4 blobs into mono PCM WAV for `/api/transcribe`).
- `api.config.ts` — relative `/api/*` paths.

`frontend-ar/ar/vite.config.ts` aliases `@frontend` -> `../../frontend/src/app`, permits `server.fs.allow` at repo root, proxies `/api` -> `http://127.0.0.1:8080`, and dedupes `three`, `@pmndrs/uikit`, `@pmndrs/uikit-horizon`, and `@pmndrs/uikit-lucide`.

> **Shared frontend integration:** Angular includes upstream `newChat()`, document follow-up context and image attachments. Shared reply types include `document` mode and optional reply language. Localization retains the assistant/privacy/disclaimer labels still used by AR.

---

## 3. What Was Built in `frontend-ar/ar/`

### World & Scene Configuration
- `frontend-ar/ar/iwsdk.config.json`:
  - `world.xr`: `mode: "ar"`, `offer: "always"`, `features.handTracking: true`
  - `world.features`: `grabbing: true`, `spatialUI: { kit: "horizon", preferredColorScheme: "dark" }`, `locomotion: false`, `physics: false`, `camera: false`, `sceneUnderstanding: false`, `environmentRaycast: false`
  - `dev.emulator`: `device: "metaQuest3"`, `environment: "sunlit_living_room"`
- `frontend-ar/ar/public/scenes/main.iwsdk.scene.json`:
  - `sheet-detector` (`SheetDetector` ECS component)
  - `dialog-handle` (`Dialog Move Handle`, procedural asset `dialog-handle`, `DialogHandle`, `RayInteractable`, `DistanceGrabbable` with `movementMode: "MoveFromTarget"`, `translate: true`, `rotate: true`, `scale: false`, placed at `[0, 0.84, -1.12]`, `rotationDeg: [0, 0, 0]`)
  - `chat-launcher` (`Chat Launcher Dock`, UIKitML `chat-launcher.uikitml`, at `[0, 0.94, -1.12]`, `rotationDeg: [-10, 0, 0]`, `scale: 0.13`)
  - `chatbot-panel` (`Apertus Chatbot Panel`, UIKitML `chatbot.uikitml`, at `[0, 1.46, -1.18]`, `rotationDeg: [-3, 0, 0]`, `scale: 0.135`, `ChatbotState.followView: true`)

### ECS Components & Systems
1. **Entry point (`src/index.ts`) & Manifests (`src/components.ts`, `src/assets.ts`)**
   - Registers `SheetCaptureSystem` then `ChatbotSystem`.
   - Exposes `SheetDetector`, `DialogHandle`, and `ChatbotState` so scene JSON and IWSDK inspector recognize them.

2. **Movable + View-Following HUD (`src/chatbot-system.ts`)**
   - **Follows user view by default in XR:** When entering an immersive XR session with `followView = true`, `syncFollowerState()` attaches IWSDK's `Follower` component to `dialog-handle` (`target: this.player.head`, `FollowBehavior.PivotY`, `maxAngle: 0`, `tolerance: 0`, `speed: 5`, initial `offsetPosition: [0, -0.76, -1.12]`). Zero dead zones keep the floating window following even small movements and turns, with smoothed motion and an upright orientation.
   - **Rigid dock + panel sync:** `ChatbotSystem.update()` preserves the initial relative position and quaternion offsets of `chat-launcher` and `chatbot-panel` relative to `dialog-handle`, so both UI panels move/turn smoothly with the handle.
   - **Grab pauses follow & remembers new offset:** Subscribing to `heldHandles` (`DialogHandle + Grabbed`) removes `Follower` while dragging (`qualify`), then on release (`disqualify`) computes the handle's new clamped position relative to `player.head` yaw (`updateFollowOffsetFromCurrentPose()`) and re-attaches `Follower` if `followView` is still `true`.
   - **Follow / Pinned toggle (`#btn-follow`):** Shown in XR on the dock; toggles `followView` between following the headset view (`Follow`) and staying pinned at a fixed world position (`Pinned`).

3. **One-Shot Photo Attachment (`src/sheet-capture.ts`, `src/chatbot-system.ts`)**
   - Designed for a user holding a printed insurance bill/letter close to the headset ("reading" pose) and pressing **Capture Sheet** (`#btn-capture-sheet` on the dock or `#btn-capture-in-chat` inside the dialog). There is intentionally **no** periodic background screenshot polling.
   - `SheetCaptureSystem.captureOnce(inImmersiveXr)`:
     - Calls `navigator.mediaDevices.getUserMedia` directly (`CAMERA_PERMISSION_TIMEOUT_MS = 25000`), prefers `facingMode: { ideal: 'environment' }` and outward camera labels matching `/back|environment|rear|passthrough|world/iu`.
     - Waits for a single ready video frame, draws it onto an offscreen canvas, and stops all `MediaStreamTrack`s immediately.
   - `ChatbotSystem.captureSheetToChatbot()` encodes the canvas as `sheet-capture.jpg` (JPEG quality 0.9). `attachImage()` holds the photo in memory, replacing any text attachment. An uncropped, aspect-preserving thumbnail fits within 80 x 60 UI units beside the filename, including while uploading. **Voice → Stop** fills the editable question draft; **Send** posts the photo and question together to `/api/ask`. Capturing alone makes no API request. Follow-ups include the previous question/answer when using the same attachment, or no active attachment; replacing the attachment starts fresh context. A failed send retains the photo, preview and draft; Remove/New Chat clears them. Browser PNG/JPEG attachments use the same direct-image path.
   - **2D Camera Pre-Permission Button (`#btn-allow-camera`):** Meta Quest Browser often suppresses or times out system camera permission popups while already inside an immersive WebXR session. When in 2D (`NonImmersive`) and camera permission is not yet granted, the dock shows `#btn-allow-camera` calling `requestPermissionIn2D()`.

4. **UI panels & 2D Companion Helpers**
   - `public/ui/chat-launcher.uikitml`: status pill, `Allow Camera` (2D only when ungranted), `Capture Sheet`, `Follow` toggle (XR only), `Enter XR` / `Exit XR`, and round chat launcher button.
   - `public/ui/chatbot.uikitml`: header (`Apertus support`, `Grab bar to move` hint, `+` new chat, `x` close), `EN/DE/FR/IT` selector, 4 visible message slots (`MAX_VISIBLE_MESSAGES = 4`), attachment chip with remove button, draft box, `Capture Sheet`, `Attach` (2D only), `Voice` / `Stop`, `Type` (2D only), `Send`, disclaimer, and expandable `Privacy` notice.
   - All AR-specific labels/status strings are localized in `src/ar-text.ts`.

---

## 4. Build, Run & Test Commands

### Backend + Index (Terminal 1)
```sh
cd /Users/mac/Documents/apertus/backend
cp .env.example .env   # then set LLM_API_KEY (+ LLM_BASE_URL / LLM_NAME)
mvn package
java -jar target/insurance-assistant.jar ingest
java -jar target/insurance-assistant.jar
```

### AR Checks & Dev Server (Terminal 2)
```sh
cd /Users/mac/Documents/apertus/frontend-ar/ar
npm run typecheck      # tsc --noEmit (covers src/* + imported frontend/src/app/*.ts)
npm run build          # vite build + UIKitML validation -> dist/
npm run dev            # starts IWSDK managed Vite HTTPS server (port 8081) + browser/emulator
```

- **Tested baseline at handoff:**
  - `frontend-ar/ar`: `npm run typecheck` and `npm run build` pass cleanly (exit `0`).
  - `frontend`: `npx tsc --noEmit -p tsconfig.app.json` passes (exit `0`).
  - IWSDK XR emulator checks (Meta Quest 3 / `sunlit_living_room`) verified: `Dialog Move Handle` + dock + panel automatically follow moved headset pose (`Follower` active), `#btn-follow` toggles `ChatbotState.followView`, grabbing removes `Follower` during drag and restores updated `offsetPosition` on release, zero browser console errors.
- **Continuous-follow verification:** In the Quest 3 browser emulator, an 8 cm headset translation previously left the handle at `x = 0`; with zero dead zones it moved to `x = 0.0797 m`. Opening the chat, pinning it during a further headset translation, re-enabling follow, and moving/turning the headset by 5° preserved panel/dock alignment and the follow toggle state. Physical-headset comfort remains to be checked.
- **Initial direct-photo verification:** Quest emulator capture/voice/send controls with simulated media submitted a JPEG plus the transcribed question and made no `/api/extract` request; a failed send retained both for a successful retry. A real packaged backend against a local OpenAI-compatible fixture sent the original PNG and question in both answer/review calls. Invalid MIME/base64/format, empty images and image+document requests returned 400; oversized decoded images returned 413 without inference. Backend packaging, Angular production build and AR typecheck/build passed. Physical-headset testing remains outstanding; live-model verification follows below.
- **Live photo-answer correction:** The configured Apertus 1.5 70B endpoint correctly drafted CHF 370 from a fictional bill, but the old plain-text image review answered the question again instead of returning ALLOW/BLOCK, causing a false handoff. The image review now requires a JSON-schema verdict and still fails closed on BLOCK, malformed/extra/duplicate fields, or truncation. The same image returned the correct document answer after the fix. A simulated-camera capture through the actual AR control, sent to the normal local backend/live model, returned CHF 370 and preserved context on a follow-up. Runtime checks verified the thumbnail during upload, failed-send retention, portrait aspect ratio and Remove/New Chat clearing. Backend package, AR typecheck/build and Angular build passed. Physical Quest camera accuracy remains unverified.
- **Note on AI CLI / Sandbox:** `@iwsdk/cli` runtime commands (`iwsdk dev up/status`, `browser`, `xr`, `ecs`) communicate over Unix sockets in `/tmp/iwsdk-501/`, which may require running outside restricted sandboxes or in a regular terminal. Stop running sessions cleanly with `npm run dev:down`.

### Opening on Physical Meta Quest 3
- Because WebXR, microphone recording, and camera access require HTTPS or `localhost`, expose the dev server via ADB port forwarding (also read `runtime pair-headset` in `frontend-ar/ar/AGENTS.md`):
  ```sh
  adb reverse tcp:8081 tcp:8081
  ```
  Then open `https://localhost:8081/` in Meta Quest Browser (accept the local self-signed certificate warning if shown). Vite's `/api` proxy forwards requests from port `8081` on Quest -> host Vite -> `127.0.0.1:8080` Spring Boot backend, so only port `8081` needs ADB reverse when running on host.

---

## 5. Known Gaps & Recommended Next Work

1. **In-XR text input (virtual keyboard) & file upload in XR**
   - `ChatbotSystem.syncXrControls()` currently hides `#btn-type` and `#btn-attach` inside immersive XR, and `openTypeBar()` only opens the HTML `<form>` overlay in 2D (`NonImmersive`). In XR, users must rely on **Voice**, **Suggestion buttons**, or **Capture Sheet**. If typed input is needed in XR, add an in-scene UIKitML keyboard or WebXR overlay input.

2. **Quest 3 camera permission / passthrough frame reliability**
   - `SheetCaptureSystem` relies on standard `navigator.mediaDevices.getUserMedia` because `iwsdk.config.json` has `world.features.camera: false`. On some Horizon OS / Meta Quest Browser builds, standard `getUserMedia` may either deny/timeout in XR (fixed partly by the 2D `Allow Camera` pre-prompt) or fail to expose outward passthrough cameras unless Quest Browser experimental camera flags / Horizon OS Passthrough Camera Access permissions are enabled. Test `Capture Sheet` on the actual Quest 3 headset with a printed paper sheet (`data/synthetic_leistungsabrechnung.pdf` printed or displayed) and confirm which video device is selected.

3. **Image-capable inference**
   - The configured model endpoint must accept image content and structured replies, including the image-review verdict. Photo requests contain the original image plus the user's question, not extracted document text. Live fictional-bill answering is verified; broader model accuracy and Quest camera quality still need hardware verification.

4. **Live End-to-End Hardware & LLM Testing**
   - Automated checks used the IWSDK Meta Quest 3 emulator (`iwer`) with simulated camera media. Live image answering was checked against the configured model, but the physical paper/camera path still needs:
     1. Live Java backend (`LLM_API_KEY` set) + ingested Lucene index.
     2. Real Meta Quest 3 headset over ADB reverse.
     3. **Capture Sheet** → JPEG attachment; **Voice → Stop** → `/api/transcribe`; **Send** → `/api/ask` with the JPEG and transcribed question together.

5. **UIKit Chat UX Polish (`public/ui/chatbot.uikitml` & `src/chatbot-system.ts`)**
   - Currently only the last `4` messages render (`MAX_VISIBLE_MESSAGES = 4`) in fixed slots without scrollback, and source citations render as flattened plain text rather than selectable links or expandable cards.
