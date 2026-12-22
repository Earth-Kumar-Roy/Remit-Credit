import React, { useEffect, useRef, useState } from 'react';
import * as faceapi from '@vladmandic/face-api';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Loader2,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';

interface LivenessCameraModalProps {
  isOpen: boolean;
  idDescriptor: number[] | null;
  maxMatchDistance?: number;
  onClose: () => void;
  onVerified: (cameraDescriptor: number[], distance: number) => void;
}

type TurnDirection = 'left' | 'right';
type ChallengePhase = 'center' | 'second_turn' | 'complete';

const MODELS_URL = '/models';
const FACE_DETECTOR_OPTS = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.25 });

const HIGH_RISK_DEVICE_CLASSES = new Set(['cell phone', 'laptop', 'tv', 'tablet']);
const SECONDARY_PROP_CLASSES = new Set(['remote', 'book']);

const YAW_THRESHOLD = 0.17;
const CENTER_REQUIRED_FRAMES = 4;
const MAX_MISSED_FACE_FRAMES = 2;
const SPOOF_HOLD_FRAMES = 6;
const MAX_MATCH_DISTANCE_DEFAULT = 0.55;

// Normalized circle geometry in [0..1] mirrored display space
const CIRCLE_CX = 0.5;
const CIRCLE_CY = 0.5;
const CIRCLE_R = 0.31;
const NUM_TICKS = 36;

let faceModelsPromise: Promise<void> | null = null;
let cocoModelPromise: Promise<cocoSsd.ObjectDetection> | null = null;

async function ensureDetectionModels(): Promise<cocoSsd.ObjectDetection> {
  if (!faceModelsPromise) {
    faceModelsPromise = (async () => {
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri(MODELS_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODELS_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODELS_URL),
      ]);
    })().catch((err) => {
      faceModelsPromise = null;
      throw err;
    });
  }

  if (!cocoModelPromise) {
    cocoModelPromise = cocoSsd
      .load({ base: 'lite_mobilenet_v2' })
      .catch((err) => {
        cocoModelPromise = null;
        throw err;
      });
  }

  await faceModelsPromise;
  return cocoModelPromise;
}

function computeEuclideanDistance(a: number[], b: number[]): number {
  let sumSq = 0;
  for (let i = 0; i < 128; i += 1) {
    const diff = a[i] - b[i];
    sumSq += diff * diff;
  }
  return Math.sqrt(sumSq);
}

/**
 * Estimates horizontal head yaw using eye centers and nose tip in mirrored display space.
 * Negative => viewer's left, Positive => viewer's right.
 */
function computeMirroredYawRatio(landmarks: faceapi.FaceLandmarks68): number {
  const pts = landmarks.positions;
  const leftEyePts = pts.slice(36, 42);
  const rightEyePts = pts.slice(42, 48);
  const noseTip = pts[30];

  const leftEyeX = leftEyePts.reduce((acc, p) => acc + p.x, 0) / leftEyePts.length;
  const rightEyeX = rightEyePts.reduce((acc, p) => acc + p.x, 0) / rightEyePts.length;
  const eyeSpan = Math.max(1, rightEyeX - leftEyeX);
  const eyeMidX = (leftEyeX + rightEyeX) / 2;

  return -((noseTip.x - eyeMidX) / (eyeSpan * 0.5));
}

/**
 * Allows small left/right turn movement inside the circle (slightly wider than strict center),
 * while rejecting faces outside the ring or blown up to full screen.
 */
function isFaceWithinCircleBounds(
  box: faceapi.Box,
  videoWidth: number,
  videoHeight: number
): boolean {
  if (videoWidth <= 0 || videoHeight <= 0) return false;

  const mirroredLeft = 1 - (box.x + box.width) / videoWidth;
  const mirroredRight = 1 - box.x / videoWidth;
  const top = box.y / videoHeight;
  const bottom = (box.y + box.height) / videoHeight;

  const centerX = (mirroredLeft + mirroredRight) / 2;
  const centerY = (top + bottom) / 2;

  const distFromCenter = Math.hypot(centerX - CIRCLE_CX, centerY - CIRCLE_CY);
  const maxAllowedCenterOffset = CIRCLE_R * 0.68;

  const widthRatio = mirroredRight - mirroredLeft;
  const heightRatio = bottom - top;

  return (
    distFromCenter <= maxAllowedCenterOffset &&
    widthRatio >= 0.16 &&
    widthRatio <= CIRCLE_R * 2.35 &&
    heightRatio >= 0.18 &&
    heightRatio <= CIRCLE_R * 2.45
  );
}

