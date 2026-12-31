import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, ChecksumException, DecodeHintType, FormatException, NotFoundException } from '@zxing/library';

const VIDEO_FORMATS = [
  BarcodeFormat.QR_CODE,
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.ITF,
  BarcodeFormat.CODABAR,
  BarcodeFormat.DATA_MATRIX
];

function makeHints(tryHarder) {
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, VIDEO_FORMATS);
  if (tryHarder) hints.set(DecodeHintType.TRY_HARDER, true);
  return hints;
}

const READER_OPTIONS = {
  delayBetweenScanAttempts: 120,
  delayBetweenScanSuccess: 220,
  tryPlayVideoTimeout: 8000
};

// Exception class names are minified by esbuild, so never classify ZXing
// misses by error.name/string. Use instanceof against the imported classes;
// these are the same module instances used by BrowserMultiFormatReader.
function isScanMiss(err) {
  return err instanceof NotFoundException || err instanceof ChecksumException || err instanceof FormatException;
}

/**
 * Camera barcode / QR scanner backed by ZXing.
 * Handles camera lifecycle, camera switching, and still-photo decoding.
 */
export class BarcodeScanner {
  constructor({ onResult, onStateChange, onError } = {}) {
    this.videoReader = new BrowserMultiFormatReader(makeHints(false), READER_OPTIONS);
    this.imageReader = new BrowserMultiFormatReader(makeHints(true), READER_OPTIONS);
    this.onResult = onResult;
    this.onStateChange = onStateChange;
    this.onError = onError;

    this.generation = 0;
    this.controls = null;
    this.stream = null;
    this.videoEl = null;
    this.deviceId = undefined;
    this.deviceLabel = '';
    this.deviceCount = 0;
    this.starting = false;
    this.scanning = false;
    this.locked = false;
  }

