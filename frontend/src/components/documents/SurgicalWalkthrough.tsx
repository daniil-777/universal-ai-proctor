import { useEffect, useRef, useState } from 'react';
import { Captions, Clapperboard, FileText } from 'lucide-react';
import chapters from '@/assets/surgical-case/case-chapters.json';
import poster from '@/assets/surgical-case/case-poster.jpg?url&no-inline';
import film from '@/assets/surgical-case/case-walkthrough.mp4?url&no-inline';
import captions from '@/assets/surgical-case/case-walkthrough.vtt?url&no-inline';
import transcript from '@/assets/surgical-case/case-transcript.txt?url&no-inline';

const timestamp = (seconds: number) =>
  Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');

/** Native playback keeps system preferences. The accompanying controls also work outside full screen. */
export function SurgicalWalkthrough() {
  const video = useRef<HTMLVideoElement>(null);
  const english = useRef<HTMLTrackElement>(null);
  const beforeFirstPlay = useRef<boolean | null>(null);
  const [ready, setReady] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [chapter, setChapter] = useState(0);
  useEffect(() => {
    const tracks = video.current?.textTracks;
    if (!tracks) return;
    const reflect = () =>
      setEnabled(
        Array.from(tracks).some(
          (t) => (t.kind === 'subtitles' || t.kind === 'captions') && t.mode === 'showing',
        ),
      );
    tracks.addEventListener('change', reflect);
    reflect();
    return () => tracks.removeEventListener('change', reflect);
  }, []);
  function showEnglish(on: boolean) {
    if (!video.current || !english.current) return;
    for (const t of Array.from(video.current.textTracks)) {
      if (t.kind === 'subtitles' || t.kind === 'captions')
        t.mode = t === english.current.track && on ? 'showing' : 'disabled';
    }
    setEnabled(on);
  }
  function seek(index: number) {
    if (!video.current || !ready || !chapters[index]) return;
    video.current.currentTime = chapters[index].start;
    setChapter(index);
  }
  return (
    <>
      <video
        ref={video}
        controls
        playsInline
        preload="metadata"
        poster={poster}
        aria-label="Narrated surgical case walkthrough"
        onLoadedMetadata={() => setReady(true)}
        onPlaying={() => {
          // WebKit applies system caption settings at first play. Preserve an explicit pre-play choice.
          if (beforeFirstPlay.current !== null) {
            showEnglish(beforeFirstPlay.current);
            beforeFirstPlay.current = null;
          }
        }}
        onTimeUpdate={(e) => {
          const time = e.currentTarget.currentTime;
          const next = chapters.findIndex((c) => c.start > time + 0.01);
          setChapter(next < 0 ? chapters.length - 1 : Math.max(0, next - 1));
        }}
      >
        <source src={film} type="video/mp4" />
        <track ref={english} default kind="captions" srcLang="en" label="English" src={captions} />
      </video>
      <div className="surgical-playback-tools">
        <label>
          Chapter{' '}
          <select disabled={!ready} value={chapter} onChange={(e) => seek(Number(e.target.value))}>
            {chapters.map((c, i) => (
              <option key={c.title} value={i}>
                {timestamp(c.start)} · {c.title}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          aria-pressed={enabled}
          disabled={!ready}
          onClick={() => {
            if (video.current && video.current.played.length === 0) beforeFirstPlay.current = !enabled;
            showEnglish(!enabled);
          }}
        >
          <Captions aria-hidden="true" size={17} />
          English captions
        </button>
      </div>
      <div className="surgical-player-links">
        <a href={film} download="cueveris-surgical-walkthrough.mp4">
          <Clapperboard aria-hidden="true" size={16} /> Download video
        </a>
        <a href={transcript} download="cueveris-surgical-transcript.txt">
          <FileText aria-hidden="true" size={16} /> Download transcript
        </a>
      </div>
    </>
  );
}
