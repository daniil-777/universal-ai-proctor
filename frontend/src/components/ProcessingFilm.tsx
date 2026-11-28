import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Pause, Play } from 'lucide-react';
import scanFilm from '@/assets/processing/document-scan.mp4?url&no-inline';
import scanPoster from '@/assets/processing/document-scan.webp?url&no-inline';
import stageFilm from '@/assets/processing/stage-analysis.mp4?url&no-inline';
import stagePoster from '@/assets/processing/stage-analysis.webp?url&no-inline';
import './processing-film.css';

const films = {
  document: { src: scanFilm, poster: scanPoster },
  stages: { src: stageFilm, poster: stagePoster },
};

// An explicit pause applies to later jobs and to other progress panels in this tab.
let pausedInTab = false;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function setPaused(value: boolean) {
  pausedInTab = value;
  listeners.forEach((listener) => listener());
}

interface Props {
  kind: keyof typeof films;
  title: string;
  detail: string;
  action?: ReactNode;
}

/** A decorative, silent film beside actual job telemetry. Jobs never wait for playback. */
export function ProcessingFilm({ kind, title, detail, action }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [canPlay, setCanPlay] = useState(false);
  const [failedSrc, setFailedSrc] = useState('');
  const [needsGesture, setNeedsGesture] = useState(false);
  const paused = useSyncExternalStore(
    subscribe,
    () => pausedInTab,
    () => false,
  );
  const { src, poster } = films[kind];
  const showVideo = canPlay && failedSrc !== src;

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let visible = typeof IntersectionObserver === 'undefined';
    const update = () => setCanPlay(visible && !document.hidden && !preference?.matches);
    const observer = visible
      ? null
      : new IntersectionObserver(([entry]) => {
          visible = entry.isIntersecting;
          update();
        });
    observer?.observe(element);
    preference?.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    update();
    return () => {
      observer?.disconnect();
      preference?.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let active = true;
    setNeedsGesture(false);
    if (paused) element.pause();
    else
      element.play()?.catch(() => {
        if (active) setNeedsGesture(true);
      });
    return () => {
      active = false;
      element.pause();
    };
  }, [showVideo, src, paused]);

  function togglePlayback() {
    if (!paused && !needsGesture) {
      setPaused(true);
      return;
    }
    setPaused(false);
    // Mobile playback policies can require a direct gesture even for muted media.
    video.current?.play()?.then(
      () => setNeedsGesture(false),
      () => setNeedsGesture(true),
    );
  }
  const stopped = paused || needsGesture;
  return (
    <div className="processing-film" data-film={kind} ref={root}>
      <div className="processing-film-panel">
        <div className="processing-film-media">
          <img src={poster} width="512" height="208" alt="" loading="lazy" />
          {showVideo && (
            <video
              key={src}
              ref={video}
              src={src}
              poster={poster}
              width="512"
              height="208"
              preload="none"
              loop
              muted
              playsInline
              disablePictureInPicture
              aria-hidden="true"
              tabIndex={-1}
              onError={() => setFailedSrc(src)}
            />
          )}
          {showVideo && (
            <button
              type="button"
              className="processing-film-toggle"
              aria-label={stopped ? 'Play processing animation' : 'Pause processing animation'}
              onClick={togglePlayback}
            >
              {stopped ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            </button>
          )}
        </div>
        <div className="processing-film-copy">
          <strong>{title}</strong>
          <span>{detail}</span>
          {action}
        </div>
      </div>
    </div>
  );
}