function isBannedObject(obj: cocoSsd.DetectedObject): boolean {
  const cls = obj.class.toLowerCase();
  if (HIGH_RISK_DEVICE_CLASSES.has(cls)) return obj.score >= 0.25;
  if (SECONDARY_PROP_CLASSES.has(cls)) return obj.score >= 0.38;
  return false;
}

/**
 * Lightweight secondary screen-spoof check for phones held close to the lens:
 * detects a tight rectangular border / high-luma clipping around the face box.
 */
function detectScreenGlareSpoof(
  video: HTMLVideoElement,
  sampleCanvas: HTMLCanvasElement,
  box: faceapi.Box
): boolean {
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;

  const padX = box.width * 0.25;
  const padY = box.height * 0.18;
  const sx = Math.max(0, Math.floor(box.x - padX));
  const sy = Math.max(0, Math.floor(box.y - padY));
  const sw = Math.min(video.videoWidth - sx, Math.ceil(box.width + padX * 2));
  const sh = Math.min(video.videoHeight - sy, Math.ceil(box.height + padY * 2));
  if (sw < 24 || sh < 24) return false;

  sampleCanvas.width = 64;
  sampleCanvas.height = 64;
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, 64, 64);
  const { data } = ctx.getImageData(0, 0, 64, 64);

  let clippedPixels = 0;
  let totalPixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (r > 246 && g > 246 && b > 246) clippedPixels += 1;
    totalPixels += 1;
  }

  return totalPixels > 0 && clippedPixels / totalPixels > 0.16;
}

