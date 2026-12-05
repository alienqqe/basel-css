import { createSystem, Entity } from '@iwsdk/core';
import {
  SheetCaptureStatus,
  type SheetCaptureStatusValue,
  SheetDetector,
} from './sheet-component.js';

const CAMERA_PERMISSION_TIMEOUT_MS = 25000;
const VIDEO_READY_TIMEOUT_MS = 8000;
const BACK_CAMERA_RE = /back|environment|rear|passthrough|world/iu;

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function openEnvironmentStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 960 },
      },
      audio: false,
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === 'OverconstrainedError' ||
        error.name === 'ConstraintNotSatisfiedError')
    ) {
      return navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
    }
    throw error;
  }
}

async function preferOutwardCameraStream(
  initialStream: MediaStream,
): Promise<MediaStream> {
  const track = initialStream.getVideoTracks()[0];
  const currentLabel = track?.label ?? '';
  if (BACK_CAMERA_RE.test(currentLabel)) {
    return initialStream;
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const backCamera = devices.find(
      (device) =>
        device.kind === 'videoinput' && BACK_CAMERA_RE.test(device.label),
    );
    if (!backCamera) {
      return initialStream;
    }

    const currentDeviceId = track?.getSettings?.().deviceId;
    if (currentDeviceId && currentDeviceId === backCamera.deviceId) {
      return initialStream;
    }

    initialStream.getTracks().forEach((t) => t.stop());
    return await navigator.mediaDevices.getUserMedia({
      video: {
        deviceId: { exact: backCamera.deviceId },
        width: { ideal: 1280 },
        height: { ideal: 960 },
      },
      audio: false,
    });
  } catch {
    return initialStream;
  }
}

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * One-shot camera capture system: opens a single camera stream directly when
 * requested by a button press, snaps one frame, and stops the stream at once.
 */
