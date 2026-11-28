import { useId, useRef, type KeyboardEvent } from "react";
import { Cloud, Laptop, Lock, RefreshCw } from "lucide-react";
import { CLOUD_UNAVAILABLE, PRIVACY_NOTE, type EngineState, type ReportEngine } from "@/lib/reportEngine";
import "./engine-toggle.css";

const OPTIONS: { value: ReportEngine; label: string; sub: string; Icon: typeof Laptop }[] = [
  { value: "device", label: "Cueveris on-device", sub: "private · runs in your browser", Icon: Laptop },
  { value: "openai", label: "OpenAI", sub: "cloud · deeper reasoning", Icon: Cloud },
];
const STATE_TEXT: Record<EngineState, string> = { ready: "Ready", loading: "Loading", unavailable: "Unavailable" };

/**
 * Segmented engine control: a radiogroup with roving focus (arrow keys, Home/End), selection follows focus,
 * per-engine state, a privacy note for the cloud engine and a token-free retry when OpenAI is unavailable.
 */
export function EngineToggle({ value, onChange, states, onRetry, disabled = false, compact = false, label = "Analysis engine" }: {
  value: ReportEngine; onChange: (engine: ReportEngine) => void; states: Record<ReportEngine, EngineState>;
  onRetry?: () => void; disabled?: boolean; compact?: boolean; label?: string;
}) {
  const id = useId();
  const refs = useRef<Record<ReportEngine, HTMLButtonElement | null>>({ device: null, openai: null });
  const select = (engine: ReportEngine, focus = false) => {
    if (disabled) return;
    if (engine !== value) onChange(engine);
    if (focus) refs.current[engine]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = OPTIONS.findIndex(option => option.value === value);
    const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (move !== undefined) { event.preventDefault(); select(OPTIONS[(index + move + OPTIONS.length) % OPTIONS.length].value, true); }
    else if (event.key === "Home") { event.preventDefault(); select(OPTIONS[0].value, true); }
    else if (event.key === "End") { event.preventDefault(); select(OPTIONS[OPTIONS.length - 1].value, true); }
  };
  const unavailable = value === "openai" && states.openai === "unavailable";
  return <div className={`engine-toggle${compact ? " et-compact" : ""}`} data-engine={value}>
    <p className="et-legend" id={`${id}-label`}>{label}</p>
    <div className="et-track" role="radiogroup" aria-labelledby={`${id}-label`} aria-disabled={disabled || undefined}>
      <span className="et-thumb" aria-hidden="true" />
      {OPTIONS.map(({ value: engine, label: name, sub, Icon }) => {
        const selected = engine === value, state = states[engine];
        return <button key={engine} ref={node => { refs.current[engine] = node; }} type="button" role="radio" aria-checked={selected}
          tabIndex={selected ? 0 : -1} disabled={disabled} className="et-option" data-state={state}
          aria-describedby={`${id}-${engine}-sub ${id}-${engine}-state`} onClick={() => select(engine)} onKeyDown={onKeyDown}>
          <span className="et-icon" aria-hidden="true"><Icon size={compact ? 15 : 17} /></span>
          <span className="et-text">
            <span className="et-label">{name}</span>
            <span className="et-sub" id={`${id}-${engine}-sub`}>{sub}</span>
          </span>
          <span className={`et-state et-state-${state}`} id={`${id}-${engine}-state`}><span className="et-dot" aria-hidden="true" /><span className="et-state-text">{STATE_TEXT[state]}</span></span>
        </button>;
      })}
    </div>
    {value === "openai" && !unavailable && <p className="et-note"><Lock size={13} aria-hidden="true" /><span>{PRIVACY_NOTE}</span></p>}
    {unavailable && <div className="et-unavailable" role="status">
      <span>{CLOUD_UNAVAILABLE}. Answers use Cueveris on-device until it is back.</span>
      {onRetry && <button type="button" className="et-retry" onClick={onRetry} disabled={disabled}><RefreshCw size={13} aria-hidden="true" />Retry</button>}
    </div>}
  </div>;
}