export const LivenessCameraModal: React.FC<LivenessCameraModalProps> = ({
  isOpen,
  idDescriptor,
  maxMatchDistance = MAX_MATCH_DISTANCE_DEFAULT,
  onClose,
  onVerified,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const isRunningRef = useRef(false);
  const autoCapturingRef = useRef(false);

  const [isInitializing, setIsInitializing] = useState(true);
  const [phase, setPhase] = useState<ChallengePhase>('center');
  const [firstTurn, setFirstTurn] = useState<TurnDirection | null>(null);
  const [lookedLeft, setLookedLeft] = useState(false);
  const [lookedRight, setLookedRight] = useState(false);
  const [spoofDetected, setSpoofDetected] = useState(false);
  const [multipleFaces, setMultipleFaces] = useState(false);
  const [faceInsideRing, setFaceInsideRing] = useState(false);
  const [statusText, setStatusText] = useState('Loading liveness models...');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isAutoCapturing, setIsAutoCapturing] = useState(false);

  const phaseRef = useRef<ChallengePhase>('center');
  const firstTurnRef = useRef<TurnDirection | null>(null);
  const lookedLeftRef = useRef(false);
  const lookedRightRef = useRef(false);
  const centeredFramesRef = useRef(0);
  const missedFaceFramesRef = useRef(0);
  const spoofHoldRef = useRef(0);
  const spoofActiveRef = useRef(false);
  const multiFaceRef = useRef(false);
  const insideRingRef = useRef(false);

  const cleanupCamera = () => {
    isRunningRef.current = false;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  const resetChallengeState = (reasonStatus: string) => {
    const hadPartialProgress = lookedLeftRef.current || lookedRightRef.current;
    phaseRef.current = 'center';
    firstTurnRef.current = null;
    lookedLeftRef.current = false;
    lookedRightRef.current = false;
    centeredFramesRef.current = 0;

    setPhase('center');
    setFirstTurn(null);
    setLookedLeft(false);
    setLookedRight(false);
    setStatusText(hadPartialProgress ? `Restarted: ${reasonStatus}` : reasonStatus);
  };

  const triggerAutoCapture = async () => {
    if (autoCapturingRef.current) return;
    if (!idDescriptor || idDescriptor.length !== 128) {
      setErrorMsg('ID card 128-D face descriptor is missing.');
      return;
    }
    if (
      spoofActiveRef.current ||
      multiFaceRef.current ||
      !insideRingRef.current ||
      !lookedLeftRef.current ||
      !lookedRightRef.current ||
      !videoRef.current
    ) {
      return;
    }

    autoCapturingRef.current = true;
    setIsAutoCapturing(true);
    setErrorMsg(null);
    setStatusText('Liveness verified inside circle — capturing 128-D face...');

    try {
      const vid = videoRef.current;
      const detection = await faceapi
        .detectSingleFace(vid, FACE_DETECTOR_OPTS)
        .withFaceLandmarks()
        .withFaceDescriptor();

      if (
        !detection ||
        spoofActiveRef.current ||
        multiFaceRef.current ||
        !isFaceWithinCircleBounds(detection.detection.box, vid.videoWidth, vid.videoHeight)
      ) {
        autoCapturingRef.current = false;
        setIsAutoCapturing(false);
        resetChallengeState('Keep your face inside the circle to capture.');
        return;
      }

      const camVec = Array.from(detection.descriptor);
      const distance = computeEuclideanDistance(idDescriptor, camVec);

      if (distance > maxMatchDistance) {
        throw new Error(
          `Live face does not match ID card face (distance ${distance.toFixed(3)} > ${maxMatchDistance.toFixed(2)}).`
        );
      }

      cleanupCamera();
      onVerified(camVec, distance);
    } catch (err) {
      autoCapturingRef.current = false;
      setIsAutoCapturing(false);
      resetChallengeState(err instanceof Error ? err.message : 'Auto-capture failed.');
    }
  };

  useEffect(() => {
    if (!isOpen) {
      cleanupCamera();
      return;
    }

    let cancelled = false;
    autoCapturingRef.current = false;
    phaseRef.current = 'center';
    firstTurnRef.current = null;
    lookedLeftRef.current = false;
    lookedRightRef.current = false;
    centeredFramesRef.current = 0;
    missedFaceFramesRef.current = 0;
    spoofHoldRef.current = 0;
    spoofActiveRef.current = false;
    multiFaceRef.current = false;
    insideRingRef.current = false;

    setPhase('center');
    setFirstTurn(null);
    setLookedLeft(false);
    setLookedRight(false);
    setSpoofDetected(false);
    setMultipleFaces(false);
    setFaceInsideRing(false);
    setErrorMsg(null);
    setIsInitializing(true);
    setIsAutoCapturing(false);
    setStatusText('Loading liveness models...');

    (async () => {
      try {
        const cocoModel = await ensureDetectionModels();
        if (cancelled) return;

        const mediaStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        if (cancelled) {
          mediaStream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = mediaStream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = mediaStream;
        await video.play();

        setIsInitializing(false);
        setStatusText(
          'Keep your face inside the circle with no phones/screens, then turn LEFT or RIGHT.'
        );
        isRunningRef.current = true;

        let frameCount = 0;
        let lastObjects: cocoSsd.DetectedObject[] = [];

        const detectLoop = async () => {
          if (!isRunningRef.current || !videoRef.current || !overlayCanvasRef.current) return;

          const vid = videoRef.current;
          const canvas = overlayCanvasRef.current;
          if (vid.readyState >= 2 && vid.videoWidth > 0 && vid.videoHeight > 0) {
            if (canvas.width !== vid.videoWidth || canvas.height !== vid.videoHeight) {
              canvas.width = vid.videoWidth;
              canvas.height = vid.videoHeight;
            }

            const ctx = canvas.getContext('2d');
            if (ctx && !autoCapturingRef.current) {
              if (frameCount % 2 === 0) {
                try {
                  lastObjects = await cocoModel.detect(vid);
                } catch {
                  // Ignore transient frame errors
                }
              }
              frameCount += 1;

              const faceDetections = await faceapi
                .detectAllFaces(vid, FACE_DETECTOR_OPTS)
                .withFaceLandmarks();

              ctx.clearRect(0, 0, canvas.width, canvas.height);

              let frameHasBannedObject = false;
              ctx.save();
              ctx.translate(canvas.width, 0);
              ctx.scale(-1, 1);

              for (const obj of lastObjects) {
                if (!isBannedObject(obj)) continue;
                frameHasBannedObject = true;
                const [x, y, w, h] = obj.bbox;
                ctx.strokeStyle = '#dc2626';
                ctx.lineWidth = 3;
                ctx.strokeRect(x, y, w, h);

                ctx.save();
                ctx.translate(x + w, y);
                ctx.scale(-1, 1);
                const label = `BLOCKED: ${obj.class.toUpperCase()}`;
                ctx.font = 'bold 12px monospace';
                const textW = ctx.measureText(label).width + 10;
                ctx.fillStyle = '#dc2626';
                ctx.fillRect(0, Math.max(0, -20), textW, 20);
                ctx.fillStyle = '#ffffff';
                ctx.fillText(label, 5, Math.max(14, -5));
                ctx.restore();
              }

              ctx.restore();

              const hasMulti = faceDetections.length > 1;
              multiFaceRef.current = hasMulti;
              setMultipleFaces(hasMulti);

              const singleFace = faceDetections.length === 1 ? faceDetections[0] : null;
              const insideNow = singleFace
                ? isFaceWithinCircleBounds(singleFace.detection.box, vid.videoWidth, vid.videoHeight)
                : false;

              if (singleFace && sampleCanvasRef.current) {
                if (detectScreenGlareSpoof(vid, sampleCanvasRef.current, singleFace.detection.box)) {
                  frameHasBannedObject = true;
                }
              }

              if (frameHasBannedObject) {
                spoofHoldRef.current = SPOOF_HOLD_FRAMES;
              } else if (spoofHoldRef.current > 0) {
                spoofHoldRef.current -= 1;
              }

              const spoofNow = spoofHoldRef.current > 0;
              spoofActiveRef.current = spoofNow;
              setSpoofDetected(spoofNow);

              if (singleFace && insideNow) {
                missedFaceFramesRef.current = 0;
                insideRingRef.current = true;
                setFaceInsideRing(true);
              } else {
                missedFaceFramesRef.current += 1;
                if (missedFaceFramesRef.current > MAX_MISSED_FACE_FRAMES) {
                  insideRingRef.current = false;
                  setFaceInsideRing(false);
                }
              }

              if (spoofNow) {
                resetChallengeState('Phone/screen blocked. Remove device to restart.');
              } else if (hasMulti) {
                resetChallengeState('Multiple faces detected. Keep one face inside the circle.');
              } else if (!singleFace) {
                if (missedFaceFramesRef.current > MAX_MISSED_FACE_FRAMES) {
                  resetChallengeState('Face left view. Return inside the circle to restart.');
                }
              } else if (!insideNow) {
                if (missedFaceFramesRef.current > MAX_MISSED_FACE_FRAMES) {
                  resetChallengeState('Face outside circle. Center inside to restart.');
                }
              } else {
                centeredFramesRef.current += 1;
                if (centeredFramesRef.current < CENTER_REQUIRED_FRAMES) {
                  setStatusText('Hold steady inside the circle...');
                } else {
                  const yaw = computeMirroredYawRatio(singleFace.landmarks);

                  if (phaseRef.current === 'center') {
                    if (yaw <= -YAW_THRESHOLD) {
                      firstTurnRef.current = 'left';
                      lookedLeftRef.current = true;
                      phaseRef.current = 'second_turn';
                      setFirstTurn('left');
                      setLookedLeft(true);
                      setPhase('second_turn');
                      setStatusText('Left done inside circle. Turn RIGHT inside the circle.');
                    } else if (yaw >= YAW_THRESHOLD) {
                      firstTurnRef.current = 'right';
                      lookedRightRef.current = true;
                      phaseRef.current = 'second_turn';
                      setFirstTurn('right');
                      setLookedRight(true);
                      setPhase('second_turn');
                      setStatusText('Right done inside circle. Turn LEFT inside the circle.');
                    } else {
                      setStatusText('Face inside circle. Turn LEFT or RIGHT to start.');
                    }
                  } else if (phaseRef.current === 'second_turn') {
                    if (firstTurnRef.current === 'left' && yaw >= YAW_THRESHOLD) {
                      lookedRightRef.current = true;
                      phaseRef.current = 'complete';
                      setLookedRight(true);
                      setPhase('complete');
                      await triggerAutoCapture();
                    } else if (firstTurnRef.current === 'right' && yaw <= -YAW_THRESHOLD) {
                      lookedLeftRef.current = true;
                      phaseRef.current = 'complete';
                      setLookedLeft(true);
                      setPhase('complete');
                      await triggerAutoCapture();
                    } else {
                      const expectedNext = firstTurnRef.current === 'left' ? 'RIGHT' : 'LEFT';
                      setStatusText(
                        `Stay inside circle and turn ${expectedNext} to complete liveness.`
                      );
                    }
                  }
                }
              }
            }
          }

          if (isRunningRef.current && !autoCapturingRef.current) {
            rafRef.current = requestAnimationFrame(detectLoop);
          }
        };

        rafRef.current = requestAnimationFrame(detectLoop);
      } catch (err) {
        if (!cancelled) {
          setIsInitializing(false);
          setErrorMsg(
            err instanceof Error ? err.message : 'Failed to initialize liveness camera.'
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      cleanupCamera();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const isBlocked = spoofDetected || multipleFaces || (!faceInsideRing && !isInitializing);

  const ticks = Array.from({ length: NUM_TICKS }, (_, idx) => {
    const angleRad = (idx / NUM_TICKS) * Math.PI * 2 - Math.PI / 2;
    const isLeftHalf = Math.cos(angleRad) < 0;
    const isRightHalf = Math.cos(angleRad) > 0;

    const rInner = 29.5;
    const rOuter = 33.2;
    const cxSvg = 50;
    const cySvg = 50;

    const x1 = cxSvg + rInner * Math.cos(angleRad);
    const y1 = cySvg + rInner * Math.sin(angleRad);
    const x2 = cxSvg + rOuter * Math.cos(angleRad);
    const y2 = cySvg + rOuter * Math.sin(angleRad);

    let stroke = '#d9c98a';
    if (isBlocked) {
      stroke = '#dc2626';
    } else if (phase === 'complete') {
      stroke = '#166534';
    } else if (isLeftHalf && lookedLeft) {
      stroke = '#166534';
    } else if (isRightHalf && lookedRight) {
      stroke = '#166534';
    } else if (faceInsideRing) {
      stroke = '#d97706';
    }

    return { idx, x1, y1, x2, y2, stroke };
  });

  const sequenceLabel =
    firstTurn === 'left'
      ? 'Left → Right'
      : firstTurn === 'right'
      ? 'Right → Left'
      : 'Left ↔ Right';

  return (
    <div className="rc-human fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#1d2a1e]/80 p-4 text-[#1d2a1e] backdrop-blur-sm">
      <div className="rc-paper relative my-4 w-full max-w-xl overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-5 shadow-[8px_8px_0_#1d2a1e] sm:p-6">
        <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
          ⌜ LIVENESS_RING // STRICT_SEQUENCE_GUARD ⌝
        </span>

        <div className="mt-2 flex items-center justify-between border-b-2 border-dashed border-[#1d2a1e]/30 pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border-2 border-[#1d2a1e] bg-[#dff2d6] shadow-[2px_2px_0_#1d2a1e]">
              <Camera className="h-5 w-5 text-[#166534]" />
            </div>
            <div>
              <h3 className="text-base font-black text-[#1d2a1e] sm:text-lg">
                Face Liveness Verification
              </h3>
              <p className="font-mono text-[11px] text-[#4a5a4a]">
                Inside Circle · {sequenceLabel} · Auto-Reset on Exit
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              cleanupCamera();
              onClose();
            }}
            className="rounded-lg border-2 border-[#1d2a1e] bg-[#fffdf4] p-1.5 text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] hover:bg-[#ffe4d6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Status Badges */}
        <div className="mt-4 grid grid-cols-3 gap-2 font-mono text-xs">
          <div
            className={`flex items-center justify-center gap-1.5 rounded-xl border-2 border-[#1d2a1e] px-2.5 py-2 font-bold ${
              isBlocked ? 'bg-[#ffe4d6] text-rose-800' : 'bg-[#dff2d6] text-[#166534]'
            }`}
          >
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              {spoofDetected
                ? 'Device Blocked'
                : multipleFaces
                ? 'Multi-Face'
                : faceInsideRing
                ? 'In Circle'
                : 'Outside'}
            </span>
          </div>

          <div
            className={`flex items-center justify-center gap-1.5 rounded-xl border-2 border-[#1d2a1e] px-2.5 py-2 font-bold ${
              lookedLeft ? 'bg-[#dff2d6] text-[#166534]' : 'bg-[#fff3c4] text-[#8a5a17]'
            }`}
          >
            {lookedLeft ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <ArrowLeft className="h-4 w-4 shrink-0" />
            )}
            <span>Left</span>
          </div>

          <div
            className={`flex items-center justify-center gap-1.5 rounded-xl border-2 border-[#1d2a1e] px-2.5 py-2 font-bold ${
              lookedRight ? 'bg-[#dff2d6] text-[#166534]' : 'bg-[#fff3c4] text-[#8a5a17]'
            }`}
          >
            {lookedRight ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <ArrowRight className="h-4 w-4 shrink-0" />
            )}
            <span>Right</span>
          </div>
        </div>

        {/* Camera Display */}
        <div
          aria-hidden="true"
          className="pointer-events-none relative mt-4 aspect-[4/3] w-full select-none overflow-hidden rounded-2xl border-2 border-[#1d2a1e] bg-black shadow-[4px_4px_0_#1d2a1e]"
        >
          <video
            ref={videoRef}
            muted
            playsInline
            className="h-full w-full -scale-x-100 object-cover"
          />
          <canvas
            ref={overlayCanvasRef}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          />
          <canvas ref={sampleCanvasRef} className="hidden" />

          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="xMidYMid slice"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            <defs>
              <mask id="tick-circle-cutout">
                <rect x="0" y="0" width="100" height="100" fill="white" />
                <circle cx="50" cy="50" r="28.5" fill="black" />
              </mask>
            </defs>

            <rect
              x="0"
              y="0"
              width="100"
              height="100"
              fill="rgba(29, 42, 30, 0.34)"
              mask="url(#tick-circle-cutout)"
            />

            {ticks.map((t) => (
              <line
                key={t.idx}
                x1={t.x1}
                y1={t.y1}
                x2={t.x2}
                y2={t.y2}
                stroke={t.stroke}
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            ))}
          </svg>

          <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full border border-[#fffdf4]/30 bg-[#1d2a1e]/80 px-3 py-1 font-mono text-[10px] font-bold tracking-wider text-[#dff2d6]">
            {phase === 'complete'
              ? '✓ LIVENESS COMPLETE — CAPTURING'
              : 'STAY INSIDE CIRCLE · NO PHONES/SCREENS'}
          </div>

          {(isInitializing || isAutoCapturing) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#1d2a1e]/75 text-[#fffdf4]">
              <Loader2 className="h-7 w-7 animate-spin text-[#dff2d6]" />
              <span className="font-mono text-xs">
                {isAutoCapturing ? 'Auto-capturing face...' : 'Starting camera...'}
              </span>
            </div>
          )}
        </div>

        {/* Instruction & Status Banner */}
        <div
          className={`mt-3 rounded-xl border-2 border-[#1d2a1e] px-3.5 py-2.5 font-mono text-xs font-bold ${
            isBlocked
              ? 'bg-[#ffe4d6] text-rose-900'
              : phase === 'complete'
              ? 'bg-[#dff2d6] text-[#166534]'
              : 'bg-[#fffdf4] text-[#1d2a1e]'
          }`}
        >
          {statusText}
        </div>

        {errorMsg && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#ffe4d6] p-3 text-xs font-bold text-[#7f1d1d]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => resetChallengeState('Manual restart requested.')}
            className="rc-sans inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#fff3c4] px-4 py-2 text-xs font-black uppercase text-[#1d2a1e]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restart
          </button>

          <button
            type="button"
            onClick={() => {
              cleanupCamera();
              onClose();
            }}
            className="rc-sans rounded-full border-2 border-[#1d2a1e] bg-[#fffdf4] px-5 py-2 text-xs font-black uppercase text-[#1d2a1e]"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};