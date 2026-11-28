import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  Aperture,
  ArrowRight,
  ArrowUpRight,
  FileChartColumn,
  Files,
  MonitorPlay,
  Pause,
  Play,
  RotateCcw,
  ScanText,
} from 'lucide-react';
import chapters from '@/assets/workflow-overview/chapters.json';
import desktopFilm from '@/assets/workflow-overview/workflow-overview.mp4?url&no-inline';
import mobileFilm from '@/assets/workflow-overview/workflow-overview-small.mp4?url&no-inline';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog';
import './workflow-hero.css';

const icons = [Files, ScanText, Aperture, MonitorPlay, FileChartColumn];
const compactLabels: Record<string, string> = {
  documents: 'Docs',
  extractor: 'Extract',
  guidance: 'Guidance',
};
const posters = import.meta.glob<string>('../assets/workflow-overview/*.webp', {
  eager: true,
  import: 'default',
  query: '?url&no-inline',
});
const poster = (id: string, small = false) =>
  posters['../assets/workflow-overview/' + id + (small ? '-small' : '') + '.webp'];
const last = chapters.length - 1;
const duration = 24;
const clock = (t: number) => '0:' + String(Math.floor(t)).padStart(2, '0');
const stillPreference = () =>
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
  !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
const filmForViewport = () =>
  window.matchMedia?.('(max-width: 640px)').matches ? mobileFilm : desktopFilm;

