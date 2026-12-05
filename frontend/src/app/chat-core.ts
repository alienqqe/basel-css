import { API_CONFIG } from './api.config';

export type Language = 'en' | 'de' | 'fr' | 'it';
export type ReplyLanguage = Language | 'gsw';
export const STT_DIALECTS = [
  { id: 'auto', label: 'Automatic' },
  { id: 'basel', label: 'Basel' },
  { id: 'innerschweiz', label: 'Innerschweiz' },
  { id: 'bern', label: 'Bern' },
  { id: 'wallis', label: 'Wallis' },
] as const;
export type SttDialect = (typeof STT_DIALECTS)[number]['id'];

export function transcriptionUrl(dialect: SttDialect): string {
  return dialect === 'auto' ? API_CONFIG.transcribe : `${API_CONFIG.transcribe}?dialect=${dialect}`;
}
export type EstimateAmountField = 'COVERED_BILL' | 'REMAINING_DEDUCTIBLE';
export type ReplyMode =
  | 'answer'
  | 'clarify'
  | 'guidance'
  | 'handoff'
  | 'conversation'
  | 'document';

export interface Source {
  title: string;
  url: string;
  publisher: string;
}

export interface Reply {
  mode: ReplyMode;
  text: string;
  sources: Source[];
  language?: ReplyLanguage;
  missingAmount?: EstimateAmountField;
}

export interface Message {
  role: 'user' | 'assistant';
  text: string;
  mode?: ReplyMode;
  language?: ReplyLanguage;
  missingAmount?: EstimateAmountField;
  fileName?: string;
  fileNames?: string[];
  sources?: Source[];
}

export interface AttachedDocument {
  name: string;
  text: string;
}

export interface QuestionImage {
  mediaType: 'image/jpeg' | 'image/png';
  data: string;
}

export interface QuestionContext {
  language?: Language;
  previous?: string;
  previousAnswer?: string;
  previousAnswerFromDocument?: boolean;
  previousMissingAmount?: EstimateAmountField;
  previousReplyLanguage?: ReplyLanguage;
  document?: string;
  image?: QuestionImage;
}

export const MAX_QUESTION_LENGTH = 1800;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const SUPPORTED_FILE_EXTENSIONS = ['pdf', 'txt', 'wav', 'mp3'] as const;

export class ChatApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ChatApiError';
  }
}

export function appendTranscriptToDraft(
  draft: string,
  transcript: string,
): string {
  return [draft.trim(), transcript.trim()].filter(Boolean).join(' ');
}

export type FileValidationIssue =
  | 'empty'
  | 'tooLarge'
  | 'unsupported'
  | null;

export function validateAttachmentFile(
  file: Pick<File, 'name' | 'size'>,
  extraExtensions: readonly string[] = [],
): { issue: FileValidationIssue; extension: string | undefined } {
  if (file.size === 0) {
    return { issue: 'empty', extension: undefined };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { issue: 'tooLarge', extension: undefined };
  }
  const parts = file.name.split('.');
  const extension = parts[parts.length - 1]?.toLowerCase();
  const allowed: readonly string[] = [
    ...SUPPORTED_FILE_EXTENSIONS,
    ...extraExtensions,
  ];
  if (!extension || !allowed.includes(extension)) {
    return { issue: 'unsupported', extension };
  }
  return { issue: null, extension };
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  const body = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : null;

  if (!response.ok) {
    const serverError =
      body &&
      typeof body === 'object' &&
      'error' in body &&
      typeof (body as { error: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `Request failed (${response.status})`;
    throw new ChatApiError(response.status, serverError);
  }

  return body as T;
}

export async function askQuestion(
  question: string,
  context: QuestionContext,
): Promise<Reply> {
  let response: Response;
  try {
    response = await fetch(API_CONFIG.ask, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, ...context }),
    });
  } catch {
    throw new ChatApiError(0, 'Network request failed');
  }
  return parseJsonOrThrow<Reply>(response);
}

export async function transcribeAudio(
  audio: Blob,
  dialect: SttDialect = 'auto',
): Promise<{ transcript: string }> {
  let response: Response;
  try {
    response = await fetch(transcriptionUrl(dialect), {
      method: 'POST',
      headers: { 'Content-Type': audio.type || 'application/octet-stream' },
      body: audio,
    });
  } catch {
    throw new ChatApiError(0, 'Network request failed');
  }
  return parseJsonOrThrow<{ transcript: string }>(response);
}

export async function extractDocument(
  file: Blob,
  contentType: string,
): Promise<{ text: string }> {
  let response: Response;
  try {
    response = await fetch(API_CONFIG.extract, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: file,
    });
  } catch {
    throw new ChatApiError(0, 'Network request failed');
  }
  return parseJsonOrThrow<{ text: string }>(response);
}
