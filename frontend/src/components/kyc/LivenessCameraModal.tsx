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

const MODELS_URL = '/models';
const SPOOF_OBJECT_CLASSES = new Set(['cell phone', 'laptop', 'tv', 'remote', 'book']);
const FACE_DETECTOR_OPTS = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.15 });
const YAW_THRESHOLD = 0.16;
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
 * Estimates horizontal head yaw using eye centers (pts 36..41 and 42..47) and nose tip (pt 30).
 * Negative => turned toward viewer's left, Positive => turned toward viewer's right.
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

  const rawOffset = (noseTip.x - eyeMidX) / (eyeSpan * 0.5);
  return -rawOffset;
}

/**
 * Checks whether the detected face box sits inside the circular guide in mirrored [0..1] coordinates.
 */
function isFaceInsideCircle(
  box: faceapi.Box,
  videoWidth: number,
  videoHeight: number
): boolean {
  if (videoWidth <= 0 || videoHeight <= 0) return false;

  // Mirror X because video preview is horizontally flipped (-scale-x-100)
  const mirroredLeft = 1 - (box.x + box.width) / videoWidth;
  const mirroredRight = 1 - box.x / videoWidth;
  const top = box.y / videoHeight;
  const bottom = (box.y + box.height) / videoHeight;

  const centerX = (mirroredLeft + mirroredRight) / 2;
  const centerY = (top + bottom) / 2;

  const distFromCenter = Math.hypot(centerX - CIRCLE_CX, centerY - CIRCLE_CY);
  const maxAllowedCenterOffset = CIRCLE_R * 0.55;

  const widthRatio = mirroredRight - mirroredLeft;
  const heightRatio = bottom - top;

  return (
    distFromCenter <= maxAllowedCenterOffset &&
    widthRatio >= 0.16 &&
    widthRatio <= CIRCLE_R * 2.15 &&
    heightRatio >= 0.18 &&
    heightRatio <= CIRCLE_R * 2.25
  );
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
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const isRunningRef = useRef(false);
  const autoCapturingRef = useRef(false);

  const [isInitializing, setIsInitializing] = useState(true);
  const [lookedLeft, setLookedLeft] = useState(false);
  const [lookedRight, setLookedRight] = useState(false);
  const [spoofDetected, setSpoofDetected] = useState(false);
  const [multipleFaces, setMultipleFaces] = useState(false);
  const [faceInsideRing, setFaceInsideRing] = useState(false);
  const [statusText, setStatusText] = useState('Loading liveness models...');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isAutoCapturing, setIsAutoCapturing] = useState(false);

  const lookedLeftRef = useRef(false);
  const lookedRightRef = useRef(false);
  const spoofRef = useRef(false);
  const multiFaceRef = useRef(false);
  const insideRingRef = useRef(false);
  const missedFaceFramesRef = useRef(0);
  const lastDetectionRef = useRef<faceapi.FaceLandmarks68 | null>(null);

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

  const triggerAutoCapture = async () => {
    if (autoCapturingRef.current) return;
    if (!idDescriptor || idDescriptor.length !== 128) {
      setErrorMsg('ID card 128-D face descriptor is missing.');
      return;
    }
    if (spoofRef.current || multiFaceRef.current || !insideRingRef.current || !videoRef.current) {
      return;
    }

    autoCapturingRef.current = true;
    setIsAutoCapturing(true);
    setErrorMsg(null);
    setStatusText('Left & Right turns verified inside circle — auto-capturing 128-D face...');

    try {
      const vid = videoRef.current;
      const detection = await faceapi
        .detectSingleFace(vid, FACE_DETECTOR_OPTS)
        .withFaceLandmarks()
        .withFaceDescriptor();

      if (!detection) {
        autoCapturingRef.current = false;
        setIsAutoCapturing(false);
        setStatusText('Keep your face inside the circle to auto-capture.');
        return;
      }

      if (!isFaceInsideCircle(detection.detection.box, vid.videoWidth, vid.videoHeight)) {
        autoCapturingRef.current = false;
        setIsAutoCapturing(false);
        setStatusText('Face moved outside the circle. Center your face inside the ring.');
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
      setErrorMsg(err instanceof Error ? err.message : 'Auto-capture failed.');
    }
  };

  useEffect(() => {
    if (!isOpen) {
      cleanupCamera();
      return;
    }

    let cancelled = false;
    autoCapturingRef.current = false;
    lookedLeftRef.current = false;
    lookedRightRef.current = false;
    spoofRef.current = false;
    multiFaceRef.current = false;
    insideRingRef.current = false;
    missedFaceFramesRef.current = 0;
    lastDetectionRef.current = null;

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
          'Keep your face inside the circle and no phones/screens in view. Turn LEFT first.'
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
              if (frameCount % 3 === 0) {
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

              let hasSpoof = false;
              ctx.save();
              ctx.translate(canvas.width, 0);
              ctx.scale(-1, 1);

              for (const obj of lastObjects) {
                if (obj.score < 0.45 || !SPOOF_OBJECT_CLASSES.has(obj.class)) continue;
                hasSpoof = true;
                const [x, y, w, h] = obj.bbox;
                ctx.strokeStyle = '#dc2626';
                ctx.lineWidth = 3;
                ctx.strokeRect(x, y, w, h);

                ctx.save();
                ctx.translate(x + w, y);
                ctx.scale(-1, 1);
                const label = 'DEVICE BLOCKED';
                ctx.font = 'bold 12px monospace';
                const textW = ctx.measureText(label).width + 10;
                ctx.fillStyle = '#dc2626';
                ctx.fillRect(0, Math.max(0, -20), textW, 20);
                ctx.fillStyle = '#ffffff';
                ctx.fillText(label, 5, Math.max(14, -5));
                ctx.restore();
              }

              ctx.restore();

              spoofRef.current = hasSpoof;
              setSpoofDetected(hasSpoof);

              const hasMulti = faceDetections.length > 1;
              multiFaceRef.current = hasMulti;
              setMultipleFaces(hasMulti);

              let activeLandmarks: faceapi.FaceLandmarks68 | null = null;
              let insideCircleNow = false;

              if (faceDetections.length === 1) {
                const single = faceDetections[0];
                insideCircleNow = isFaceInsideCircle(
                  single.detection.box,
                  vid.videoWidth,
                  vid.videoHeight
                );
                if (insideCircleNow) {
                  activeLandmarks = single.landmarks;
                  lastDetectionRef.current = single.landmarks;
                  missedFaceFramesRef.current = 0;
                } else {
                  lastDetectionRef.current = null;
                }
              } else if (
                faceDetections.length === 0 &&
                lastDetectionRef.current &&
                missedFaceFramesRef.current < 6
              ) {
                missedFaceFramesRef.current += 1;
                activeLandmarks = lastDetectionRef.current;
                insideCircleNow = true;
              } else {
                lastDetectionRef.current = null;
              }

              insideRingRef.current = insideCircleNow;
              setFaceInsideRing(insideCircleNow);

              if (hasSpoof) {
                setStatusText('Phone or screen detected. Remove it from camera view.');
              } else if (hasMulti) {
                setStatusText('Only one face is permitted in frame.');
              } else if (faceDetections.length === 1 && !insideCircleNow) {
                setStatusText(
                  'Face outside circle — move your face inside the circle (outside not accepted).'
                );
              } else if (!activeLandmarks) {
                setStatusText('Place your face inside the circle to begin liveness checks.');
              } else {
                const yaw = computeMirroredYawRatio(activeLandmarks);

                if (yaw <= -YAW_THRESHOLD && !lookedLeftRef.current) {
                  lookedLeftRef.current = true;
                  setLookedLeft(true);
                }
                if (yaw >= YAW_THRESHOLD && !lookedRightRef.current) {
                  lookedRightRef.current = true;
                  setLookedRight(true);
                }

                if (lookedLeftRef.current && lookedRightRef.current) {
                  setStatusText('Left & Right complete inside circle. Auto-capturing...');
                  await triggerAutoCapture();
                } else if (!lookedLeftRef.current) {
                  setStatusText(
                    lookedRightRef.current
                      ? 'Right side filled. Keep face in circle and turn LEFT.'
                      : 'Keep face in circle and turn your head LEFT.'
                  );
                } else {
                  setStatusText('Left side filled. Keep face in circle and turn your head RIGHT.');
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

  // Build radial tick-line segments around the non-interactive circle
  // In mirrored view: viewer's left corresponds to x < 50 (sin(theta) < 0), viewer's right to x > 50 (sin(theta) > 0)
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

    let stroke = '#d9c98a'; // Unfilled warm parchment-gold tick
    if (spoofDetected || multipleFaces || (!faceInsideRing && !isInitializing)) {
      stroke = '#dc2626';
    } else if (lookedLeft && lookedRight) {
      stroke = '#166534'; // Forest green completed ring
    } else if (isLeftHalf && lookedLeft) {
      stroke = '#166534'; // Filled left turn ticks
    } else if (isRightHalf && lookedRight) {
      stroke = '#166534'; // Filled right turn ticks
    } else if (faceInsideRing) {
      stroke = '#d97706'; // Active amber alignment ticks
    }

    return { idx, x1, y1, x2, y2, stroke };
  });

  return (
    <div className="rc-human fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#1d2a1e]/80 p-4 text-[#1d2a1e] backdrop-blur-sm">
      <div className="rc-paper relative my-4 w-full max-w-xl overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-5 shadow-[8px_8px_0_#1d2a1e] sm:p-6">
        <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
          ⌜ LIVENESS_RING // INSIDE_CIRCLE_ONLY ⌝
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
                Stay Inside Circle · Turn Left &amp; Right · Auto-Capture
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

        {/* Turn & Circle Status Badges */}
        <div className="mt-4 grid grid-cols-3 gap-2 font-mono text-xs">
          <div
            className={`flex items-center justify-center gap-1.5 rounded-xl border-2 border-[#1d2a1e] px-2.5 py-2 font-bold ${
              spoofDetected || multipleFaces || (!faceInsideRing && !isInitializing)
                ? 'bg-[#ffe4d6] text-rose-800'
                : 'bg-[#dff2d6] text-[#166534]'
            }`}
          >
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              {spoofDetected || multipleFaces
                ? 'Blocked'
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

        {/* Non-Interactive Camera Display with Radial Tick-Line Circle */}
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

            {/* Horizontal alignment reference line */}
            <line
              x1="0"
              y1="50"
              x2="100"
              y2="50"
              stroke="rgba(255, 243, 196, 0.45)"
              strokeWidth="0.4"
            />

            {/* Segmented radial tick lines filling Left and Right */}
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
            {lookedLeft && lookedRight
              ? '✓ LIVENESS COMPLETE — CAPTURING'
              : 'FACE MUST REMAIN INSIDE CIRCLE'}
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
            spoofDetected || multipleFaces || (!faceInsideRing && !isInitializing)
              ? 'bg-[#ffe4d6] text-rose-900'
              : lookedLeft && lookedRight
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

        <div className="mt-4 flex justify-end">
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