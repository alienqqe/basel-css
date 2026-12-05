import { defineComponents } from '@iwsdk/core';
import { ChatbotState } from './chatbot-component.js';
import { DialogHandle, SheetDetector } from './sheet-component.js';

export default defineComponents([SheetDetector, DialogHandle, ChatbotState]);
