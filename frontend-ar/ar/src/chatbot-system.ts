import { recordingToWav } from '@frontend/audio';
import {
  appendTranscriptToDraft,
  askQuestion,
  type AttachedDocument,
  ChatApiError,
  extractDocument,
  type Language,
  MAX_QUESTION_LENGTH,
  MAX_FILE_BYTES,
  type Message,
  type QuestionImage,
  STT_DIALECTS,
  type SttDialect,
  transcribeAudio,
  validateAttachmentFile,
} from '@frontend/chat-core';
import { UI_TEXT } from '@frontend/ui-text';
import {
  createSystem,
  Entity,
  Euler,
  FollowBehavior,
  Follower,
  Grabbed,
  Quaternion,
  type UIKit,
  UIKitMLAsset,
  Vector3,
  VisibilityState,
} from '@iwsdk/core';
import { AR_TEXT } from './ar-text.js';
import { ChatbotState } from './chatbot-component.js';
import { SheetCaptureSystem } from './sheet-capture.js';
import { DialogHandle, SheetCaptureStatus } from './sheet-component.js';

const MAX_VISIBLE_MESSAGES = 4;
const LANGUAGES: readonly Language[] = ['en', 'de', 'fr', 'it'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg'] as const;
const DEFAULT_FOLLOW_OFFSET: [number, number, number] = [0, -0.76, -1.12];

function toUiKitText(value: string): string {
  return value
    .replace(/\u2026/gu, '...')
    .replace(/[\u2018\u2019]/gu, '\'')
    .replace(/\u00b7/gu, '-');
}

/**
 * Spatial Apertus support chatbot system directly powered by /frontend logic
 * (chat-core, ui-text, audio), movable via DialogHandle, and connected to
 * one-shot camera capture with direct image questions.
 */
export class ChatbotSystem extends createSystem({
  chatbot: { required: [ChatbotState] },
  handles: { required: [DialogHandle] },
  heldHandles: { required: [DialogHandle, Grabbed] },
}) {
  private language: Language = 'en';
  private speechDialect: SttDialect = 'auto';
  private open = false;
  private busy = false;
  private recording = false;
  private privacyOpen = false;
  private followView = true;
  private isGrabbingHandle = false;
  private messages: Message[] = [];
  private draft = '';
  private status = '';
  private error = '';
  private documentData: AttachedDocument | null = null;
  private imageData: {
    name: string;
    image: QuestionImage;
    previewWidth: number;
    previewHeight: number;
  } | null = null;
  private replyAttachment: AttachedDocument | typeof this.imageData | undefined = null;

  private recorder?: MediaRecorder;
  private stream?: MediaStream;
  private captureId = 0;

  private handleEntity: Entity | null = null;
  private launcherEntity: Entity | null = null;
  private chatEntity: Entity | null = null;
  private launcherPanel: UIKitMLAsset | null = null;
  private chatPanel: UIKitMLAsset | null = null;

  // Relative offset tracking so grabbing DialogHandle moves both dock and dialog
  private readonly launcherOffset = new Vector3();
  private readonly launcherRotOffset = new Quaternion();
  private readonly chatOffset = new Vector3();
  private readonly chatRotOffset = new Quaternion();
  private readonly lastHandlePos = new Vector3();
  private readonly lastHandleQuat = new Quaternion();
  private readonly invHandleQuat = new Quaternion();
  private readonly followOffset: [number, number, number] = [
    ...DEFAULT_FOLLOW_OFFSET,
  ];
  private readonly tempHeadPos = new Vector3();
  private readonly tempHeadQuat = new Quaternion();
  private readonly tempHeadEuler = new Euler();
  private readonly tempDelta = new Vector3();
  private hasHandleOffsets = false;

  // Launcher UI elements
  private sheetStatusDot: UIKit.Container | null = null;
  private sheetStatusText: UIKit.Text | null = null;
  private allowCamBtn: UIKit.Container | null = null;
  private allowCamBtnLabel: UIKit.Text | null = null;
  private captureBtnLabel: UIKit.Text | null = null;
  private followBtn: UIKit.Container | null = null;
  private followBtnIcon: UIKit.Container | null = null;
  private followBtnLabel: UIKit.Text | null = null;
  private xrBtn: UIKit.Container | null = null;
  private xrBtnLabel: UIKit.Text | null = null;
  private exitBtn: UIKit.Container | null = null;
  private exitBtnLabel: UIKit.Text | null = null;
  private launcherIconOpen: UIKit.Container | null = null;
  private launcherIconClose: UIKit.Container | null = null;

  // Chatbot UI elements
  private chatCard: UIKit.Container | null = null;
  private chatTitle: UIKit.Text | null = null;
  private moveHint: UIKit.Text | null = null;
  private assistantLabel: UIKit.Text | null = null;
  private langButtons = new Map<
    Language,
    { btn: UIKit.Container; label: UIKit.Text }
  >();
  private dialectButtons = new Map<SttDialect, { btn: UIKit.Container; label: UIKit.Text }>();
  private speechDialectLabel: UIKit.Text | null = null;
  private emptyState: UIKit.Container | null = null;
  private welcomeText: UIKit.Text | null = null;
  private suggestionTexts: Array<UIKit.Text | null> = [null, null];
  private messagesList: UIKit.Container | null = null;
  private messageSlots: Array<{
    row: UIKit.Container;
    label: UIKit.Text;
    bubble: UIKit.Container;
    text: UIKit.Text;
    file: UIKit.Text;
    sources: UIKit.Text;
  }> = [];
  private thinkingText: UIKit.Text | null = null;
  private statusText: UIKit.Text | null = null;
  private errorText: UIKit.Text | null = null;
  private attachmentChip: UIKit.Container | null = null;
  private attachmentName: UIKit.Text | null = null;
  private attachmentPreview: UIKit.Image | null = null;
  private previewedImage: QuestionImage | null = null;
  private draftText: UIKit.Text | null = null;
  private clearDraftBtn: UIKit.Container | null = null;
  private clearDraftLabel: UIKit.Text | null = null;
  private captureInChatLabel: UIKit.Text | null = null;
  private attachBtn: UIKit.Container | null = null;
  private voiceBtn: UIKit.Container | null = null;
  private voiceMicIcon: UIKit.Container | null = null;
  private voiceStopIcon: UIKit.Container | null = null;
  private voiceLabel: UIKit.Text | null = null;
  private typeBtn: UIKit.Container | null = null;
  private typeBtnLabel: UIKit.Text | null = null;
  private sendBtn: UIKit.Container | null = null;
  private disclaimerText: UIKit.Text | null = null;
  private privacyLabel: UIKit.Text | null = null;
  private privacyBody: UIKit.Text | null = null;

  // 2D browser companion inputs outside XR
  private fileInput: HTMLInputElement | null = null;
  private typeBar: HTMLFormElement | null = null;
  private typeInput: HTMLInputElement | null = null;

  private sheetCapture: SheetCaptureSystem | null = null;

  init(): void {
    this.handleEntity = this.world.getSceneEntity('dialog-handle') ?? null;
    this.launcherEntity = this.world.getSceneEntity('chat-launcher') ?? null;
    this.chatEntity = this.world.getSceneEntity('chatbot-panel') ?? null;
    this.launcherPanel =
      this.world.getSceneObject<UIKitMLAsset>('chat-launcher') ?? null;
    this.chatPanel =
      this.world.getSceneObject<UIKitMLAsset>('chatbot-panel') ?? null;

    try {
      this.sheetCapture = this.world.getSystem(SheetCaptureSystem) ?? null;
    } catch {
      this.sheetCapture = null;
    }

    this.captureHandleOffsets();
    this.bindLauncherControls();
    this.bindChatbotControls();
    this.setupBrowserCompanion();

    if (this.sheetCapture) {
      this.cleanupFuncs.push(
        this.sheetCapture.subscribe(() => {
          this.render();
        }),
      );
    }

    this.cleanupFuncs.push(
      this.queries.heldHandles.subscribe('qualify', () => {
        this.isGrabbingHandle = true;
        this.syncFollowerState();
      }),
      this.queries.heldHandles.subscribe('disqualify', () => {
        this.isGrabbingHandle = false;
        this.updateFollowOffsetFromCurrentPose();
        this.syncFollowerState();
      }),
      this.world.visibilityState.subscribe(() => {
        this.syncXrControls();
        this.syncFollowerState();
        this.render();
      }),
      () => {
        this.cancelCapture();
        this.teardownBrowserCompanion();
      },
    );

    this.syncXrControls();
    this.syncFollowerState();
    this.render();
  }

  update(): void {
    if (!this.hasHandleOffsets) return;
    const handleObj = this.handleEntity?.object3D;
    if (!handleObj) return;

    if (
      handleObj.position.distanceToSquared(this.lastHandlePos) < 1e-8 &&
      Math.abs(handleObj.quaternion.dot(this.lastHandleQuat)) > 0.999999
    ) {
      return;
    }

    this.lastHandlePos.copy(handleObj.position);
    this.lastHandleQuat.copy(handleObj.quaternion);

    const launcherObj = this.launcherEntity?.object3D;
    if (launcherObj) {
      launcherObj.position
        .copy(this.launcherOffset)
        .applyQuaternion(handleObj.quaternion)
        .add(handleObj.position);
      launcherObj.quaternion
        .copy(handleObj.quaternion)
        .multiply(this.launcherRotOffset);
    }

    const chatObj = this.chatEntity?.object3D;
    if (chatObj) {
      chatObj.position
        .copy(this.chatOffset)
        .applyQuaternion(handleObj.quaternion)
        .add(handleObj.position);
      chatObj.quaternion
        .copy(handleObj.quaternion)
        .multiply(this.chatRotOffset);
    }
  }

  private get ui() {
    return UI_TEXT[this.language];
  }

  private get arUi() {
    return AR_TEXT[this.language];
  }

  private captureHandleOffsets(): void {
    const handleObj = this.handleEntity?.object3D;
    const launcherObj = this.launcherEntity?.object3D;
    const chatObj = this.chatEntity?.object3D;
    if (!handleObj || !launcherObj || !chatObj) return;

    this.lastHandlePos.copy(handleObj.position);
    this.lastHandleQuat.copy(handleObj.quaternion);
    this.invHandleQuat.copy(handleObj.quaternion).invert();

    this.launcherOffset
      .copy(launcherObj.position)
      .sub(handleObj.position)
      .applyQuaternion(this.invHandleQuat);
    this.launcherRotOffset
      .copy(this.invHandleQuat)
      .multiply(launcherObj.quaternion);

    this.chatOffset
      .copy(chatObj.position)
      .sub(handleObj.position)
      .applyQuaternion(this.invHandleQuat);
    this.chatRotOffset
      .copy(this.invHandleQuat)
      .multiply(chatObj.quaternion);

    this.hasHandleOffsets = true;
  }

  private bindLauncherControls(): void {
    const panel = this.launcherPanel;
    if (!panel) return;

    this.sheetStatusDot =
      panel.getElementById<UIKit.Container>('sheet-status-dot');
    this.sheetStatusText =
      panel.getElementById<UIKit.Text>('sheet-status-text');
    this.allowCamBtn =
      panel.getElementById<UIKit.Container>('btn-allow-camera');
    this.allowCamBtnLabel =
      panel.getElementById<UIKit.Text>('btn-allow-cam-label');
    this.captureBtnLabel =
      panel.getElementById<UIKit.Text>('btn-capture-label');
    this.followBtn = panel.getElementById<UIKit.Container>('btn-follow');
    this.followBtnIcon =
      panel.getElementById<UIKit.Container>('btn-follow-icon');
    this.followBtnLabel =
      panel.getElementById<UIKit.Text>('btn-follow-label');
    this.xrBtn = panel.getElementById<UIKit.Container>('xr-button');
    this.xrBtnLabel = panel.getElementById<UIKit.Text>('xr-btn-label');
    this.exitBtn = panel.getElementById<UIKit.Container>('exit-button');
    this.exitBtnLabel = panel.getElementById<UIKit.Text>('exit-btn-label');
    this.launcherIconOpen =
      panel.getElementById<UIKit.Container>('launcher-icon-open');
    this.launcherIconClose = panel.getElementById<UIKit.Container>(
      'launcher-icon-close',
    );

    const captureBtn = panel.getElementById('btn-capture-sheet');
    const launcherBtn = panel.getElementById('launcher-btn');

    if (this.allowCamBtn) {
      this.allowCamBtn.name = 'Btn_AllowCamera';
      const onAllowCam = () => {
        void this.allowCameraIn2D();
      };
      this.allowCamBtn.addEventListener('click', onAllowCam);
      this.cleanupFuncs.push(() =>
        this.allowCamBtn?.removeEventListener('click', onAllowCam),
      );
    }

    if (captureBtn) {
      captureBtn.name = 'Btn_CaptureSheet';
      const onCapture = () => {
        void this.captureSheetToChatbot();
      };
      captureBtn.addEventListener('click', onCapture);
      this.cleanupFuncs.push(() =>
        captureBtn.removeEventListener('click', onCapture),
      );
    }

    if (this.followBtn) {
      this.followBtn.name = 'Btn_Follow';
      const onFollow = () => {
        this.toggleFollowView();
      };
      this.followBtn.addEventListener('click', onFollow);
      this.cleanupFuncs.push(() =>
        this.followBtn?.removeEventListener('click', onFollow),
      );
    }

    if (this.xrBtn) {
      this.xrBtn.name = 'Btn_EnterXR';
      const onEnterXR = () => {
        void this.world.launchXR();
      };
      this.xrBtn.addEventListener('click', onEnterXR);
      this.cleanupFuncs.push(() =>
        this.xrBtn?.removeEventListener('click', onEnterXR),
      );
    }

    if (this.exitBtn) {
      this.exitBtn.name = 'Btn_ExitXR';
      const onExitXR = () => {
        void this.world.exitXR();
      };
      this.exitBtn.addEventListener('click', onExitXR);
      this.cleanupFuncs.push(() =>
        this.exitBtn?.removeEventListener('click', onExitXR),
      );
    }

    if (launcherBtn) {
      launcherBtn.name = 'Btn_Launcher';
      const onToggle = () => {
        this.toggleOpen();
      };
      launcherBtn.addEventListener('click', onToggle);
      this.cleanupFuncs.push(() =>
        launcherBtn.removeEventListener('click', onToggle),
      );
    }
  }

  private bindChatbotControls(): void {
    const panel = this.chatPanel;
    if (!panel) return;

    this.chatCard = panel.getElementById<UIKit.Container>('chat-card');
    this.chatTitle = panel.getElementById<UIKit.Text>('chat-title');
    this.moveHint = panel.getElementById<UIKit.Text>('move-hint');
    this.assistantLabel =
      panel.getElementById<UIKit.Text>('assistant-label');
    this.emptyState = panel.getElementById<UIKit.Container>('empty-state');
    this.welcomeText = panel.getElementById<UIKit.Text>('welcome-text');
    this.suggestionTexts = [
      panel.getElementById<UIKit.Text>('suggestion-text-0'),
      panel.getElementById<UIKit.Text>('suggestion-text-1'),
    ];
    this.messagesList = panel.getElementById<UIKit.Container>('messages-list');
    this.thinkingText = panel.getElementById<UIKit.Text>('thinking-text');
    this.statusText = panel.getElementById<UIKit.Text>('status-text');
    this.errorText = panel.getElementById<UIKit.Text>('error-text');
    this.attachmentChip =
      panel.getElementById<UIKit.Container>('attachment-chip');
    this.attachmentName =
      panel.getElementById<UIKit.Text>('attachment-name');
    this.attachmentPreview =
      panel.getElementById<UIKit.Image>('attachment-preview');
    this.previewedImage = null;
    this.draftText = panel.getElementById<UIKit.Text>('draft-text');
    const clearDraftBtn = panel.getElementById<UIKit.Container>('btn-clear-draft');
    this.clearDraftBtn = clearDraftBtn;
    this.clearDraftLabel = panel.getElementById<UIKit.Text>('btn-clear-draft-label');
    if (clearDraftBtn) {
      clearDraftBtn.name = 'Btn_ClearDraft';
      const onClearDraft = () => this.clearDraft();
      clearDraftBtn.addEventListener('click', onClearDraft);
      this.cleanupFuncs.push(() =>
        clearDraftBtn.removeEventListener('click', onClearDraft),
      );
    }
    this.captureInChatLabel = panel.getElementById<UIKit.Text>(
      'btn-capture-in-chat-label',
    );
    this.attachBtn = panel.getElementById<UIKit.Container>('btn-attach');
    this.voiceBtn = panel.getElementById<UIKit.Container>('btn-voice');
    this.voiceMicIcon =
      panel.getElementById<UIKit.Container>('voice-mic-icon');
    this.voiceStopIcon =
      panel.getElementById<UIKit.Container>('voice-stop-icon');
    this.voiceLabel = panel.getElementById<UIKit.Text>('btn-voice-label');
    this.typeBtn = panel.getElementById<UIKit.Container>('btn-type');
    this.typeBtnLabel = panel.getElementById<UIKit.Text>('btn-type-label');
    this.sendBtn = panel.getElementById<UIKit.Container>('btn-send');
    this.disclaimerText =
      panel.getElementById<UIKit.Text>('disclaimer-text');
    this.privacyLabel = panel.getElementById<UIKit.Text>('privacy-label');
    this.privacyBody = panel.getElementById<UIKit.Text>('privacy-body');

    for (let i = 0; i < MAX_VISIBLE_MESSAGES; i += 1) {
      const row = panel.getElementById<UIKit.Container>(`msg-row-${i}`);
      const label = panel.getElementById<UIKit.Text>(`msg-label-${i}`);
      const bubble = panel.getElementById<UIKit.Container>(`msg-bubble-${i}`);
      const text = panel.getElementById<UIKit.Text>(`msg-text-${i}`);
      const file = panel.getElementById<UIKit.Text>(`msg-file-${i}`);
      const sources = panel.getElementById<UIKit.Text>(`msg-sources-${i}`);
      if (row && label && bubble && text && file && sources) {
        this.messageSlots.push({ row, label, bubble, text, file, sources });
      }
    }

    const newChatBtn = panel.getElementById('btn-new-chat');
    if (newChatBtn) {
      newChatBtn.name = 'Btn_NewChat';
      const onNewChat = () => this.newChat();
      newChatBtn.addEventListener('click', onNewChat);
      this.cleanupFuncs.push(() =>
        newChatBtn.removeEventListener('click', onNewChat),
      );
    }

    const closeBtn = panel.getElementById('btn-close-chat');
    if (closeBtn) {
      closeBtn.name = 'Btn_CloseChat';
      const onClose = () => this.close();
      closeBtn.addEventListener('click', onClose);
      this.cleanupFuncs.push(() =>
        closeBtn.removeEventListener('click', onClose),
      );
    }

    for (const lang of LANGUAGES) {
      const btn = panel.getElementById<UIKit.Container>(`lang-${lang}`);
      const label = panel.getElementById<UIKit.Text>(`lang-${lang}-label`);
      if (btn && label) {
        btn.name = `Btn_Lang_${lang.toUpperCase()}`;
        this.langButtons.set(lang, { btn, label });
        const onLang = () => this.changeLanguage(lang);
        btn.addEventListener('click', onLang);
        this.cleanupFuncs.push(() => btn.removeEventListener('click', onLang));
      }
    }

    this.speechDialectLabel = panel.getElementById<UIKit.Text>('speech-dialect-label');
    for (const { id } of STT_DIALECTS) {
      const btn = panel.getElementById<UIKit.Container>(`dialect-${id}`);
      const label = panel.getElementById<UIKit.Text>(`dialect-${id}-label`);
      if (btn && label) {
        btn.name = `Btn_Dialect_${id}`;
        this.dialectButtons.set(id, { btn, label });
        const onDialect = () => {
          if (this.busy || this.recording) return;
          this.speechDialect = id;
          this.error = '';
          this.render();
        };
        btn.addEventListener('click', onDialect);
        this.cleanupFuncs.push(() => btn.removeEventListener('click', onDialect));
      }
    }

    for (let i = 0; i < 2; i += 1) {
      const btn = panel.getElementById(`suggestion-${i}`);
      if (btn) {
        btn.name = `Btn_Suggestion_${i}`;
        const onSuggestion = () => {
          const text = this.ui.suggestions[i];
          if (text) void this.send(text);
        };
        btn.addEventListener('click', onSuggestion);
        this.cleanupFuncs.push(() =>
          btn.removeEventListener('click', onSuggestion),
        );
      }
    }

    const removeDocBtn = panel.getElementById('btn-remove-doc');
    if (removeDocBtn) {
      removeDocBtn.name = 'Btn_RemoveDoc';
      const onRemoveDoc = () => this.removeDocument();
      removeDocBtn.addEventListener('click', onRemoveDoc);
      this.cleanupFuncs.push(() =>
        removeDocBtn.removeEventListener('click', onRemoveDoc),
      );
    }

    const captureInChatBtn = panel.getElementById('btn-capture-in-chat');
    if (captureInChatBtn) {
      captureInChatBtn.name = 'Btn_CaptureInChat';
      const onCaptureInChat = () => {
        void this.captureSheetToChatbot();
      };
      captureInChatBtn.addEventListener('click', onCaptureInChat);
      this.cleanupFuncs.push(() =>
        captureInChatBtn.removeEventListener('click', onCaptureInChat),
      );
    }

    if (this.attachBtn) {
      this.attachBtn.name = 'Btn_Attach';
      const onAttach = () => this.triggerFilePicker();
      this.attachBtn.addEventListener('click', onAttach);
      this.cleanupFuncs.push(() =>
        this.attachBtn?.removeEventListener('click', onAttach),
      );
    }

    if (this.voiceBtn) {
      this.voiceBtn.name = 'Btn_Voice';
      const onVoice = () => {
        void this.voice();
      };
      this.voiceBtn.addEventListener('click', onVoice);
      this.cleanupFuncs.push(() =>
        this.voiceBtn?.removeEventListener('click', onVoice),
      );
    }

    const draftBox = panel.getElementById('draft-box');
    if (draftBox) {
      draftBox.name = 'Box_Draft';
      const onDraftClick = () => this.openTypeBar();
      draftBox.addEventListener('click', onDraftClick);
      this.cleanupFuncs.push(() =>
        draftBox.removeEventListener('click', onDraftClick),
      );
    }

    if (this.typeBtn) {
      this.typeBtn.name = 'Btn_Type';
      const onTypeClick = () => this.openTypeBar();
      this.typeBtn.addEventListener('click', onTypeClick);
      this.cleanupFuncs.push(() =>
        this.typeBtn?.removeEventListener('click', onTypeClick),
      );
    }

    if (this.sendBtn) {
      this.sendBtn.name = 'Btn_Send';
      const onSend = () => {
        void this.send();
      };
      this.sendBtn.addEventListener('click', onSend);
      this.cleanupFuncs.push(() =>
        this.sendBtn?.removeEventListener('click', onSend),
      );
    }

    const privacyBtn = panel.getElementById('btn-privacy');
    if (privacyBtn) {
      privacyBtn.name = 'Btn_Privacy';
      const onPrivacy = () => {
        this.privacyOpen = !this.privacyOpen;
        this.render();
      };
      privacyBtn.addEventListener('click', onPrivacy);
      this.cleanupFuncs.push(() =>
        privacyBtn.removeEventListener('click', onPrivacy),
      );
    }
  }

  private setupBrowserCompanion(): void {
    if (typeof document === 'undefined') return;

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.hidden = true;
    fileInput.accept =
      '.pdf,.txt,.wav,.mp3,.png,.jpg,.jpeg,application/pdf,text/plain,audio/wav,audio/mpeg,audio/mp3,image/png,image/jpeg';
    fileInput.addEventListener('change', (event) => {
      void this.loadFile(event);
    });
    document.body.appendChild(fileInput);
    this.fileInput = fileInput;

    const form = document.createElement('form');
    form.style.cssText =
      'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);display:none;gap:8px;align-items:center;background:#ffffff;border:1px solid #d9e3df;border-radius:12px;padding:8px 10px;box-shadow:0 8px 28px rgba(24,60,48,0.16);z-index:20;max-width:460px;width:calc(100% - 32px);font-family:system-ui,sans-serif;';

    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = MAX_QUESTION_LENGTH;
    input.placeholder = toUiKitText(this.ui.placeholder);
    input.style.cssText =
      'flex:1;border:0;outline:none;font-size:14px;color:#192c36;background:transparent;min-width:0;';
    input.addEventListener('input', () => {
      this.draft = input.value;
      this.render();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        this.hideTypeBar();
      }
    });

    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.textContent = 'Send';
    submit.style.cssText =
      'border:0;border-radius:8px;padding:7px 12px;background:#17665e;color:#ffffff;font-size:13px;font-weight:600;cursor:pointer;';

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'x';
    close.style.cssText =
      'border:0;border-radius:8px;padding:6px 9px;background:#f1f5f3;color:#65757c;font-size:14px;font-weight:700;cursor:pointer;';
    close.addEventListener('click', () => this.hideTypeBar());

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.draft = input.value;
      void this.send();
      this.hideTypeBar();
    });

    form.append(input, submit, close);
    document.body.appendChild(form);
    this.typeBar = form;
    this.typeInput = input;
  }

  private teardownBrowserCompanion(): void {
    this.fileInput?.remove();
    this.fileInput = null;
    this.typeBar?.remove();
    this.typeBar = null;
    this.typeInput = null;
  }

  private openTypeBar(): void {
    if (
      !this.typeBar ||
      !this.typeInput ||
      this.world.visibilityState.value !== VisibilityState.NonImmersive
    ) {
      return;
    }
    this.typeInput.value = this.draft;
    this.typeInput.placeholder = toUiKitText(this.ui.placeholder);
    this.typeBar.style.display = 'flex';
    this.typeInput.focus();
  }

  private hideTypeBar(): void {
    if (this.typeBar) {
      this.typeBar.style.display = 'none';
    }
  }

  private triggerFilePicker(): void {
    if (this.busy || this.recording) return;
    if (this.world.visibilityState.value !== VisibilityState.NonImmersive) {
      this.error = 'File upload works in 2D browser mode. Use Capture Sheet in XR.';
      this.render();
      return;
    }
    this.fileInput?.click();
  }

  private syncXrControls(): void {
    if (!this.xrBtn || !this.exitBtn) return;
    const is2D =
      this.world.visibilityState.value === VisibilityState.NonImmersive;
    if (!this.world.xrEnabled) {
      this.xrBtn.setProperties({ display: 'none' });
      this.exitBtn.setProperties({ display: 'none' });
    } else {
      const canExit = !navigator.userAgent.includes('IWERNative');
      this.xrBtn.setProperties({ display: is2D ? 'flex' : 'none' });
      this.exitBtn.setProperties({
        display: canExit && !is2D ? 'flex' : 'none',
      });
    }
    if (!is2D) {
      this.hideTypeBar();
    }
    this.typeBtn?.setProperties({ display: is2D ? 'flex' : 'none' });
    this.attachBtn?.setProperties({ display: is2D ? 'flex' : 'none' });
    this.followBtn?.setProperties({ display: is2D ? 'none' : 'flex' });
  }

  async allowCameraIn2D(): Promise<void> {
    if (this.busy || this.recording || !this.sheetCapture) return;
    this.open = true;
    this.error = '';
    this.busy = true;
    this.status = this.arUi.sheetCapturing;
    this.render();
    try {
      const ok = await this.sheetCapture.requestPermissionIn2D();
      const capState = this.sheetCapture.getStatus();
      if (ok) {
        this.status = capState.detail || 'Camera ready.';
      } else {
        this.error = capState.detail || this.arUi.sheetUnavailable;
        this.status = '';
      }
    } finally {
      this.busy = false;
      this.render();
    }
  }

  /** Capture a photo attachment; upload it only with the user's question. */
  async captureSheetToChatbot(): Promise<void> {
    if (this.busy || this.recording || !this.sheetCapture) return;

    const id = ++this.captureId;
    this.open = true;
    this.error = '';
    this.busy = true;
    this.status = this.arUi.sheetCapturing;
    this.render();

    const inImmersiveXr =
      this.world.visibilityState.value !== VisibilityState.NonImmersive;
    if (inImmersiveXr && !this.sheetCapture.hasCameraPermission()) {
      this.status =
        'Waiting for camera access (if no popup shows, Exit XR and tap Allow Camera)...';
      this.render();
    }

    try {
      const canvas = await this.sheetCapture.captureOnce(inImmersiveXr);
      if (id !== this.captureId) return;
      if (!canvas) {
        const capState = this.sheetCapture.getStatus();
        this.error = capState.detail || this.arUi.sheetUnavailable;
        this.status = '';
        return;
      }

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (image) => image ? resolve(image) : reject(new Error(this.ui.fileError)),
          'image/jpeg',
          0.9,
        );
      });
      await this.attachImage(new File([blob], 'sheet-capture.jpg', {
        type: 'image/jpeg',
      }), 'image/jpeg', id);
    } catch (error) {
      if (id === this.captureId) {
        this.sheetCapture.setStatus(SheetCaptureStatus.Error);
        this.error = this.requestError(error, this.ui.fileError);
        this.status = '';
      }
    } finally {
      if (id === this.captureId) {
        this.busy = false;
        this.render();
      }
    }
  }

  private async attachImage(
    file: File,
    mediaType: QuestionImage['mediaType'],
    captureId: number,
  ): Promise<void> {
    if (file.size === 0) throw new Error(this.ui.emptyFile);
    if (file.size > MAX_FILE_BYTES) throw new Error(this.ui.tooLarge);
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(this.ui.fileError));
      reader.readAsDataURL(file);
    });
    const preview = new Image();
    preview.src = dataUrl;
    await preview.decode();
    if (captureId !== this.captureId) return;
    this.imageData = {
      name: file.name,
      image: { mediaType, data: dataUrl.slice(dataUrl.indexOf(',') + 1) },
      previewWidth: Math.min(80, 60 * preview.naturalWidth / preview.naturalHeight),
      previewHeight: Math.min(60, 80 * preview.naturalHeight / preview.naturalWidth),
    };
    this.documentData = null;
    this.sheetCapture?.setStatus(SheetCaptureStatus.Attached, {
      captured: true,
      fileName: file.name,
    });
    this.status = toUiKitText(this.ui.fileReady);
  }

  toggleFollowView(): void {
    this.followView = !this.followView;
    if (this.followView) {
      this.updateFollowOffsetFromCurrentPose();
    }
    this.syncFollowerState();
    this.render();
  }

  private updateFollowOffsetFromCurrentPose(): void {
    const handleObj = this.handleEntity?.object3D;
    if (!handleObj) return;

    this.player.head.updateWorldMatrix(true, false);
    this.player.head.getWorldPosition(this.tempHeadPos);
    this.player.head.getWorldQuaternion(this.tempHeadQuat);
    this.tempHeadEuler.setFromQuaternion(this.tempHeadQuat, 'YXZ');
    this.tempHeadEuler.x = 0;
    this.tempHeadEuler.z = 0;
    this.invHandleQuat.setFromEuler(this.tempHeadEuler).invert();

    handleObj.getWorldPosition(this.tempDelta);
    this.tempDelta.sub(this.tempHeadPos).applyQuaternion(this.invHandleQuat);

    // Keep user-moved offset within comfortable arm/view reach in front of user.
    this.followOffset[0] = Math.max(-0.9, Math.min(0.9, this.tempDelta.x));
    this.followOffset[1] = Math.max(-0.95, Math.min(0.45, this.tempDelta.y));
    this.followOffset[2] = Math.max(-2.2, Math.min(-0.45, this.tempDelta.z));
  }

  private syncFollowerState(): void {
    const handle = this.handleEntity;
    if (!handle) return;

    const shouldFollow =
      this.followView &&
      !this.isGrabbingHandle &&
      this.world.visibilityState.value !== VisibilityState.NonImmersive;

    if (!shouldFollow) {
      if (handle.hasComponent(Follower)) {
        handle.removeComponent(Follower);
      }
      return;
    }

    if (!handle.hasComponent(Follower)) {
      handle.addComponent(Follower, {
        target: this.player.head,
        offsetPosition: [...this.followOffset],
        behavior: FollowBehavior.PivotY,
        // Keep the floating window with the user, even during small movements.
        maxAngle: 0,
        tolerance: 0,
        speed: 5,
        needsPositionSync: false,
      });
    } else {
      const offsetView = handle.getVectorView(Follower, 'offsetPosition');
      offsetView[0] = this.followOffset[0];
      offsetView[1] = this.followOffset[1];
      offsetView[2] = this.followOffset[2];
    }

    const handleObj = handle.object3D;
    if (handleObj) {
      const followTargetView = handle.getVectorView(Follower, '_followTarget');
      followTargetView[0] = handleObj.position.x;
      followTargetView[1] = handleObj.position.y;
      followTargetView[2] = handleObj.position.z;
    }
  }

  toggleOpen(): void {
    if (this.open) {
      this.close();
    } else {
      this.open = true;
      this.render();
    }
  }

  close(): void {
    this.cancelCapture();
    this.hideTypeBar();
    this.open = false;
    this.render();
  }

  private clearDraft(): void {
    if (this.busy || this.recording) return;
    this.draft = '';
    this.status = '';
    this.error = '';
    if (this.typeInput) this.typeInput.value = '';
    this.render();
  }

  newChat(): void {
    if (this.busy || this.recording) return;
    this.messages = [];
    this.draft = '';
    this.status = '';
    this.error = '';
    this.documentData = null;
    this.imageData = null;
    this.replyAttachment = null;
    this.sheetCapture?.setStatus(SheetCaptureStatus.Idle, {
      captured: false,
      fileName: '',
    });
    if (this.typeInput) this.typeInput.value = '';
    this.render();
  }

  changeLanguage(language: Language): void {
    if (this.busy || this.recording) return;
    this.language = language;
    this.error = '';
    this.status = '';
    if (this.typeInput) {
      this.typeInput.placeholder = toUiKitText(this.ui.placeholder);
    }
    this.render();
  }

  async send(text = this.draft): Promise<void> {
    const question = text.trim();
    if (!question || this.busy || this.recording) return;
    if (question.length > MAX_QUESTION_LENGTH) {
      this.error = toUiKitText(this.ui.questionTooLong);
      this.render();
      return;
    }

    const doc = this.documentData;
    const image = this.imageData;
    const lastReply = this.messages[this.messages.length - 1];
    const previousQuestion = this.messages[this.messages.length - 2]?.text;
    const hasContext = lastReply?.role === 'assistant'
      && (!(image ?? doc) || this.replyAttachment === (image ?? doc));

    this.error = '';
    this.status = '';
    this.draft = '';
    if (this.typeInput) this.typeInput.value = '';

    this.messages = [
      ...this.messages,
      { role: 'user', text: question, fileName: image?.name ?? doc?.name },
    ];
    this.busy = true;
    this.render();

    try {
      const reply = await askQuestion(question, {
        language: this.language,
        previous: hasContext ? previousQuestion : undefined,
        previousAnswer: hasContext ? lastReply.text : undefined,
        previousAnswerFromDocument: hasContext && lastReply.mode === 'document' ? true : undefined,
        document: doc?.text,
        image: image?.image,
      });
      this.replyAttachment = image ?? doc;
      this.messages = [
        ...this.messages,
        { role: 'assistant', ...reply, language: this.language },
      ];
    } catch (error) {
      this.messages = this.messages.slice(0, -1);
      this.draft = question;
      if (this.typeInput) this.typeInput.value = question;
      this.error = toUiKitText(this.requestError(error, this.ui.sendError));
    } finally {
      this.busy = false;
      this.render();
    }
  }

  async loadFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.busy || this.recording) return;

    this.error = '';
    this.status = '';
    const validation = validateAttachmentFile(file, IMAGE_EXTENSIONS);
    if (validation.issue === 'empty') {
      this.error = toUiKitText(this.ui.emptyFile);
      this.render();
      return;
    }
    if (validation.issue === 'tooLarge') {
      this.error = toUiKitText(this.ui.tooLarge);
      this.render();
      return;
    }
    if (validation.issue === 'unsupported' || !validation.extension) {
      this.error = toUiKitText(this.ui.fileUnsupported);
      this.render();
      return;
    }

    const extension = validation.extension;
    const id = ++this.captureId;
    this.busy = true;
    const audio = extension === 'wav' || extension === 'mp3';
    const image =
      extension === 'png' || extension === 'jpg' || extension === 'jpeg';
    this.status = toUiKitText(audio ? this.ui.transcribing : this.ui.loadingFile);
    this.render();

    try {
      if (image) {
        await this.attachImage(file, extension === 'png' ? 'image/png' : 'image/jpeg', id);
        return;
      }
      if (audio) {
        const result = await transcribeAudio(file, this.speechDialect);
        if (id !== this.captureId) return;
        if (!result.transcript.trim()) {
          throw new Error(this.ui.emptyTranscript);
        }
        this.draft = appendTranscriptToDraft(this.draft, result.transcript);
        if (this.typeInput) this.typeInput.value = this.draft;
        this.status = toUiKitText(this.ui.transcriptReady);
      } else {
        const result = await extractDocument(
          file,
          extension === 'pdf' ? 'application/pdf' : 'text/plain',
        );
        if (id !== this.captureId) return;
        this.documentData = { name: file.name, text: result.text };
        this.imageData = null;
        this.status = toUiKitText(this.ui.fileReady);
      }
    } catch (error) {
      if (id === this.captureId) {
        this.error = toUiKitText(
          this.requestError(
            error,
            audio ? this.ui.transcriptionError : this.ui.fileError,
            audio && this.speechDialect !== 'auto',
          ),
        );
        this.status = '';
      }
    } finally {
      if (id === this.captureId) {
        this.busy = false;
        this.render();
      }
    }
  }

  removeDocument(): void {
    this.documentData = null;
    this.imageData = null;
    this.replyAttachment = undefined;
    this.status = '';
    this.error = '';
    this.sheetCapture?.setStatus(SheetCaptureStatus.Idle, {
      captured: false,
      fileName: '',
    });
    this.render();
  }

  async voice(): Promise<void> {
    if (this.recording) {
      this.recorder?.stop();
      this.stream?.getTracks().forEach((track) => track.stop());
      this.recording = false;
      this.busy = true;
      this.status = toUiKitText(this.ui.transcribing);
      this.render();
      return;
    }

    if (this.busy) return;
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      this.error = toUiKitText(this.ui.unsupportedVoice);
      this.render();
      return;
    }

    const id = ++this.captureId;
    this.error = '';
    this.busy = true;
    this.status = toUiKitText(this.ui.permission);
    this.render();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (id !== this.captureId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      this.stream = stream;
      const recorder = new MediaRecorder(stream);
      this.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => {
        this.cancelCapture();
        this.error = toUiKitText(this.ui.recordingError);
        this.render();
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        if (id !== this.captureId) return;
        this.recording = false;
        this.busy = true;
        this.status = toUiKitText(this.ui.transcribing);
        this.render();
        try {
          const audio = await recordingToWav(
            new Blob(chunks, { type: recorder.mimeType }),
          );
          if (id !== this.captureId) return;
          const result = await transcribeAudio(audio, this.speechDialect);
          if (id !== this.captureId) return;
          if (!result.transcript.trim()) {
            throw new Error(this.ui.emptyTranscript);
          }
          this.draft = appendTranscriptToDraft(this.draft, result.transcript);
          if (this.typeInput) this.typeInput.value = this.draft;
          this.status = toUiKitText(this.ui.transcriptReady);
        } catch (error) {
          if (id === this.captureId) {
            this.error = toUiKitText(
              this.requestError(error, this.ui.transcriptionError, this.speechDialect !== 'auto'),
            );
          }
        } finally {
          if (id === this.captureId) {
            this.busy = false;
            this.stream = undefined;
            this.recorder = undefined;
            if (this.error) this.status = '';
            this.render();
          }
        }
      };

      recorder.start();
      this.recording = true;
      this.busy = false;
      this.status = toUiKitText(this.ui.recording);
      this.render();
    } catch {
      if (id === this.captureId) {
        this.cancelCapture();
        this.error = toUiKitText(this.ui.microphoneError);
        this.render();
      }
    }
  }

  private requestError(error: unknown, fallback: string, selectedDialect = false): string {
    if (error instanceof ChatApiError) {
      if (error.status === 503) {
        return selectedDialect && error.message ? error.message : this.ui.configurationError;
      }
      if (
        error.status === 502 ||
        error.status === 504 ||
        error.status === 0 ||
        (error.status === 500 && error.message.startsWith('Request failed'))
      ) {
        return this.ui.gatewayError;
      }
      if (error.status === 413) return this.ui.tooLarge;
      return error.message || fallback;
    }
    return error instanceof Error ? error.message : fallback;
  }

  private cancelCapture(): void {
    this.captureId += 1;
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.stop();
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    this.recorder = undefined;
    if (this.recording || this.status) {
      this.busy = false;
    }
    this.recording = false;
    this.status = '';
  }

  private render(): void {
    const ui = this.ui;
    const ar = this.arUi;
    const capStatus = this.sheetCapture?.getStatus();

    if (this.chatEntity?.hasComponent(ChatbotState)) {
      this.chatEntity.setValue(ChatbotState, 'open', this.open);
      this.chatEntity.setValue(ChatbotState, 'busy', this.busy);
      this.chatEntity.setValue(ChatbotState, 'recording', this.recording);
      this.chatEntity.setValue(ChatbotState, 'language', this.language);
      this.chatEntity.setValue(
        ChatbotState,
        'messageCount',
        this.messages.length,
      );
      this.chatEntity.setValue(
        ChatbotState,
        'hasDocument',
        this.documentData !== null || this.imageData !== null,
      );
      this.chatEntity.setValue(ChatbotState, 'privacyOpen', this.privacyOpen);
      this.chatEntity.setValue(ChatbotState, 'followView', this.followView);
    }

    // Launcher dock
    if (capStatus) {
      const dockText =
        capStatus.status === SheetCaptureStatus.Capturing
          ? ar.sheetCapturing
          : capStatus.status === SheetCaptureStatus.Attached
            ? `${ar.sheetAttached}: ${capStatus.lastFileName}`
            : capStatus.status === SheetCaptureStatus.Unavailable
              ? ar.sheetUnavailable
              : ar.sheetPrompt;

      this.sheetStatusText?.setProperties({ text: dockText });
      this.sheetStatusDot?.setProperties({
        backgroundColor:
          capStatus.status === SheetCaptureStatus.Attached
            ? '#3c8b65'
            : capStatus.status === SheetCaptureStatus.Capturing
              ? '#d9822b'
              : capStatus.status === SheetCaptureStatus.Unavailable ||
                  capStatus.status === SheetCaptureStatus.Error
                ? '#a23737'
                : '#6d8e7b',
      });
    }

    const is2D =
      this.world.visibilityState.value === VisibilityState.NonImmersive;
    const permGranted = this.sheetCapture?.hasCameraPermission() ?? false;
    this.allowCamBtn?.setProperties({
      display: is2D && !permGranted ? 'flex' : 'none',
    });
    this.allowCamBtnLabel?.setProperties({ text: ar.allowCamBtn });
    this.captureBtnLabel?.setProperties({ text: ar.captureBtn });
    this.followBtn?.setProperties({
      backgroundColor: this.followView ? '#17665e' : '#f1f5f3',
      borderColor: this.followView ? '#17665e' : '#d9e3df',
    });
    this.followBtnIcon?.setProperties({
      color: this.followView ? '#ffffff' : '#17665e',
    });
    this.followBtnLabel?.setProperties({
      text: this.followView ? ar.followOn : ar.followOff,
      color: this.followView ? '#ffffff' : '#17665e',
    });
    this.xrBtnLabel?.setProperties({ text: ar.enterXr });
    this.exitBtnLabel?.setProperties({ text: ar.exitXr });

    this.launcherIconOpen?.setProperties({
      display: this.open ? 'none' : 'flex',
    });
    this.launcherIconClose?.setProperties({
      display: this.open ? 'flex' : 'none',
    });

    if (this.chatEntity?.object3D) {
      this.chatEntity.object3D.visible = this.open;
    }
    this.chatCard?.setProperties({ display: this.open ? 'flex' : 'none' });

    // Dialog header & language strip
    this.chatTitle?.setProperties({ text: toUiKitText(ui.title) });
    this.moveHint?.setProperties({ text: ar.moveHint });
    this.assistantLabel?.setProperties({ text: toUiKitText(ui.assistant) });

    for (const [lang, item] of this.langButtons.entries()) {
      const active = lang === this.language;
      item.btn.setProperties({
        backgroundColor: active ? '#17665e' : '#ffffff',
        borderColor: active ? '#17665e' : '#d9e3df',
      });
      item.label.setProperties({
        color: active ? '#ffffff' : '#17665e',
      });
    }

    // Conversation & suggestions
    const hasMessages = this.messages.length > 0;
    this.emptyState?.setProperties({ display: hasMessages ? 'none' : 'flex' });
    this.messagesList?.setProperties({
      display: hasMessages ? 'flex' : 'none',
    });
    this.welcomeText?.setProperties({ text: toUiKitText(ui.welcome) });
    this.suggestionTexts[0]?.setProperties({
      text: toUiKitText(ui.suggestions[0]),
    });
    this.suggestionTexts[1]?.setProperties({
      text: toUiKitText(ui.suggestions[1]),
    });

    const visibleSlice = this.messages.slice(-MAX_VISIBLE_MESSAGES);
    for (let i = 0; i < this.messageSlots.length; i += 1) {
      const slot = this.messageSlots[i];
      const msg = visibleSlice[i];
      if (!msg) {
        slot.row.setProperties({ display: 'none' });
        continue;
      }

      const isUser = msg.role === 'user';
      slot.row.setProperties({ display: 'flex' });
      slot.label.setProperties({
        text: isUser ? toUiKitText(ui.you) : 'Apertus',
        textAlign: isUser ? 'right' : 'left',
      });
      slot.bubble.setProperties({
        backgroundColor: isUser ? '#17665e' : '#f1f5f3',
        alignSelf: isUser ? 'flex-end' : 'flex-start',
      });
      slot.text.setProperties({
        text: toUiKitText(msg.text),
        color: isUser ? '#ffffff' : '#40534c',
      });

      if (msg.fileName) {
        slot.file.setProperties({
          display: 'flex',
          text: toUiKitText(msg.fileName),
        });
      } else {
        slot.file.setProperties({ display: 'none', text: '.' });
      }

      if (msg.sources?.length) {
        const formatted = msg.sources
          .map((s) => `${s.publisher}: ${s.title}`)
          .join(' | ');
        slot.sources.setProperties({
          display: 'flex',
          text: toUiKitText(`${ui.sources} (${msg.sources.length}): ${formatted}`),
        });
      } else {
        slot.sources.setProperties({ display: 'none', text: '.' });
      }
    }

    this.thinkingText?.setProperties({
      display: this.busy && !this.status ? 'flex' : 'none',
      text: toUiKitText(ui.thinking),
    });

    // Footer
    this.statusText?.setProperties({
      display: this.status ? 'flex' : 'none',
      text: this.status ? toUiKitText(this.status) : '.',
    });
    this.errorText?.setProperties({
      display: this.error ? 'flex' : 'none',
      text: this.error ? toUiKitText(this.error) : '.',
    });

    const previewImage = this.imageData?.image ?? null;
    if (previewImage !== this.previewedImage) {
      this.attachmentPreview?.setProperties({
        src: previewImage ? `data:${previewImage.mediaType};base64,${previewImage.data}` : undefined,
        display: previewImage ? 'flex' : 'none',
        width: this.imageData?.previewWidth,
        height: this.imageData?.previewHeight,
      });
      this.previewedImage = previewImage;
    }
    const attachment = this.imageData ?? this.documentData;
    if (attachment) {
      this.attachmentChip?.setProperties({ display: 'flex' });
      this.attachmentName?.setProperties({
        text: toUiKitText(attachment.name),
      });
    } else {
      this.attachmentChip?.setProperties({ display: 'none' });
    }

    const trimmedDraft = this.draft.trim();
    this.draftText?.setProperties({
      text: trimmedDraft
        ? toUiKitText(this.draft)
        : toUiKitText(ui.placeholder),
      color: trimmedDraft ? '#192c36' : '#7a8883',
    });
    this.clearDraftBtn?.setProperties({
      display: trimmedDraft && !this.busy && !this.recording ? 'flex' : 'none',
    });
    this.clearDraftLabel?.setProperties({ text: toUiKitText(ar.clearDraftBtn) });

    this.captureInChatLabel?.setProperties({ text: ar.captureBtn });
    this.speechDialectLabel?.setProperties({ text: toUiKitText(ui.speechDialect) });
    for (const { id, label } of STT_DIALECTS) {
      const option = this.dialectButtons.get(id);
      if (!option) continue;
      const selected = id === this.speechDialect;
      option.btn.setProperties({
        backgroundColor: selected ? '#17665e' : '#ffffff',
        borderColor: selected ? '#17665e' : '#d9e3df',
      });
      option.label.setProperties({
        text: toUiKitText(id === 'auto' ? ui.automaticDialect : label),
        color: selected ? '#ffffff' : '#17665e',
      });
    }
    this.typeBtnLabel?.setProperties({ text: ar.typeBtn });
    this.voiceMicIcon?.setProperties({
      display: this.recording ? 'none' : 'flex',
    });
    this.voiceStopIcon?.setProperties({
      display: this.recording ? 'flex' : 'none',
    });
    this.voiceLabel?.setProperties({
      text: toUiKitText(this.recording ? ui.stop : ui.voice),
      color: this.recording ? '#a23737' : '#65757c',
    });
    this.voiceBtn?.setProperties({
      backgroundColor: this.recording ? '#fdecec' : '#f5f8f6',
    });

    const canSend =
      trimmedDraft.length > 0 &&
      trimmedDraft.length <= MAX_QUESTION_LENGTH &&
      !this.busy &&
      !this.recording;
    this.sendBtn?.setProperties({
      backgroundColor: canSend ? '#17665e' : '#9bbab6',
    });

    this.disclaimerText?.setProperties({ text: toUiKitText(ui.disclaimer) });
    this.privacyLabel?.setProperties({ text: toUiKitText(ui.privacyLabel) });
    this.privacyBody?.setProperties({
      display: this.privacyOpen ? 'flex' : 'none',
      text: toUiKitText(ui.privacy),
    });
  }
}
