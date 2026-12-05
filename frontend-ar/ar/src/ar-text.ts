import type { Language } from '@frontend/chat-core';

const arEnglish = {
  sheetPrompt: 'Hold sheet close to read, then capture',
  sheetCapturing: 'Capturing photo...',
  sheetAttached: 'Photo attached',
  sheetUnavailable: 'Headset camera unavailable in browser',
  captureBtn: 'Capture Sheet',
  allowCamBtn: 'Allow Camera',
  enterXr: 'Enter XR',
  exitXr: 'Exit XR',
  typeBtn: 'Type',
  moveHint: 'Grab bar to move',
  followOn: 'Follow',
  followOff: 'Pinned',
};

export type ArText = typeof arEnglish;

export const AR_TEXT: Record<Language, ArText> = {
  en: arEnglish,
  de: {
    sheetPrompt: 'Blatt nah vor das Headset halten und aufnehmen',
    sheetCapturing: 'Foto wird aufgenommen...',
    sheetAttached: 'Foto angehaengt',
    sheetUnavailable: 'Headset-Kamera im Browser nicht verfuegbar',
    captureBtn: 'Blatt aufnehmen',
    allowCamBtn: 'Kamera erlauben',
    enterXr: 'Enter XR',
    exitXr: 'Exit XR',
    typeBtn: 'Schreiben',
    moveHint: 'Zum Bewegen greifen',
    followOn: 'Folgen',
    followOff: 'Fixiert',
  },
  fr: {
    sheetPrompt: 'Tenez la feuille pres du casque puis capturez',
    sheetCapturing: 'Capture de la photo...',
    sheetAttached: 'Photo jointe',
    sheetUnavailable: 'Camera du casque indisponible dans le navigateur',
    captureBtn: 'Capturer feuille',
    allowCamBtn: 'Autoriser camera',
    enterXr: 'Enter XR',
    exitXr: 'Exit XR',
    typeBtn: 'Ecrire',
    moveHint: 'Saisir pour deplacer',
    followOn: 'Suivre',
    followOff: 'Fixe',
  },
  it: {
    sheetPrompt: 'Tieni il foglio vicino al visore poi scatta',
    sheetCapturing: 'Acquisizione foto...',
    sheetAttached: 'Foto allegata',
    sheetUnavailable: 'Fotocamera visore non disponibile nel browser',
    captureBtn: 'Scatta foglio',
    allowCamBtn: 'Consenti camera',
    enterXr: 'Enter XR',
    exitXr: 'Exit XR',
    typeBtn: 'Scrivi',
    moveHint: 'Afferra per spostare',
    followOn: 'Segui',
    followOff: 'Fisso',
  },
};
