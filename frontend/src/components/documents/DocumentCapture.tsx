import { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Check, FileImage, ImagePlus, Plus, RotateCcw, ScanLine, X } from 'lucide-react';
import { READER_LIMITS } from '@cueveris/document-intelligence/formats';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

interface CaptureProps {
  disabled: boolean;
  available: number;
  liveStream: MediaStream | null;
  onRead: (files: File[]) => void;
}
interface Shot {
  file: File;
  url: string;
}

function cameraMessage(error: unknown) {
  switch ((error as DOMException)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was denied. Allow access in your browser settings or choose a photo.';
    case 'NotFoundError':
      return 'No camera was found. Connect a camera or choose a photo.';
    case 'NotReadableError':
      return 'The camera is busy. Close other camera apps and try again, or choose a photo.';
    case 'OverconstrainedError':
      return 'This camera could not provide a picture. Try another camera or choose a photo.';
    default:
      return 'The camera could not start. Try again or choose a photo.';
  }
}

const stopTracks = (stream?: MediaStream | null) => stream?.getTracks().forEach((track) => track.stop());

export function DocumentCapture({ disabled, available, liveStream, onRead }: CaptureProps) {
  const [open, setOpen] = useState(false);
  // A live display share can coexist with the document camera. An existing camera belongs to guidance.
  const occupied = !!liveStream
    ?.getVideoTracks()
    .some((track) => track.readyState === 'live' && !track.getSettings().displaySurface);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          disabled={disabled || available <= 0}
          title={available <= 0 ? 'Remove a source to make room for a new page.' : undefined}
        >
          <ScanLine aria-hidden="true" />
          Scan pages
        </Button>
      </DialogTrigger>
      {open && (
        <CaptureSession
          available={available}
          occupied={occupied}
          finish={(files) => {
            setOpen(false);
            onRead(files);
          }}
        />
      )}
    </Dialog>
  );
}

