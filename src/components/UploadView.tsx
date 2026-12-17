import { Camera, ChevronDown, ChevronUp, Loader2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  DOCUMENT_TYPES,
  SPECIMEN_CATALOG,
  type DocumentType,
  type ScreeningRecord,
  type SpecimenDefinition,
} from '../../shared/types';
import {
  fetchSpecimenAsFile,
  formatFileSize,
  runScreeningPipeline,
} from '../lib/api';

const MAX_CLIENT_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/jpg']);

const PROGRESS_STAGES = [
  'Validating image signatures and preprocessing for OCR',
  'Running offline local Tesseract OCR and EXIF metadata check',
  'Computing Error Level Analysis heatmap and noise variance',
  'Running optional Gemini visual review and face comparison',
  'Evaluating validation rules, risk score, and saving to SQLite',
];

function validateClientFile(file: File): string | null {
  if (!ALLOWED_TYPES.has(file.type.toLowerCase()) && !/\.(jpe?g|png)$/i.test(file.name)) {
    return 'Only JPG, JPEG, and PNG images are supported.';
  }
  if (file.size > MAX_CLIENT_BYTES) {
    return 'File exceeds the 8 MB maximum upload limit.';
  }
  if (file.size === 0) {
    return 'Selected file is empty.';
  }
  return null;
}

