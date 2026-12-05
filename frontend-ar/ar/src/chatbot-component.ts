import { createComponent, Types } from '@iwsdk/core';

export const ChatbotLanguage = {
  EN: 'en',
  DE: 'de',
  FR: 'fr',
  IT: 'it',
} as const;

export const ChatbotState = createComponent('ChatbotState', {
  open: { type: Types.Boolean, default: false },
  busy: { type: Types.Boolean, default: false },
  recording: { type: Types.Boolean, default: false },
  language: {
    type: Types.Enum,
    enum: ChatbotLanguage,
    default: ChatbotLanguage.EN,
  },
  messageCount: { type: Types.Int16, default: 0 },
  hasDocument: { type: Types.Boolean, default: false },
  privacyOpen: { type: Types.Boolean, default: false },
  followView: { type: Types.Boolean, default: true },
});
