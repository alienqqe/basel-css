import { AssetType, defineAssets } from '@iwsdk/core';
import { createDialogHandlePrototype } from './scene-assets/handle.scene-asset.js';

const publicAssetUrl = (filePath: string): string =>
  `${import.meta.env.BASE_URL}${filePath.replace(/^\/+/u, '')}`;

const uikitml = (fileName: string, name: string) => ({
  url: publicAssetUrl(`ui/${fileName}`),
  type: AssetType.UIKitML,
  name,
});

export default defineAssets({
  'dialog-handle': createDialogHandlePrototype(),
  'chat-launcher': uikitml('chat-launcher.uikitml', 'Chat Launcher'),
  'chatbot-panel': uikitml('chatbot.uikitml', 'Apertus Chatbot'),
});