export class SheetCaptureSystem extends createSystem({
  detectors: { required: [SheetDetector] },
}) {
  private busy = false;
  private statusDetail = '';
  private permissionGranted = false;
  private readonly listeners = new Set<() => void>();

  init(): void {
    void this.refreshPermissionState();
    this.cleanupFuncs.push(() => {
      this.listeners.clear();
    });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  hasCameraPermission(): boolean {
    return this.permissionGranted;
  }

  async refreshPermissionState(): Promise<PermissionState | 'unknown'> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.permissions?.query
    ) {
      return 'unknown';
    }
    try {
      const result = await navigator.permissions.query({
        name: 'camera' as PermissionName,
      });
      this.permissionGranted = result.state === 'granted';
      this.notifyListeners();
      return result.state;
    } catch {
      return 'unknown';
    }
  }

  getStatus(): {
    status: SheetCaptureStatusValue;
    captured: boolean;
    lastFileName: string;
    detail: string;
    permissionGranted: boolean;
  } {
    const detector = this.getDetectorEntity();
    return {
      status:
        (detector?.getValue(
          SheetDetector,
          'status',
        ) as SheetCaptureStatusValue) ?? SheetCaptureStatus.Idle,
      captured: Boolean(detector?.getValue(SheetDetector, 'captured')),
      lastFileName: String(
        detector?.getValue(SheetDetector, 'lastFileName') ?? '',
      ),
      detail: this.statusDetail,
      permissionGranted: this.permissionGranted,
    };
  }

  setStatus(
    status: SheetCaptureStatusValue,
    options?: {
      captured?: boolean;
      fileName?: string;
      detail?: string;
    },
  ): void {
    const detector = this.getDetectorEntity();
    if (!detector) return;
    detector.setValue(SheetDetector, 'status', status);
    if (options?.captured !== undefined) {
      detector.setValue(SheetDetector, 'captured', options.captured);
    }
    if (options?.fileName !== undefined) {
      detector.setValue(SheetDetector, 'lastFileName', options.fileName);
    }
    if (options?.detail !== undefined) {
      this.statusDetail = options.detail;
    }
    this.notifyListeners();
  }

  /**
   * Requests browser camera permission in 2D before entering XR so Quest
   * Browser can display its system camera permission prompt visibly.
   */
  async requestPermissionIn2D(): Promise<boolean> {
    if (this.busy) return false;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      this.setStatus(SheetCaptureStatus.Unavailable, {
        detail: 'Camera API unavailable in this browser.',
      });
      return false;
    }

    this.busy = true;
    this.setStatus(SheetCaptureStatus.Capturing, { detail: '' });
    let stream: MediaStream | null = null;
    try {
      stream = await withTimeout(
        openEnvironmentStream(),
        CAMERA_PERMISSION_TIMEOUT_MS,
        'Camera permission prompt timed out.',
      );
      this.permissionGranted = true;
      const devices = await navigator.mediaDevices
        .enumerateDevices()
        .catch(() => []);
      const videoCount = devices.filter((d) => d.kind === 'videoinput').length;
      this.setStatus(SheetCaptureStatus.Idle, {
        detail: `Camera ready (${videoCount} video input${videoCount === 1 ? '' : 's'})`,
      });
      return true;
    } catch (error) {
      this.setStatus(SheetCaptureStatus.Unavailable, {
        detail: this.formatCameraError(error, false),
      });
      return false;
    } finally {
      stopStream(stream);
      this.busy = false;
    }
  }

  /**
   * Captures exactly one video frame on demand, then closes the camera stream.
   */
  async captureOnce(inImmersiveXr = false): Promise<HTMLCanvasElement | null> {
    if (this.busy) return null;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      this.setStatus(SheetCaptureStatus.Unavailable, {
        detail: 'Camera API unavailable in this browser.',
      });
      return null;
    }

    const permState = await this.refreshPermissionState();
    this.busy = true;
    this.setStatus(SheetCaptureStatus.Capturing, {
      detail:
        inImmersiveXr && permState !== 'granted'
          ? 'Waiting for camera access (if no popup shows, Exit XR and tap Allow Camera)...'
          : '',
    });

    let stream: MediaStream | null = null;
    let video: HTMLVideoElement | null = null;
    try {
      const initialStream = await withTimeout(
        openEnvironmentStream(),
        CAMERA_PERMISSION_TIMEOUT_MS,
        inImmersiveXr
          ? 'Camera prompt timed out in XR. Tap Exit XR, tap Allow Camera in 2D, then re-enter XR.'
          : 'Camera permission prompt timed out or no camera available.',
      );
      stream = await preferOutwardCameraStream(initialStream);
      this.permissionGranted = true;

      video = document.createElement('video');
      video.setAttribute('playsinline', '');
      video.setAttribute('autoplay', '');
      video.muted = true;
      video.srcObject = stream;

      await withTimeout(
        this.waitForVideoReady(video),
        VIDEO_READY_TIMEOUT_MS,
        'Camera opened but produced no video frame.',
      );
      await video.play();
      // Give the camera a short tick to deliver a non-blank exposure frame.
      await new Promise((resolve) => setTimeout(resolve, 150));

      if (video.videoWidth === 0 || video.videoHeight === 0) {
        this.setStatus(SheetCaptureStatus.Error, {
          detail: 'Camera video dimensions are 0x0.',
        });
        return null;
      }

      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
      if (!ctx) {
        this.setStatus(SheetCaptureStatus.Error, {
          detail: 'Could not create 2D capture canvas.',
        });
        return null;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas;
    } catch (error) {
      this.setStatus(SheetCaptureStatus.Unavailable, {
        detail: this.formatCameraError(error, inImmersiveXr),
      });
      return null;
    } finally {
      if (video) {
        video.pause();
        video.srcObject = null;
      }
      stopStream(stream);
      this.busy = false;
    }
  }

  private waitForVideoReady(video: HTMLVideoElement): Promise<void> {
    if (video.readyState >= 2 && video.videoWidth > 0) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Camera video element failed to load stream.'));
      };
      const cleanup = () => {
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('canplay', onReady);
        video.removeEventListener('error', onError);
      };
      video.addEventListener('loadeddata', onReady);
      video.addEventListener('canplay', onReady);
      video.addEventListener('error', onError);
    });
  }

  private formatCameraError(error: unknown, inImmersiveXr: boolean): string {
    if (error instanceof DOMException) {
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        return inImmersiveXr
          ? 'Camera permission blocked in XR. Tap Exit XR, tap Allow Camera in 2D, and check Quest Browser camera permissions.'
          : 'Camera permission denied. Allow camera access in browser/Quest settings.';
      }
      if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
        return 'No camera exposed by Quest Browser (check chrome://flags experimental web features or Horizon OS camera permission).';
      }
      if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
        return 'Camera is busy or blocked by Horizon OS while another view holds it.';
      }
      return `${error.name}: ${error.message}`;
    }
    return error instanceof Error ? error.message : 'Camera unavailable.';
  }

  private getDetectorEntity(): Entity | undefined {
    return this.queries.detectors.entities.values().next().value;
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
