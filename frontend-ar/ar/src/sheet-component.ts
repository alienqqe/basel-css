import { createComponent, Types } from '@iwsdk/core';

export const SheetCaptureStatus = {
  Idle: 'idle',
  Capturing: 'capturing',
  Attached: 'attached',
  Unavailable: 'unavailable',
  Error: 'error',
} as const;

export type SheetCaptureStatusValue =
  (typeof SheetCaptureStatus)[keyof typeof SheetCaptureStatus];

export const SheetDetector = createComponent('SheetDetector', {
  status: {
    type: Types.Enum,
    enum: SheetCaptureStatus,
    default: SheetCaptureStatus.Idle,
  },
  captured: { type: Types.Boolean, default: false },
  lastFileName: { type: Types.String, default: '' },
});

export const DialogHandle = createComponent('DialogHandle', {});
