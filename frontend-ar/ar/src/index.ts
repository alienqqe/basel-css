import { World } from '@iwsdk/core';
import projectOptions from 'virtual:iwsdk-project';
import { ChatbotSystem } from './chatbot-system.js';
import { SheetCaptureSystem } from './sheet-capture.js';

World.create(
  document.getElementById('scene-container') as HTMLDivElement,
  projectOptions,
).then((world) => {
  world.registerSystem(SheetCaptureSystem);
  world.registerSystem(ChatbotSystem);
});
