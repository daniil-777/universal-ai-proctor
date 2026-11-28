import { lazy, Suspense, useEffect } from "react";
import { IntroPage } from "@/components/IntroPage";
import { AppProvider, useApp } from "@/lib/store";

const loadWorkspace = () => import("@/components/Workspace");
const Workspace = lazy(loadWorkspace);
const DocumentWorkspace = lazy(() => import("@/components/documents/DocumentWorkspace"));

// Keep the video workbench out of the welcome page's initial download. Starting
// source setup warms the module while media and instructions are being loaded.
type HomeSection = "surgical-case" | "session-setup";

function Shell({ section }: { section?: HomeSection }) {
  const a = useApp();
  useEffect(() => {
    if (a.sourceKind && !a.introDone) void loadWorkspace().catch(() => {});
  }, [a.sourceKind, a.introDone]);
  useEffect(() => {
    if (a.introDone) return;
    // On Pages the hash is the route. On the full app it is an ordinary document fragment.
    const anchor = section ?? window.location.hash.slice(1);
    if (anchor === "surgical-case" || anchor === "session-setup") {
      document.getElementById(anchor)?.scrollIntoView?.({ block: "start" });
    }
  }, [a.introDone, section]);
  if (!a.introDone) return <IntroPage />;
  return (
    <Suspense fallback={<div className="min-h-screen bg-background grid place-items-center text-sm text-muted-foreground" role="status">Opening workspace…</div>}>
      {a.deviceGuide.open && a.deviceGuide.guide ? <DocumentWorkspace /> : <Workspace />}
    </Suspense>
  );
}

const Index = ({ section }: { section?: HomeSection }) => (
  <AppProvider>
    <Shell section={section} />
  </AppProvider>
);

export default Index;
