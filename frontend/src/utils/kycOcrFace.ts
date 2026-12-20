import * as faceapi from '@vladmandic/face-api';
import { createWorker, PSM } from 'tesseract.js';

export interface IdValidationResult {
  valid: boolean;
  normalizedId: string;
  reason?: string;
}

export interface IdVerificationOutcome {
  descriptor128d: number[];
  ocrVerified: boolean;
  extractedText: string;
  detectedFaceCount: number;
  usedCroppedPortrait: boolean;
  cropBox: { x: number; y: number; width: number; height: number };
}

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const MASKED_PATTERN = /[*X]{4,}|MASK|REDACTED|XXXX/i;

export function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizeConfusableDigits(text: string): string {
  return text
    .toUpperCase()
    .replace(/[OQD]/g, '0')
    .replace(/[IL|]/g, '1')
    .replace(/Z/g, '2')
    .replace(/S/g, '5')
    .replace(/B/g, '8')
    .replace(/[^0-9]/g, '');
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

export function validateUnmaskedIdNumber(idType: string, rawId: string): IdValidationResult {
  const normalizedType = idType.trim().toUpperCase();
  const compact = rawId.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (!compact || compact.length < 5) {
    return { valid: false, normalizedId: compact, reason: 'Enter a complete ID number.' };
  }

  if (MASKED_PATTERN.test(rawId) || MASKED_PATTERN.test(compact)) {
    return {
      valid: false,
      normalizedId: compact,
      reason: 'Masked ID numbers are not accepted. Enter the full unmasked ID.',
    };
  }

  if (normalizedType === 'PAN' && !PAN_REGEX.test(compact)) {
    return {
      valid: false,
      normalizedId: compact,
      reason: 'Invalid PAN format. Expected 10 characters (e.g., ABCDE1234F).',
    };
  }

  if (normalizedType === 'NATIONAL_ID' && !/^\d{12}$/.test(compact)) {
    return {
      valid: false,
      normalizedId: compact,
      reason: 'Invalid 12-digit ID format. Enter all 12 unmasked digits.',
    };
  }

  return { valid: true, normalizedId: compact };
}

function matchesIdWithPrecision(
  idType: string,
  normalizedId: string,
  combinedOcrText: string,
  digitPassTexts: string[]
): boolean {
  const normId = normalizeForMatch(normalizedId);
  const normOcr = normalizeForMatch(combinedOcrText);
  const confusableOcr = normalizeConfusableDigits(combinedOcrText);

  const digitCandidates = digitPassTexts.flatMap((t) => [
    t.replace(/\D/g, ''),
    normalizeConfusableDigits(t),
  ]);

  if (
    normOcr.includes(normId) ||
    confusableOcr.includes(normId) ||
    digitCandidates.some((d) => d.includes(normId))
  ) {
    return true;
  }

  const is12DigitNationalId =
    idType.trim().toUpperCase() === 'NATIONAL_ID' && /^\d{12}$/.test(normId);

  if (is12DigitNationalId) {
    const blocks = [normId.slice(0, 4), normId.slice(4, 8), normId.slice(8, 12)];
    const matchedBlocks = blocks.filter(
      (b) =>
        normOcr.includes(b) ||
        confusableOcr.includes(b) ||
        digitCandidates.some((d) => d.includes(b))
    ).length;

    if (matchedBlocks >= 2) {
      return true;
    }

    // Sliding 12-digit fuzzy window across OCR passes (tolerates up to 2 misread digits)
    const allDigitStreams = [confusableOcr, ...digitCandidates].filter((s) => s.length >= 12);
    for (const stream of allDigitStreams) {
      for (let i = 0; i <= stream.length - 12; i += 1) {
        const win = stream.slice(i, i + 12);
        if (levenshteinDistance(win, normId) <= 2) {
          return true;
        }
      }
    }
  }

  return false;
}

export function computeEuclideanDistance(a: number[], b: number[]): number {
  if (a.length !== 128 || b.length !== 128) {
    return Number.POSITIVE_INFINITY;
  }
  let sumSq = 0;
  for (let i = 0; i < 128; i += 1) {
    const diff = a[i] - b[i];
    sumSq += diff * diff;
  }
  return Math.sqrt(sumSq);
}

export function imageToCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const width = img.naturalWidth || img.width || 640;
  const height = img.naturalHeight || img.height || 480;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for ID verification.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

function createScaledCanvas(
  source: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  targetSize: number
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = targetSize;
  out.height = targetSize;
  const ctx = out.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize scaled portrait canvas.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, targetSize, targetSize);
  return out;
}

function createCropCanvas(
  source: HTMLCanvasElement,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  minWidth = 1200
): HTMLCanvasElement {
  const sx = Math.max(0, Math.floor(source.width * rx));
  const sy = Math.max(0, Math.floor(source.height * ry));
  const sw = Math.max(1, Math.min(source.width - sx, Math.floor(source.width * rw)));
  const sh = Math.max(1, Math.min(source.height - sy, Math.floor(source.height * rh)));

  const scale = sw < minWidth ? Math.min(3, minWidth / sw) : 1;
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(sw * scale));
  out.height = Math.max(1, Math.round(sh * scale));
  const ctx = out.getContext('2d');
  if (!ctx) return source;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return out;
}

function createAdaptiveGrayscaleCanvas(source: HTMLCanvasElement, threshold = 132): HTMLCanvasElement {
  const scale = source.width < 1200 ? 2 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return source;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);

  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const spread = (lum - threshold) * 2.2 + 128;
    const clamped = spread < 0 ? 0 : spread > 255 ? 255 : spread;
    data[i] = clamped;
    data[i + 1] = clamped;
    data[i + 2] = clamped;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

