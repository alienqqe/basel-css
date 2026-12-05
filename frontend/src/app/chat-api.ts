import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { API_CONFIG } from './api.config';
import type { QuestionContext, Reply } from './chat-core';

export type {
  Language, ReplyLanguage, EstimateAmountField, Message, Reply, ReplyMode, Source,
} from './chat-core';

@Injectable({ providedIn: 'root' })
export class ChatApi {
  private readonly http = inject(HttpClient);

  ask(question: string, context: QuestionContext): Promise<Reply> {
    return firstValueFrom(this.http.post<Reply>(
      API_CONFIG.ask, { question, ...context },
    ).pipe(timeout(45_000)));
  }

  transcribe(audio: Blob): Promise<{ transcript: string }> {
    return firstValueFrom(this.http.post<{ transcript: string }>(API_CONFIG.transcribe, audio, {
      headers: { 'Content-Type': audio.type || 'application/octet-stream' },
    }));
  }

  extract(file: File, contentType: string): Promise<{ text: string }> {
    return firstValueFrom(this.http.post<{ text: string }>(API_CONFIG.extract, file, {
      headers: { 'Content-Type': contentType },
    }));
  }
}
