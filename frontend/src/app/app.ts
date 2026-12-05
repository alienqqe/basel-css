import { afterEveryRender, Component, ElementRef, inject, OnDestroy, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ChatApi, Language, Message } from './chat-api';
import {
  appendTranscriptToDraft,
  AttachedDocument,
  MAX_QUESTION_LENGTH,
  STT_DIALECTS,
  type SttDialect,
  validateAttachmentFile,
} from './chat-core';
import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError } from 'rxjs';
import { recordingToWav } from './audio';
import { UI_TEXT } from './ui-text';

const FILE_TYPES = new Map([
  ['pdf', 'application/pdf'],
  ['txt', 'text/plain'],
  ['png', 'image/png'],
  ['jpeg', 'image/jpeg'],
  ['jpg', 'image/jpeg'],
  ['wav', 'audio/wav'],
  ['mp3', 'audio/mpeg'],
]);

@Component({
  selector: 'app-root',
  imports: [FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnDestroy {
  readonly acceptedFiles = [...FILE_TYPES.keys()].map(extension => `.${extension}`).join(',');
  readonly speechDialects = STT_DIALECTS;
  speechDialect: SttDialect = 'auto';
  private readonly api = inject(ChatApi);
  private readonly composer = viewChild<ElementRef<HTMLTextAreaElement>>('composer');
  private readonly log = viewChild<ElementRef<HTMLElement>>('log');
  private readonly launcher = viewChild<ElementRef<HTMLButtonElement>>('launcher');
  readonly open = signal(false);
  readonly busy = signal(false);
  readonly recording = signal(false);
  readonly error = signal('');
  readonly status = signal('');
  readonly messages = signal<Message[]>([]);
  readonly document = signal<AttachedDocument | null>(null);
  language: Language = 'en';
  draft = '';
  private audioFileNames: string[] = [];
  private recorder?: MediaRecorder;
  private stream?: MediaStream;
  private captureId = 0;
  private focusComposer = false;
  private renderedMessages = -1;
  private wasBusy = false;


  get ui() { return UI_TEXT[this.language]; }

  changeLanguage(language: Language): void {
    this.language = language;
    this.error.set('');
    this.status.set('');
  }

  constructor() {
    afterEveryRender(() => {
      if (this.focusComposer && this.composer()) {
        this.composer()!.nativeElement.focus();
        this.focusComposer = false;
      }
      if (this.messages().length !== this.renderedMessages || this.busy() !== this.wasBusy) {
        const log = this.log()?.nativeElement;
        if (log) log.scrollTop = log.scrollHeight;
        this.renderedMessages = this.messages().length;
        this.wasBusy = this.busy();
      }
    });
  }

  toggle(): void {
    if (this.open()) this.close();
    else {
      this.open.set(true);
      this.renderedMessages = -1;
      this.focusComposer = true;
    }
  }

  close(): void {
    this.cancelCapture();
    this.open.set(false);
    this.launcher()?.nativeElement.focus();
  }

  newChat(): void {
    if (this.busy()) return;

    this.cancelCapture();
    this.messages.set([]);
    this.document.set(null);
    this.updateDraft('');
    this.error.set('');
    this.focusComposer = true;
  }

  updateDraft(text: string): void {
    this.draft = text;
    if (!text.trim()) {
      this.audioFileNames = [];
    }
  }

  async send(): Promise<void> {
    const question = this.draft.trim();
    if (!question || this.busy() || this.recording()) return;
    if (question.length > MAX_QUESTION_LENGTH) {
      this.error.set(this.ui.questionTooLong);
      return;
    }
    const history = this.messages();
    const document = this.document();
    const audioFileNames = this.audioFileNames;
    const fileNames = document ? [...audioFileNames, document.name] : audioFileNames;
    const lastReply = history.at(-1);
    const hasContext = lastReply?.role === 'assistant' && !document;
    this.error.set('');
    this.status.set('');
    this.updateDraft('');
    this.document.set(null);
    this.messages.update(messages => [...messages, { role: 'user', text: question, fileNames }]);
    this.busy.set(true);
    try {
      const reply = await this.api.ask(question, {
        previous: hasContext ? history.at(-2)?.text : undefined,
        previousAnswer: hasContext ? lastReply?.text : undefined,
        previousAnswerFromDocument: hasContext && lastReply?.mode === 'document' ? true : undefined,
        previousMissingAmount: hasContext ? lastReply?.missingAmount : undefined,
        previousReplyLanguage: hasContext && lastReply?.missingAmount ? lastReply.language : undefined,
        document: document?.text,
      });
      this.messages.update(messages => [...messages, { role: 'assistant', ...reply }]);
    } catch (error) {
      this.messages.update(messages => messages.slice(0, -1));
      this.draft = question;
      this.audioFileNames = audioFileNames;
      this.document.set(document);
      this.error.set(this.requestError(error, this.ui.sendError));
    } finally {
      this.busy.set(false);
      this.focusComposer = true;
    }
  }

  onEnter(event: Event): void {
    const key = event as KeyboardEvent;
    if (!key.shiftKey && !key.isComposing) {
      key.preventDefault();
      void this.send();
    }
  }

  async loadFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // Allow selecting the same file again after removing it or an error.
    if (!file || this.busy() || this.recording()) return;
    this.error.set('');
    this.status.set('');
    const validation = validateAttachmentFile(file);
    if (validation.issue === 'empty') {
      this.error.set(this.ui.emptyFile);
      return;
    }
    if (validation.issue === 'tooLarge') {
      this.error.set(this.ui.tooLarge);
      return;
    }
    const extension = file.name.split('.').at(-1)?.toLowerCase() ?? '';
    const contentType = FILE_TYPES.get(extension);
    if (!contentType) {
      this.error.set(this.ui.fileUnsupported);
      return;
    }
    const id = ++this.captureId;
    this.busy.set(true);
    const audio = contentType.startsWith('audio/');
    this.status.set(audio ? this.ui.transcribing : this.ui.loadingFile);
    try {
      if (audio) {
        const result = await this.api.transcribe(file, this.speechDialect);
        if (id !== this.captureId) return;
        if (!result.transcript.trim()) throw new Error(this.ui.emptyTranscript);
        this.draft = appendTranscriptToDraft(this.draft, result.transcript);
        this.audioFileNames = [...this.audioFileNames, file.name];
        this.status.set(this.ui.transcriptReady);
      } else {
        const result = await this.api.extract(file, contentType);
        if (id !== this.captureId) return;
        this.document.set({ name: file.name, text: result.text });
        this.status.set(this.ui.fileReady);
      }
      this.focusComposer = true;
    } catch (error) {
      if (id === this.captureId) {
        this.error.set(this.requestError(error, audio ? this.ui.transcriptionError : this.ui.fileError,
          audio && this.speechDialect !== 'auto'));
        this.status.set('');
      }
    } finally {
      if (id === this.captureId) this.busy.set(false);
    }
  }

  removeDocument(): void {
    this.document.set(null);
    this.status.set('');
    this.error.set('');
    this.focusComposer = true;
  }

  async voice(): Promise<void> {
    if (this.recording()) {
      this.recorder?.stop();
      this.stream?.getTracks().forEach(track => track.stop());
      this.recording.set(false);
      this.busy.set(true);
      this.status.set(this.ui.transcribing);
      return;
    }
    if (this.busy()) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      this.error.set(this.ui.unsupportedVoice);
      return;
    }
    const id = ++this.captureId;
    this.error.set('');
    this.busy.set(true);
    this.status.set(this.ui.permission);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (id !== this.captureId) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      const recorder = new MediaRecorder(stream);
      this.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        this.cancelCapture();
        this.error.set(this.ui.recordingError);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        if (id !== this.captureId) return;
        this.recording.set(false);
        this.busy.set(true);
        this.status.set(this.ui.transcribing);
        try {
          const audio = await recordingToWav(new Blob(chunks, { type: recorder.mimeType }));
          if (id !== this.captureId) return;
          const result = await this.api.transcribe(audio, this.speechDialect);
          if (id !== this.captureId) return;
          if (!result.transcript.trim()) throw new Error(this.ui.emptyTranscript);
          this.draft = appendTranscriptToDraft(this.draft, result.transcript);
          this.status.set(this.ui.transcriptReady);
          this.focusComposer = true;
        } catch (error) {
          if (id === this.captureId) {
            this.error.set(this.requestError(error, this.ui.transcriptionError, this.speechDialect !== 'auto'));
          }
        } finally {
          if (id === this.captureId) {
            this.busy.set(false);
            this.stream = undefined;
            this.recorder = undefined;
            if (this.error()) this.status.set('');
          }
        }
      };
      recorder.start();
      this.recording.set(true);
      this.busy.set(false);
      this.status.set(this.ui.recording);
    } catch {
      if (id === this.captureId) {
        this.cancelCapture();
        this.error.set(this.ui.microphoneError);
      }
    }
  }

  private requestError(error: unknown, fallback: string, selectedDialect = false): string {
    if (error instanceof TimeoutError) return this.ui.answerTimeout;
    if (error instanceof HttpErrorResponse) {
      if (error.status === 503) {
        return selectedDialect && typeof error.error?.error === 'string'
          ? error.error.error : this.ui.configurationError;
      }
      if (error.status === 502 || error.status === 0) return this.ui.gatewayError;
      if (error.status === 413) return this.ui.tooLarge;
      return typeof error.error?.error === 'string' ? error.error.error : fallback;
    }
    return error instanceof Error ? error.message : fallback;
  }

  private cancelCapture(): void {
    this.captureId++;
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = undefined;
    this.recorder = undefined;
    if (this.recording() || this.status()) this.busy.set(false);
    this.recording.set(false);
    this.status.set('');
  }

  ngOnDestroy(): void { this.cancelCapture(); }
}
