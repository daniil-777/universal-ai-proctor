import { useRef, useState } from "react";
import {
  ArrowRight,
  ArrowDownRight,
  Clapperboard,
  Layers3,
  Camera,
  Check,
  FileText,
  Film,
  Loader2,
  Monitor,
  Plug,
  ShieldCheck,
  SunMoon,
} from "lucide-react";
import studioImage from "@/assets/studio/endoscopy-studio.webp";
import studioSmall from "@/assets/studio/endoscopy-studio-small.webp";
import { appAsset } from "@/lib/deployment";
import { useApp } from "@/lib/store";
import { useAppearance } from "@/lib/useAppearance";
import { GuidanceGoals } from "./GuidanceGoals";
import { IntroTour } from "./IntroTour";
import { ManufacturingReference } from "./ManufacturingReference";
import { SurgicalCase } from "./documents/SurgicalCase";
import { DocumentImport } from "./documents/DocumentImport";
import { SampleDocumentSelect } from "./SampleDocumentSelect";
import { SampleVideoSelect } from "./SampleVideoSelect";
import { VideoLibraryLink } from "./VideoLibraryLink";
import { BackendConnectionNotice } from "./BackendConnectionNotice";
import "./intro.css";
import "./studio-intro.css";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Brand } from "./Brand";
import { DeveloperCredit } from "./DeveloperCredit";
export function IntroPage() {
  const a = useApp();
  const video = useRef<HTMLInputElement>(null);
  const document = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [dark, setDark] = useAppearance();
  const selectedSource = a.deviceGuide.video ? 'video' : a.sourceKind;
  const camera = async (screen = false) => {
    setBusy(true);
    try {
      if (await a.startLiveVideo(screen ? "screen" : "camera")) {
        a.deviceGuide.setVideo(null);
        a.setVideoUrl(null);
        a.resetSource(
          screen ? "screen" : "camera",
          screen ? "Shared screen" : "Camera",
        );
      }
    } finally {
      setBusy(false);
    }
  };
  const enter = async () => {
    if (a.deviceGuide.open && a.deviceGuide.guide) { a.setIntroDone(true); return; }
    const file = a.deviceGuide.video;
    if (file) {
      if (!await a.loadVideo(file)) return;
      a.deviceGuide.setVideo(null);
    }
    a.setIntroDone(true);
    if (file || a.sourceKind) a.setRunning(true);
  };
  return (
    <div className="intro-page min-h-screen bg-background text-foreground">
      <header className="intro-header">
        <Brand />
        <nav className="studio-nav" aria-label="Main navigation">
          <a href="#surgical-case">Surgical case</a>
          <a
            href={appAsset("media/process-guide-real-scenarios/index.html")}
            target="_blank"
            rel="noopener noreferrer"
          >
            Video library<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </nav>
        <div className="intro-header-tools">
          <a className="studio-nav-action" href="#session-setup">
            Start session <ArrowRight size={15} aria-hidden="true" />
          </a>
          <Button
            variant="outline"
            size="icon"
            aria-label="Toggle dark appearance"
            aria-pressed={dark}
            onClick={() => setDark(!dark)}
          >
            <SunMoon className="h-4 w-4" />
          </Button>
        </div>
      </header>
      <main className="intro-main">
        <section className="studio-hero" aria-labelledby="studio-title">
          <picture className="studio-hero-art" aria-hidden="true">
            <source media="(max-width: 720px)" srcSet={studioSmall} />
            <img src={studioImage} alt="" fetchPriority="high" width="1680" height="840" />
          </picture>
          <div className="studio-hero-copy">
            <h1 id="studio-title">
              Video review,
              <br />
              stage by stage.
            </h1>
            <p>
              Turn recordings, scans and instructions into a process guide. Review each stage alongside its
              source evidence.
            </p>
            <div className="studio-hero-actions">
              <a className="studio-start" href="#session-setup">
                Set up your session <ArrowRight aria-hidden="true" />
              </a>
              <a className="studio-case-link" href="#surgical-case">
                Explore the surgical case <ArrowDownRight aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>
        <SurgicalCase onWatchChange={setReferenceOpen} />
        <section className="studio-studies" aria-labelledby="studio-studies-title">
          <div className="studio-studies-heading">
            <div>
              <span className="studio-section-icon">
                <Clapperboard aria-hidden="true" />
              </span>
              <h2 id="studio-studies-title">Video studies</h2>
            </div>
            <VideoLibraryLink />
          </div>
          <div className="studio-study-grid">
            <IntroTour paused={referenceOpen} />
            <ManufacturingReference onOpenChange={setReferenceOpen} />
          </div>
        </section>
        <div className="intro-setup" id="session-setup">
          <div className="intro-section-title">
            <div>
              <span className="studio-section-icon">
                <Layers3 aria-hidden="true" />
              </span>
              <h2>Set up your session</h2>
            </div>
            <p>Choose a source, instructions and guidance preferences.</p>
          </div>
          {!a.deviceGuide.open && <BackendConnectionNotice />}
          <div className="intro-step-heading">
            <span>1</span>
            <h3>Choose your view</h3>
          </div>
          <section
            className="grid md:grid-cols-3 gap-4"
            aria-label="Choose a source"
          >
            {[
              {
                id: "video",
                icon: <Film />,
                title: "Upload a video",
                body: "Play, pause and inspect any recorded process.",
                action: () => video.current?.click(),
              },
              {
                id: "camera",
                icon: <Camera />,
                title: "Use your camera",
                body: "Follow a process as it happens, with live guidance.",
                action: () => void camera(),
              },
              {
                id: "screen",
                icon: <Monitor />,
                title: "Share a screen",
                body: "Guide software workflows or a shared video feed.",
                action: () => void camera(true),
              },
            ].map((card) => (
              <button
                key={card.id}
                aria-pressed={selectedSource === card.id}
                disabled={
                  busy ||
                  (card.id === "screen" &&
                    !navigator.mediaDevices?.getDisplayMedia)
                }
                onClick={card.action}
                className={`intro-source-card text-left border p-5 transition-colors hover:border-primary/60 hover:bg-primary/5 ${selectedSource === card.id ? "border-primary bg-primary/5" : "bg-card border-border"}`}
              >
                <span className="h-10 w-10 grid place-items-center rounded-xl bg-primary/10 text-primary mb-4">
                  {card.icon}
                </span>
                <div className="font-semibold text-sm flex items-center gap-2">
                  {card.title}
                  {selectedSource === card.id && (
                    <Check className="h-4 w-4 text-primary" />
                  )}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground mt-2">
                  {card.id === "screen" &&
                  !navigator.mediaDevices?.getDisplayMedia
                    ? "Screen sharing is unavailable here. Use a video or camera."
                    : card.body}
                </p>
              </button>
            ))}
          </section>
          <input
            data-testid="intro-video-input"
            ref={video}
            type="file"
            accept="video/*,.mkv,.m4v"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) { a.stopLiveVideo(); a.deviceGuide.setVideo(f); }
              e.target.value = "";
            }}
          />
          <div className="intro-sample mt-4 max-w-xl border bg-card p-4">
            <SampleVideoSelect />
          </div>
          <input
            data-testid="intro-document-input"
            ref={document}
            type="file"
            accept=".txt,.md,.csv,.tsv"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) { a.deviceGuide.setOpen(false); void a.loadGuidance(f); }
              e.target.value = "";
            }}
          />
          {(a.deviceGuide.video || a.sourceName) && (
            <div className="mt-3 text-xs text-primary flex items-start gap-2 min-w-0">
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span className="intro-loaded-name min-w-0">
                {a.deviceGuide.video?.name || a.sourceName}
                {a.uploading && (
                  <span className="text-muted-foreground">
                    {" "}· preparing server copy for clips
                  </span>
                )}
              </span>
            </div>
          )}
          <div className="intro-step-heading mt-7">
            <span>2</span>
            <h3>
              Add your instructions <small>Optional</small>
            </h3>
          </div>
          <DocumentImport />
          <details className="doc-server-options"><summary>Use a sample or a text guide with server analysis</summary>
          <section className="intro-document border bg-card p-5 flex flex-col md:flex-row gap-5 items-start md:items-center">
            <div className="flex gap-3 flex-1 min-w-0 w-full">
              <div className="h-10 w-10 shrink-0 grid place-items-center bg-muted rounded-xl text-primary">
                <FileText className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold text-sm">
                  Server guidance document{" "}
                  <span className="font-normal text-muted-foreground">
                    · optional
                  </span>
                </h2>
                <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
                  This option sends a text guide to the configured Cueveris server for provider-based video analysis.
                </p>

              </div>
            </div>
            <div className="flex flex-col gap-2 w-full md:w-56">
              <Button
                variant="outline"
                disabled={a.referenceLoading}
                onClick={() => document.current?.click()}
                className="gap-2"
              >
                {a.referenceLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                Upload guidance
              </Button>
              {a.referenceName && (
                <button
                  className="text-xs text-muted-foreground hover:text-primary"
                  onClick={() => void a.clearGuidance()}
                >
                  Continue without a document
                </button>
              )}
            </div>
          </section>
          </details>
          {!(a.deviceGuide.open && a.deviceGuide.guide) && <div className="mt-2 max-w-sm">
            <SampleDocumentSelect label="Choose a sample guidance document" placeholder="Choose a sample document" />
          </div>}
                {a.referenceName && (
                  <p className="intro-loaded-name mt-2 text-xs font-medium text-primary">
                    {a.referenceName} · {a.stages.length} steps extracted
                  </p>
                )}
          {!(a.deviceGuide.guide && a.deviceGuide.open) && <>
          <div className="intro-step-heading mt-7">
            <span>3</span>
            <h3>Set your guidance</h3>
          </div>
          <div className="intro-preferences flex flex-col md:flex-row md:items-center gap-4 justify-between">
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-5 w-5 text-primary" />
              <div className="text-xs">
                <b>Guardian observation</b>
                <p className="text-muted-foreground mt-1">
                  Scene notes and evidence-based concerns.
                </p>
              </div>
              <Switch
                aria-label="Enable Guardian"
                checked={a.monitor.active}
                onCheckedChange={(active) => a.setMonitor({ active })}
              />
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">Guidance level</span>
              <Select
                value={a.experience}
                onValueChange={(level) =>
                  a.setExperience(level as typeof a.experience)
                }
              >
                <SelectTrigger className="w-36" aria-label="Guidance level">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["Beginner", "Intermediate", "Expert"].map((level) => (
                    <SelectItem key={level} value={level}>
                      {level}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="intro-goals mt-4 border bg-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                What do you want from your guide?
              </p>
              <p className="mt-1 text-xs text-muted-foreground break-words line-clamp-2">
                {a.operatorGoals ||
                  "Add your wishes for focus, explanations, or language."}
              </p>
            </div>
            <GuidanceGoals />
          </div>
          </>}
          <div className="intro-launch mt-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Plug className="h-3.5 w-3.5" />
              <span>Simulator connection reserved for a future release.</span>
            </div>
            <Button
              className="h-11 px-6 gap-2 rounded-xl shrink-0 w-full sm:w-auto"
              onClick={enter}
              disabled={busy || a.referenceLoading || !!a.deviceGuide.progress}
            >
              Open workspace
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
          {!a.sourceKind && (
            <p className="text-right mt-2 text-xs text-muted-foreground">
              You can add a source inside the workspace.
            </p>
          )}
        </div>
        <footer className="intro-footer">
          <Brand compact />
          <DeveloperCredit />
        </footer>
      </main>
    </div>
  );
}