async function extractPortraitDescriptor(
  fullCanvas: HTMLCanvasElement
): Promise<{
  descriptor: number[];
  faceCount: number;
  usedCrop: boolean;
  cropBox: { x: number; y: number; width: number; height: number };
}> {
  const fullDetections = await faceapi
    .detectAllFaces(fullCanvas)
    .withFaceLandmarks()
    .withFaceDescriptors();

  if (fullDetections.length > 1) {
    throw new Error('Multiple faces detected on the ID card image. Upload a single-person ID card.');
  }

  if (fullDetections.length === 1) {
    const box = fullDetections[0].detection.box;
    return {
      descriptor: Array.from(fullDetections[0].descriptor),
      faceCount: 1,
      usedCrop: false,
      cropBox: {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.round(box.width),
        height: Math.round(box.height),
      },
    };
  }

  // Small ID-card portraits often miss full-card detection; probe candidate zones.
  const candidateBoxes = [
    { x: 0, y: 0.12, w: 0.45, h: 0.78 },
    { x: 0.02, y: 0.05, w: 0.55, h: 0.9 },
    { x: 0.45, y: 0.12, w: 0.5, h: 0.78 },
  ];

  for (const zone of candidateBoxes) {
    const sx = Math.max(0, Math.floor(fullCanvas.width * zone.x));
    const sy = Math.max(0, Math.floor(fullCanvas.height * zone.y));
    const sw = Math.min(fullCanvas.width - sx, Math.floor(fullCanvas.width * zone.w));
    const sh = Math.min(fullCanvas.height - sy, Math.floor(fullCanvas.height * zone.h));
    if (sw < 24 || sh < 24) continue;

    const zoomed = createScaledCanvas(fullCanvas, sx, sy, sw, sh, 320);
    const detections = await faceapi
      .detectAllFaces(zoomed)
      .withFaceLandmarks()
      .withFaceDescriptors();

    if (detections.length === 1) {
      const box = detections[0].detection.box;
      const padX = box.width * 0.35;
      const padY = box.height * 0.4;
      const px = Math.max(0, box.x - padX);
      const py = Math.max(0, box.y - padY);
      const pw = Math.min(zoomed.width - px, box.width + padX * 2);
      const ph = Math.min(zoomed.height - py, box.height + padY * 2);

      const enhanced = createScaledCanvas(zoomed, px, py, pw, ph, 256);
      const refined = await faceapi
        .detectSingleFace(enhanced)
        .withFaceLandmarks()
        .withFaceDescriptor();

      const descriptor = refined
        ? Array.from(refined.descriptor)
        : Array.from(detections[0].descriptor);

      return {
        descriptor,
        faceCount: 1,
        usedCrop: true,
        cropBox: {
          x: sx + Math.round((px / 320) * sw),
          y: sy + Math.round((py / 320) * sh),
          width: Math.max(1, Math.round((pw / 320) * sw)),
          height: Math.max(1, Math.round((ph / 320) * sh)),
        },
      };
    }
  }

  throw new Error(
    'No face detected on the ID card image (including zoomed portrait regions). Upload a sharper card.'
  );
}

export async function verifyIdCardOcrAndFace(params: {
  imgElement: HTMLImageElement;
  fullName: string;
  idType: string;
  idNumber: string;
}): Promise<IdVerificationOutcome> {
  const idCheck = validateUnmaskedIdNumber(params.idType, params.idNumber);
  if (!idCheck.valid) {
    throw new Error(idCheck.reason || 'Invalid unmasked ID number.');
  }

  const fullCanvas = imageToCanvas(params.imgElement);
  const portrait = await extractPortraitDescriptor(fullCanvas);

  const ocrCanvas = createAdaptiveGrayscaleCanvas(fullCanvas, 132);
  const lowerDigitsCanvas = createAdaptiveGrayscaleCanvas(
    createCropCanvas(fullCanvas, 0.05, 0.42, 0.9, 0.56, 1400),
    120
  );

  const worker = await createWorker('eng');
  let extractedText = '';
  const digitPassTexts: string[] = [];

  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.AUTO,
      tessedit_char_whitelist:
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 /.-',
    });
    const fullResult = await worker.recognize(ocrCanvas);
    extractedText = fullResult?.data?.text || '';

    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
      tessedit_char_whitelist: '0123456789 ',
    });
    const digitsLower = await worker.recognize(lowerDigitsCanvas);
    const digitsFull = await worker.recognize(ocrCanvas);

    digitPassTexts.push(digitsLower?.data?.text || '', digitsFull?.data?.text || '');
    extractedText = `${extractedText}\n${digitsLower?.data?.text || ''}\n${digitsFull?.data?.text || ''}`;
  } finally {
    await worker.terminate();
  }

  const normalizedOcr = normalizeForMatch(extractedText);
  const nameTokens = params.fullName
    .trim()
    .split(/\s+/)
    .map((part) => normalizeForMatch(part))
    .filter((part) => part.length >= 2);

  if (normalizedOcr.length < 6) {
    throw new Error('ID card text is unclear or missing. Ensure the card shows both face and text.');
  }
  if (!matchesIdWithPrecision(params.idType, idCheck.normalizedId, extractedText, digitPassTexts)) {
    throw new Error('Entered unmasked ID number does not match the OCR text on the ID card.');
  }
  if (nameTokens.length === 0 || !nameTokens.some((tok) => normalizedOcr.includes(tok))) {
    throw new Error('Entered full name does not match the OCR text on the ID card.');
  }

  return {
    descriptor128d: portrait.descriptor,
    ocrVerified: true,
    extractedText,
    detectedFaceCount: portrait.faceCount,
    usedCroppedPortrait: portrait.usedCrop,
    cropBox: portrait.cropBox,
  };
}