  emitState() {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange({
        scanning: this.scanning,
        starting: this.starting,
        canFlip: this.scanning && this.deviceCount > 1,
        deviceLabel: this.deviceLabel
      });
    }
  }

  async start(videoEl, { deviceId } = {}) {
    if (this.starting || this.scanning) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const err = new Error('Camera access is not available in this browser context.');
      err.name = 'InsecureContextError';
      throw err;
    }

    this.videoEl = videoEl;
    if (deviceId) this.deviceId = deviceId;
    this.locked = false;
    const token = ++this.generation;
    this.starting = true;
    this.emitState();

    const videoConstraints = this.deviceId
      ? { deviceId: { exact: this.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
      if (token !== this.generation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      await this.refreshDevices(stream);
      if (token !== this.generation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const controls = await this.videoReader.decodeFromStream(stream, videoEl, (result, error, scanControls) => {
        this.handleScanFrame(token, result, error, scanControls);
      });

      // If the generation changed, the scan was stopped (or a result was
      // accepted) while decodeFromStream was still resolving.
      if (token !== this.generation) {
        if (!this.locked) {
          try {
            controls.stop();
          } catch {
            // Stream may already have been cleaned up.
          }
        }
        return;
      }

      this.controls = controls;
      this.starting = false;
      this.scanning = true;
      this.emitState();
    } catch (err) {
      if (token !== this.generation) return;
      if (stream) {
        try {
          stream.getTracks().forEach((track) => track.stop());
        } catch {
          // ignore
        }
      }
      this.controls = null;
      this.stream = null;
      this.starting = false;
      this.scanning = false;
      this.emitState();
      throw err;
    }
  }

  handleScanFrame(token, result, error, controls) {
    if (token !== this.generation) return;

    if (result) {
      const text = result.getText();
      this.locked = true;
      // Invalidate the in-flight start() continuation and tear down right away.
      this.generation++;
      this.controls = null;
      this.stream = null;
      this.scanning = false;
      this.starting = false;
      try {
        controls.stop();
      } catch {
        // ignore
      }
      this.emitState();
      if (typeof this.onResult === 'function') this.onResult(text);
      return;
    }

    if (error && !isScanMiss(error)) {
      // The ZXing scan loop stops itself on unexpected errors.
      this.generation++;
      this.controls = null;
      this.stream = null;
      this.scanning = false;
      this.starting = false;
      try {
        controls.stop();
      } catch {
        // ignore
      }
      this.emitState();
      if (typeof this.onError === 'function') {
        this.onError('The camera stopped unexpectedly. Please start it again.');
      }
    }
  }

  stop() {
    this.generation++;
    const controls = this.controls;
    this.controls = null;
    if (controls) {
      try {
        controls.stop();
      } catch {
        // ignore
      }
    } else if (this.stream) {
      try {
        this.stream.getTracks().forEach((track) => track.stop());
      } catch {
        // ignore
      }
      if (this.videoEl) {
        try {
          this.videoEl.srcObject = null;
        } catch {
          // ignore
        }
      }
    }
    this.stream = null;
    this.starting = false;
    this.scanning = false;
    this.emitState();
  }

  async refreshDevices(stream) {
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      this.deviceCount = devices.length;
      const track = stream.getVideoTracks()[0];
      const settings = track && typeof track.getSettings === 'function' ? track.getSettings() : {};
      const current = devices.find((d) => settings.deviceId && d.deviceId === settings.deviceId) || devices.find((d) => track && d.label === track.label);
      if (current) {
        this.deviceId = current.deviceId;
        this.deviceLabel = current.label || '';
      } else if (track) {
        this.deviceLabel = track.label || '';
      }
    } catch {
      // Device labels are optional; scanning still works without them.
    }
  }

  async flip() {
    if (!this.scanning || !this.videoEl) return;
    let devices = [];
    try {
      devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    } catch {
      return;
    }
    if (devices.length < 2) return;
    const videoEl = this.videoEl;
    let index = devices.findIndex((d) => d.deviceId === this.deviceId);
    if (index < 0) index = 0;
    const next = devices[(index + 1) % devices.length];
    this.stop();
    await this.start(videoEl, { deviceId: next.deviceId });
  }

  async decodeFile(file) {
    if (!file) throw new Error('No photo was selected.');
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      if (typeof img.decode === 'function') {
        await img.decode();
      } else {
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
        });
      }

      const naturalWidth = img.naturalWidth || img.width;
      const naturalHeight = img.naturalHeight || img.height;
      if (!naturalWidth || !naturalHeight) throw new Error('That image could not be read.');

      const maxSide = 2000;
      const scale = Math.min(1, maxSide / Math.max(naturalWidth, naturalHeight));
      const base = document.createElement('canvas');
      base.width = Math.max(1, Math.round(naturalWidth * scale));
      base.height = Math.max(1, Math.round(naturalHeight * scale));
      const baseCtx = base.getContext('2d', { willReadFrequently: true });
      if (!baseCtx) throw new Error('Image decoding is not available in this browser.');
      baseCtx.drawImage(img, 0, 0, base.width, base.height);

      let lastError = null;
      for (const degrees of [0, 90, 180, 270]) {
        const canvas = degrees === 0 ? base : rotateCanvas(base, degrees);
        try {
          const result = this.imageReader.decodeFromCanvas(canvas);
          return result.getText();
        } catch (err) {
          lastError = err;
          if (isScanMiss(err)) continue;
          throw err;
        }
      }
      if (!lastError || isScanMiss(lastError)) {
        const noCode = new Error('No barcode or QR code was found in that photo.');
        noCode.name = 'PhotoNoCodeError';
        throw noCode;
      }
      throw lastError;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function rotateCanvas(source, degrees) {
  const quarter = degrees === 90 || degrees === 270;
  const out = document.createElement('canvas');
  out.width = quarter ? source.height : source.width;
  out.height = quarter ? source.width : source.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}

export function cameraErrorMessage(err) {
  if (!err) return 'The camera could not be started.';
  if (err.name === 'InsecureContextError' || !window.isSecureContext) {
    return 'Camera scanning needs a secure HTTPS connection. Open Hildingtarie using its https:// address, or use "Scan from photo" or the code field below.';
  }
  switch (err.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was blocked. Allow camera access for this site in your browser settings (on iPhone, check Settings → Safari → Camera), then try again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera was found on this device.';
    case 'NotReadableError':
      return 'The camera is busy or unavailable. Close other apps using the camera and try again.';
    case 'OverconstrainedError':
      return 'This camera does not support the requested settings. Try switching cameras or using "Scan from photo".';
    default:
      return err.message || 'The camera could not be started.';
  }
}