function ReportPreview({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <button type="button" className="workflow-report-link">
          Open report preview <ArrowUpRight aria-hidden="true" />
        </button>
      </DialogTrigger>
      <DialogContent className="workflow-report-dialog">
        <DialogHeader>
          <p className="workflow-report-type">Report preview</p>
          <DialogTitle>Session report</DialogTitle>
          <DialogDescription>
            An illustrative session showing how a stage links back to its evidence.
          </DialogDescription>
        </DialogHeader>
        <div className="workflow-report-body">
          <h3>Stage timeline</h3>
          <ol className="workflow-report-timeline">
            <li>
              <span aria-hidden="true" />
              Reference in view
            </li>
            <li>
              <span aria-hidden="true" />
              Compare with the guide
            </li>
            <li>
              <span aria-hidden="true" />
              Review the observation
            </li>
          </ol>
          <h3>Source evidence</h3>
          <dl>
            <div>
              <dt>Document</dt>
              <dd>Process brief · reference diagram</dd>
            </div>
            <div>
              <dt>Video frame</dt>
              <dd>00:02 · reference enters the guide area</dd>
            </div>
          </dl>
          <h3>Reviewer notes</h3>
          <p>Review the linked frame before confirming the stage.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The film clock drives the chapters. Selecting a chapter also works with only still images. */
export function WorkflowHero({ covered = false }: { covered?: boolean }) {
  const section = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const seekWhenReady = useRef<number | null>(null);
  const [chapter, setChapter] = useState(0);
  const [second, setSecond] = useState(0);
  const [visible, setVisible] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  const [still, setStill] = useState(stillPreference);
  const [allowMotion, setAllowMotion] = useState(false);
  const [wantsPlay, setWantsPlay] = useState(true);
  const [source, setSource] = useState('');
  const [playing, setPlaying] = useState(false);
  const [showStill, setShowStill] = useState(true);
  const [ended, setEnded] = useState(false);
  const [failure, setFailure] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const readyForMotion = !still || allowMotion;
  const run =
    visible && pageVisible && readyForMotion && wantsPlay && !covered && !reportOpen && !ended && !failure;

  useEffect(() => {
    const target = section.current;
    if (!target) return;
    const pref = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onPreference = () => {
      const preferStill = stillPreference();
      setStill(preferStill);
      setAllowMotion(false);
      if (preferStill) {
        if (video.current) seekWhenReady.current = video.current.currentTime;
        video.current?.pause();
        setPlaying(false);
        setShowStill(true);
      }
    };
    const onVisibility = () => setPageVisible(!document.hidden);
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0 });
    if (observer) observer.observe(target);
    else setVisible(true);
    pref?.addEventListener('change', onPreference);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      observer?.disconnect();
      pref?.removeEventListener('change', onPreference);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    if (run && !source) setSource(filmForViewport());
  }, [run, source]);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (!run) {
      element.pause();
      return;
    }
    let current = true;
    const start = element.play();
    start?.catch((error: DOMException) => {
      if (current && error.name !== 'AbortError') {
        setWantsPlay(false);
        setShowStill(true);
      }
    });
    return () => {
      current = false;
      element.pause();
    };
  }, [run, source, attempt]);

  function seek(t: number) {
    const element = video.current;
    seekWhenReady.current = t;
    if (element && element.readyState >= HTMLMediaElement.HAVE_METADATA) {
      element.currentTime = t;
      seekWhenReady.current = null;
    }
  }

  function choose(index: number) {
    video.current?.pause();
    setWantsPlay(false);
    setShowStill(true);
    setEnded(false);
    setChapter(index);
    setSecond(Math.floor(chapters[index].start));
    seek(chapters[index].start);
  }

  function toggle() {
    if (playing) {
      setWantsPlay(false);
      const element = video.current;
      if (element) {
        // Pin the displayed instant. WebKit can rewind its paused decoder to a
        // preceding keyframe when a muted inline video leaves the viewport.
        const frameTime = element.currentTime;
        element.pause();
        if (element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) element.currentTime = frameTime;
      }
      return;
    }
    if (failure) {
      setFailure(false);
      setAttempt((v) => v + 1);
      seekWhenReady.current = chapters[chapter].start;
    }
    if (ended) {
      choose(0);
      setEnded(false);
    }
    // Mount before leaving the click event. Mobile browsers can require a user gesture
    // on this exact media element when automatic playback was previously denied.
    flushSync(() => {
      if (!source) setSource(filmForViewport());
      setAllowMotion(true);
      setWantsPlay(true);
    });
    const element = video.current;
    element?.play()?.catch((error: DOMException) => {
      if (element === video.current && error.name !== 'AbortError') {
        setWantsPlay(false);
        setShowStill(true);
      }
    });
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const destination = {
      ArrowLeft: (index + last) % chapters.length,
      ArrowRight: (index + 1) % chapters.length,
      Home: 0,
      End: last,
    }[event.key];
    if (destination === undefined) return;
    event.preventDefault();
    choose(destination);
    buttons.current[destination]?.focus();
  }

  function updateClock() {
    const element = video.current;
    if (!element || element.paused || element.seeking) return;
    const t = element.currentTime;
    setSecond(Math.floor(t));
    const next = chapters.findIndex((item) => item.start > t);
    setChapter(next === -1 ? last : Math.max(0, next - 1));
  }

  const active = chapters[chapter];
  const stillId = showStill ? active.id : chapters[0].id;
  const action = failure ? 'Retry film' : ended ? 'Replay film' : playing ? 'Pause film' : 'Play film';
  const Control = failure || ended ? RotateCcw : playing ? Pause : Play;
  return (
    <section
      ref={section}
      className="workflow-hero"
      aria-labelledby="workflow-title"
      data-chapter={active.id}
    >
      <div className="workflow-hero-main">
        <div className="workflow-hero-copy">
          <p className="workflow-eyebrow">
            <i aria-hidden="true" />
            How Cueveris works
          </p>
          <h1 id="workflow-title">
            From documents
            <br />
            <em>to live guidance.</em>
          </h1>
          <p className="workflow-intro">
            Turn instructions, scans and diagrams into a stage guide. Follow it on video and review the
            evidence in a session report.
          </p>
          <div className="workflow-actions">
            <a className="workflow-start" href="#session-setup">
              Set up your session <ArrowRight aria-hidden="true" />
            </a>
            <a className="workflow-example" href="#surgical-case">
              Try an example <ArrowUpRight aria-hidden="true" />
            </a>
          </div>
        </div>
        <figure className="workflow-showcase">
          <div className="workflow-screen">
            <picture>
              <source media="(max-width: 640px)" srcSet={poster(stillId, true)} />
              <img src={poster(stillId)} alt="" width="960" height="568" fetchPriority="high" />
            </picture>
            {source && readyForMotion && !failure && (
              <video
                key={attempt}
                ref={video}
                src={source}
                muted
                playsInline
                preload="none"
                aria-hidden="true"
                tabIndex={-1}
                disablePictureInPicture
                className={showStill ? 'workflow-film-hidden' : undefined}
                onLoadedMetadata={() => {
                  if (seekWhenReady.current !== null) seek(seekWhenReady.current);
                }}
                onPlaying={() => {
                  setPlaying(true);
                  setShowStill(false);
                }}
                onPause={() => setPlaying(false)}
                onTimeUpdate={updateClock}
                onEnded={() => {
                  setEnded(true);
                  setWantsPlay(false);
                  setPlaying(false);
                  setShowStill(true);
                  setChapter(last);
                  setSecond(duration);
                }}
                onError={() => {
                  setFailure(true);
                  setWantsPlay(false);
                  setPlaying(false);
                  setShowStill(true);
                }}
              />
            )}
          </div>
          <figcaption className="workflow-caption">
            <div className="workflow-caption-text" id="workflow-caption">
              <p className="workflow-chapter-title">{active.title}</p>
              {chapter === last ? (
                <ReportPreview onOpenChange={setReportOpen} />
              ) : (
                <p className="workflow-chapter-description">{active.description}</p>
              )}
              {failure && (
                <p className="workflow-film-status" role="status">
                  Film unavailable. Select a chapter to view its still.
                </p>
              )}
            </div>
            <button
              className="workflow-transport"
              type="button"
              onClick={toggle}
              aria-label={action}
              title={action}
            >
              <Control aria-hidden="true" />
              <span aria-hidden="true">{failure ? 'Retry' : ended ? 'Replay' : clock(second)}</span>
            </button>
          </figcaption>
        </figure>
      </div>
      <div className="workflow-chapters" role="group" aria-label="Workflow chapters">
        {chapters.map((item, i) => {
          const Icon = icons[i];
          return (
            <button
              type="button"
              key={item.id}
              ref={(el) => {
                buttons.current[i] = el;
              }}
              className="workflow-chapter"
              aria-label={item.label}
              aria-current={i === chapter ? 'step' : undefined}
              aria-controls="workflow-caption"
              aria-describedby={i === chapter ? 'workflow-caption' : undefined}
              data-passed={i < chapter || undefined}
              tabIndex={i === chapter ? 0 : -1}
              onClick={() => choose(i)}
              onKeyDown={(ev) => navigate(ev, i)}
            >
              <span className="workflow-chapter-line" aria-hidden="true">
                <i />
              </span>
              <span className="workflow-chapter-name">
                <Icon aria-hidden="true" />
                <span className={compactLabels[item.id] ? 'workflow-label-full' : undefined}>
                  {item.label}
                </span>
                {compactLabels[item.id] && (
                  <span className="workflow-label-short">{compactLabels[item.id]}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