function CaptureSession({
  available,
  occupied,
  finish,
}: {
  available: number;
  occupied: boolean;
  finish: (files: File[]) => void;
}) {
  // The Radix portal may attach its video after the dialog component has mounted.
  const [player, setPlayer] = useState<HTMLVideoElement | null>(null);
  const ownStream = useRef<MediaStream | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const imageUrls = useRef(new Set<string>());
  const mounted = useRef(false);
  const taking = useRef(false);
  const [encoding, setEncoding] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [pending, setPending] = useState<Shot | null>(null);
  const [kept, setKept] = useState<Shot[]>([]);
  const [stamp] = useState(() => new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-'));
  const nextNumber = useRef(1);
  const previewTitle = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const total = kept.length + Number(!!pending);
  const browserCamera = window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;

  useEffect(() => {
    mounted.current = true;
    const urls = imageUrls.current;
    return () => {
      mounted.current = false;
      stopTracks(ownStream.current);
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  useEffect(() => {
    setReady(false);
    if (pending || occupied || !browserCamera || !player) return;
    setCameraError('');
    let live = true;
    function release() {
      live = false;
      stopTracks(ownStream.current);
      ownStream.current = null;
      if (player) player.srcObject = null;
    }
    function suspend() {
      release();
      setReady(false);
      setCameraError('Camera paused while this tab was hidden. Resume when you are ready.');
    }
    function pauseIfHidden() {
      if (document.hidden) suspend();
    }
    async function connect() {
      if (!live || document.hidden) {
        if (live) pauseIfHidden();
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } },
        });
        // A permission dialog may resolve after Escape, after choosing a photo or after a tab change.
        if (!live) {
          stopTracks(stream);
          return;
        }
        ownStream.current = stream;
        const track = stream.getVideoTracks()[0];
        if (!track) throw new Error('No video track');
        track.addEventListener(
          'ended',
          () => {
            if (!live) return;
            release();
            setReady(false);
            setCameraError('The camera disconnected. Reconnect it and try again, or choose a photo.');
          },
          { once: true },
        );
        player.srcObject = stream;
        await player.play();
      } catch (error) {
        if (!live) return;
        release();
        setReady(false);
        setCameraError(cameraMessage(error));
      }
    }
    document.addEventListener('visibilitychange', pauseIfHidden);
    window.addEventListener('pagehide', suspend);
    void Promise.resolve().then(connect);
    return () => {
      document.removeEventListener('visibilitychange', pauseIfHidden);
      window.removeEventListener('pagehide', suspend);
      release();
    };
  }, [attempt, occupied, pending, browserCamera, player]);

  useEffect(() => {
    if (pending) previewTitle.current?.focus({ preventScroll: true });
  }, [pending]);
  function discard(shot: Shot) {
    URL.revokeObjectURL(shot.url);
    imageUrls.current.delete(shot.url);
  }
  function preview(file: File) {
    if (file.size > READER_LIMITS.bytes || !file.size) {
      setPhotoError(
        file.size
          ? 'This photo exceeds the document size limit. Choose a smaller copy.'
          : 'This photo is empty. Choose another file.',
      );
      return;
    }
    const url = URL.createObjectURL(file);
    imageUrls.current.add(url);
    setPhotoError('');
    setPending({ file, url });
  }
  async function takePhoto() {
    if (!ready || !player?.videoWidth || taking.current) return;
    setPhotoError('');
    taking.current = true;
    setEncoding(true);
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 2560 / Math.max(player.videoWidth, player.videoHeight));
      canvas.width = Math.max(1, Math.round(player.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(player.videoHeight * scale));
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('The device could not capture this frame.');
      context.drawImage(player, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.94));
      if (!mounted.current) return;
      if (!blob) throw new Error('The camera returned an empty frame. Try again.');
      preview(
        new File([blob], 'Scan ' + stamp + ' UTC page ' + nextNumber.current + '.jpg', { type: blob.type }),
      );
    } catch (error) {
      if (mounted.current)
        setPhotoError(error instanceof Error ? error.message : 'The photo could not be captured.');
    } finally {
      taking.current = false;
      if (mounted.current) setEncoding(false);
    }
  }
  const closeReading = () => finish([...kept, ...(pending ? [pending] : [])].map((shot) => shot.file));
  const error = occupied
    ? 'The guidance camera is in use. Choose an existing photo, or stop the guidance camera before scanning.'
    : !browserCamera
      ? 'Live capture needs a secure, camera-capable browser. Use the device photo picker here.'
      : cameraError;
  const pickerLabel = occupied
    ? 'Choose existing photo'
    : error
      ? 'Use device photo picker'
      : 'Choose a photo';
  const retryAvailable = !!cameraError && !occupied && browserCamera;
  return (
    <DialogContent
      className="doc-capture"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        heading.current?.focus();
      }}
    >
      <div>
        <span className="doc-capture-icon" aria-hidden="true">
          <ScanLine />
        </span>
        <DialogTitle tabIndex={-1} ref={heading}>
          Scan document pages
        </DialogTitle>
        <DialogDescription>
          Fit the whole page in view. Review each photo before adding it to the guide.
        </DialogDescription>
      </div>
      <div className="doc-viewfinder" data-view={pending ? 'preview' : error ? 'unavailable' : 'live'}>
        {!pending && browserCamera && !occupied && (
          <video
            ref={setPlayer}
            hidden={!!error}
            muted
            playsInline
            autoPlay
            aria-label="Document camera view"
            onCanPlay={(event) => setReady(!!event.currentTarget.videoWidth)}
            onPlaying={(event) => setReady(!!event.currentTarget.videoWidth)}
          />
        )}
        {pending ? (
          <img
            src={pending.url}
            alt={'Preview of ' + pending.file.name}
            onError={() =>
              setPhotoError(
                'This browser cannot preview this image format. You can replace it or send it to the document reader.',
              )
            }
          />
        ) : error ? (
          <div className="doc-camera-unavailable">
            <CameraOff aria-hidden="true" />
            <p>{error}</p>
          </div>
        ) : (
          <>
            <div className="doc-camera-frame" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </div>
            <span className="doc-camera-state">
              <i />
              {ready ? 'Camera live' : 'Opening camera…'}
            </span>
          </>
        )}
      </div>
      <div className="doc-capture-caption">
        <p ref={previewTitle} tabIndex={-1}>
          {pending ? 'Review page ' + (kept.length + 1) : 'Page ' + (kept.length + 1)}
        </p>
        {pending && (
          <span>
            <Check aria-hidden="true" />
            Photo captured
          </span>
        )}
      </div>
      <p className="sr-only" role="status">
        {pending
          ? 'Photo ready for review.'
          : error || (ready ? 'Document camera ready.' : 'Opening document camera.')}
      </p>
      {photoError && (
        <p className="doc-camera-error" role="alert">
          {photoError}
        </p>
      )}
      <div className="doc-capture-actions">
        {pending ? (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                discard(pending);
                setPhotoError('');
                setPending(null);
              }}
            >
              <RotateCcw />
              Retake
            </Button>
            {total < available && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setKept((prior) => [...prior, pending]);
                  nextNumber.current++;
                  setPhotoError('');
                  setPending(null);
                }}
              >
                <Plus />
                Keep and scan next
              </Button>
            )}
          </>
        ) : (
          <>
            {!error && (
              <Button type="button" disabled={!ready || encoding} onClick={() => void takePhoto()}>
                <Camera />
                {encoding ? 'Taking photo…' : 'Take photo'}
              </Button>
            )}
            {retryAvailable && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setCameraError('');
                  setAttempt((value) => value + 1);
                }}
              >
                <RotateCcw />
                Retry camera
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={encoding}
              onClick={() => picker.current?.click()}
            >
              <ImagePlus />
              {pickerLabel}
            </Button>
          </>
        )}
        <input
          ref={picker}
          type="file"
          hidden
          accept="image/*"
          capture={!occupied && !!error ? 'environment' : undefined}
          aria-label="Choose a document photo"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) preview(file);
          }}
        />
        {total > 0 && (
          <Button type="button" className="doc-capture-submit" onClick={closeReading}>
            Read {total} {total === 1 ? 'page' : 'pages'}
          </Button>
        )}
      </div>
      {!!kept.length && (
        <ol className="doc-photo-queue" aria-label="Kept pages">
          {kept.map((shot, index) => (
            <li key={shot.url}>
              <FileImage aria-hidden="true" />
              <span>Page {index + 1}</span>
              <button
                type="button"
                aria-label={'Remove kept page ' + (index + 1)}
                onClick={() => {
                  discard(shot);
                  setKept((prior) => prior.filter((item) => item !== shot));
                }}
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ol>
      )}
    </DialogContent>
  );
}