export function UploadView({
  pendingSpecimenKey,
  onClearPendingSpecimen,
  onScreeningComplete,
}: {
  pendingSpecimenKey: SpecimenDefinition['key'] | null;
  onClearPendingSpecimen: () => void;
  onScreeningComplete: (record: ScreeningRecord) => void;
}) {
  const [documentType, setDocumentType] = useState<DocumentType>('Passport');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docPreview, setDocPreview] = useState<string | null>(null);

  const [faceFile, setFaceFile] = useState<File | null>(null);
  const [facePreview, setFacePreview] = useState<string | null>(null);

  const [showPhotoCompare, setShowPhotoCompare] = useState(false);
  const [compareFile, setCompareFile] = useState<File | null>(null);
  const [comparePreview, setComparePreview] = useState<string | null>(null);

  const [activeSpecimen, setActiveSpecimen] = useState<SpecimenDefinition['key'] | null>(null);
  const [loadingSpecimen, setLoadingSpecimen] = useState<SpecimenDefinition['key'] | null>(null);

  const [includeAi, setIncludeAi] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  // Optional live camera capture for reference face
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const docInputRef = useRef<HTMLInputElement | null>(null);
  const faceInputRef = useRef<HTMLInputElement | null>(null);
  const compareInputRef = useRef<HTMLInputElement | null>(null);

  // Object URL lifecycle cleanup
  useEffect(() => {
    if (!docFile) {
      setDocPreview(null);
      return;
    }
    const url = URL.createObjectURL(docFile);
    setDocPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [docFile]);

  useEffect(() => {
    if (!faceFile) {
      setFacePreview(null);
      return;
    }
    const url = URL.createObjectURL(faceFile);
    setFacePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [faceFile]);

  useEffect(() => {
    if (!compareFile) {
      setComparePreview(null);
      return;
    }
    const url = URL.createObjectURL(compareFile);
    setComparePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [compareFile]);

  // Progress stage ticker while live backend pipeline executes
  useEffect(() => {
    if (!submitting) {
      setStageIndex(0);
      return;
    }
    const timer = window.setInterval(() => {
      setStageIndex((prev) => (prev < PROGRESS_STAGES.length - 1 ? prev + 1 : prev));
    }, 1800);
    return () => window.clearInterval(timer);
  }, [submitting]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const handleLoadSpecimen = async (key: SpecimenDefinition['key']) => {
    const def = SPECIMEN_CATALOG.find((s) => s.key === key);
    if (!def) return;
    setErrorMsg(null);
    setLoadingSpecimen(key);
    try {
      const doc = await fetchSpecimenAsFile(`${key}_doc`, `${key}_specimen.jpg`);
      let refFace: File | null = null;
      if (def.has_reference_face) {
        refFace = await fetchSpecimenAsFile(`${key}_face`, `${key}_reference_face.jpg`);
      }
      setDocumentType(def.document_type);
      setDocFile(doc);
      setFaceFile(refFace);
      setCompareFile(null);
      setActiveSpecimen(key);
      stopCamera();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load synthetic specimen.');
    } finally {
      setLoadingSpecimen(null);
    }
  };

  useEffect(() => {
    if (pendingSpecimenKey) {
      void handleLoadSpecimen(pendingSpecimenKey);
      onClearPendingSpecimen();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSpecimenKey]);

  const handleSelectDoc = (file: File | undefined) => {
    if (!file) return;
    const err = validateClientFile(file);
    if (err) {
      setErrorMsg(err);
      return;
    }
    setErrorMsg(null);
    setActiveSpecimen(null);
    setDocFile(file);
  };

  const handleSelectFace = (file: File | undefined) => {
    if (!file) return;
    const err = validateClientFile(file);
    if (err) {
      setErrorMsg(err);
      return;
    }
    setErrorMsg(null);
    setFaceFile(file);
  };

  const handleSelectCompare = (file: File | undefined) => {
    if (!file) return;
    const err = validateClientFile(file);
    if (err) {
      setErrorMsg(err);
      return;
    }
    setErrorMsg(null);
    setCompareFile(file);
  };

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera capture is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      window.requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      });
    } catch {
      setCameraError('Camera permission was denied or no camera was detected. Upload a photo instead.');
    }
  };

  const captureCameraFrame = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const captured = new File([blob], `live-capture-${Date.now()}.jpg`, {
          type: 'image/jpeg',
        });
        setFaceFile(captured);
        stopCamera();
      },
      'image/jpeg',
      0.9
    );
  };

  const handleStartScreening = async () => {
    if (inFlightRef.current) {
      return;
    }
    if (!docFile) {
      setErrorMsg('Please upload an identity document image before starting screening.');
      return;
    }
    inFlightRef.current = true;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const result = await runScreeningPipeline({
        documentType,
        documentFile: docFile,
        referenceFaceFile: faceFile,
        photoCompareFile: compareFile,
        specimenKey: activeSpecimen,
        includeAiAnalysis: includeAi,
      });
      onScreeningComplete(result);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Screening failed. Please check your image and try again.'
      );
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
          New document screening
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Select the document category, provide the identity document image, and optionally attach a reference face photograph for biometric comparison.
        </p>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 rounded-md px-4 py-3 text-sm text-red-800 flex items-start justify-between gap-3"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss error"
            className="text-red-700 hover:text-red-900 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Upload & intake workflow */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-md divide-y divide-slate-200">
          {/* 1. Document Type */}
          <div className="p-6">
            <label className="block text-sm font-semibold text-slate-900">
              1. Document type
            </label>
            <p className="text-xs text-slate-500 mt-0.5">
              Determines required OCR fields and deterministic validation rules.
            </p>
            <div className="flex flex-wrap gap-2 mt-3" role="radiogroup" aria-label="Document type">
              {DOCUMENT_TYPES.map((dt) => {
                const selected = documentType === dt;
                return (
                  <button
                    key={dt}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={submitting}
                    onClick={() => setDocumentType(dt)}
                    className={`px-3 py-2 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                      selected
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {dt}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Identity Document Image */}
          <div className="p-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  2. Identity document image
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Required · JPG, JPEG, or PNG · Maximum 8 MB · Processed in memory only
                </p>
              </div>
              {docFile && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setDocFile(null);
                    setActiveSpecimen(null);
                    if (docInputRef.current) docInputRef.current.value = '';
                  }}
                  className="text-xs font-medium text-slate-600 hover:text-red-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Remove
                </button>
              )}
            </div>

            <input
              ref={docInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,image/jpeg,image/png"
              className="hidden"
              onChange={(e) => handleSelectDoc(e.target.files?.[0])}
            />

            {docPreview && docFile ? (
              <div className="mt-3">
                <div className="bg-slate-100 rounded overflow-hidden flex items-center justify-center max-h-72">
                  <img
                    src={docPreview}
                    alt="Uploaded identity document preview"
                    referrerPolicy="no-referrer"
                    className="max-h-72 w-auto object-contain"
                  />
                </div>
                <p className="text-xs text-slate-500 font-mono font-tabular mt-2 truncate">
                  {docFile.name} · {formatFileSize(docFile.size)}
                  {activeSpecimen ? ' · Synthetic test specimen' : ''}
                </p>
              </div>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => docInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleSelectDoc(e.dataTransfer.files?.[0]);
                }}
                className="mt-3 w-full border border-dashed border-slate-300 hover:border-[#1D4ED8] hover:bg-slate-50 rounded-md px-6 py-10 flex flex-col items-center justify-center text-center transition-colors cursor-pointer"
              >
                <Upload className="w-6 h-6 text-slate-400" aria-hidden="true" />
                <span className="text-sm font-medium text-slate-900 mt-2">
                  Choose or drop a document image
                </span>
                <span className="text-xs text-slate-500 mt-1">
                  Avoid uploading real personal identity documents during demo testing
                </span>
              </button>
            )}
          </div>

          {/* 3. Reference Face Image */}
          <div className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  3. Reference face photograph
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Optional · Used for Module 4 face verification against the document portrait
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!cameraOpen && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={startCamera}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Use camera</span>
                  </button>
                )}
                {faceFile && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setFaceFile(null);
                      if (faceInputRef.current) faceInputRef.current.value = '';
                    }}
                    className="text-xs font-medium text-slate-600 hover:text-red-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>

            {cameraError && (
              <p className="text-xs text-amber-700 mt-2">{cameraError}</p>
            )}

            {cameraOpen && (
              <div className="mt-3 space-y-2">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full max-w-xs rounded bg-slate-900 aspect-[4/3] object-cover"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={captureCameraFrame}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded cursor-pointer"
                  >
                    Capture photo
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <input
              ref={faceInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,image/jpeg,image/png"
              className="hidden"
              onChange={(e) => handleSelectFace(e.target.files?.[0])}
            />

            {!cameraOpen && facePreview && faceFile ? (
              <div className="mt-3 flex items-center gap-4">
                <img
                  src={facePreview}
                  alt="Reference face preview"
                  referrerPolicy="no-referrer"
                  className="w-20 h-24 object-cover rounded bg-slate-100 shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">{faceFile.name}</p>
                  <p className="text-xs text-slate-500 font-mono font-tabular mt-0.5">
                    {formatFileSize(faceFile.size)}
                  </p>
                </div>
              </div>
            ) : !cameraOpen ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => faceInputRef.current?.click()}
                className="mt-3 w-full border border-dashed border-slate-300 hover:border-[#1D4ED8] hover:bg-slate-50 rounded-md px-5 py-5 flex items-center justify-center gap-2 text-sm text-slate-700 transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4 text-slate-400" aria-hidden="true" />
                <span>Upload reference face image (JPG or PNG)</span>
              </button>
            ) : null}

            {/* Optional Module 3.1 secondary photo-replacement check */}
            <div className="mt-4 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowPhotoCompare((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                {showPhotoCompare ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                <span>Optional: Compare document portrait against a second archive photo</span>
              </button>
              {showPhotoCompare && (
                <div className="mt-3">
                  <input
                    ref={compareInputRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                    className="hidden"
                    onChange={(e) => handleSelectCompare(e.target.files?.[0])}
                  />
                  {comparePreview && compareFile ? (
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={comparePreview}
                          alt="Secondary archive portrait"
                          referrerPolicy="no-referrer"
                          className="w-14 h-16 object-cover rounded bg-slate-100 shrink-0"
                        />
                        <span className="text-xs text-slate-700 truncate">{compareFile.name}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCompareFile(null);
                          if (compareInputRef.current) compareInputRef.current.value = '';
                        }}
                        className="text-xs text-slate-500 hover:text-red-700 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => compareInputRef.current?.click()}
                      className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded cursor-pointer"
                    >
                      Select secondary portrait image
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Submit bar */}
          <div className="p-6 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-600 min-w-0 space-y-2">
              {submitting ? (
                <span className="inline-flex items-center gap-2 text-[#0B1F3A] font-medium">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {!includeAi && stageIndex === 3
                      ? 'Skipping Gemini AI step (local-only mode)'
                      : PROGRESS_STAGES[stageIndex]}
                  </span>
                </span>
              ) : (
                <>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeAi}
                      disabled={submitting}
                      onChange={(e) => setIncludeAi(e.target.checked)}
                      className="rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8] cursor-pointer"
                    />
                    <span>Include Gemini AI review &amp; face comparison (max 1 call)</span>
                  </label>
                  <p className="text-slate-500">
                    Runs offline OCR, validation, ELA forensics, and metadata
                    {includeAi ? ' plus 1 consolidated Gemini call (auto-fallback if unavailable).' : ' (0 Gemini API calls).'}
                  </p>
                </>
              )}
            </div>
            <button
              type="button"
              disabled={!docFile || submitting}
              onClick={handleStartScreening}
              className="px-5 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-slate-300 disabled:cursor-not-allowed rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              {submitting ? 'Screening...' : 'Start Screening'}
            </button>
          </div>
        </section>

        {/* Right: Synthetic test specimen selector */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-md">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">Synthetic test specimens</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Fictional documents generated dynamically with real pixels, EXIF headers, and ICAO MRZ digits.
            </p>
          </div>
          <div className="divide-y divide-slate-200">
            {SPECIMEN_CATALOG.map((spec) => {
              const isSelected = activeSpecimen === spec.key;
              const isLoading = loadingSpecimen === spec.key;
              return (
                <div key={spec.key} className={`p-5 ${isSelected ? 'bg-blue-50/50' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">{spec.title}</p>
                      <p className="text-xs text-slate-600 mt-1">{spec.subtitle}</p>
                      <p className="text-xs text-slate-500 mt-1">{spec.reference_face_note}</p>
                      <p className="text-xs font-medium text-[#0B1F3A] mt-2">{spec.expected_outcome}</p>
                    </div>
                    <button
                      type="button"
                      disabled={submitting || isLoading}
                      onClick={() => handleLoadSpecimen(spec.key)}
                      className={`px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isSelected
                          ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {isLoading ? 'Loading...' : isSelected ? 'Loaded' : 'Load'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 leading-relaxed">
            Privacy notice: Loaded specimens are executed through the exact same screening modules as user uploads — no verification outputs are hardcoded. Do not use real passport images for prototype testing.
          </div>
        </section>
      </div>
    </div>
  );
}
