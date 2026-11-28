/** Consent for the one-time on-device model download, keyed by exact model id + revision. */
import { VLM_MODEL } from "./engine";

export const CONSENT_KEY = `browser-vlm-consent:${VLM_MODEL.id}@${VLM_MODEL.revision}`;
export function hasConsent(): boolean { try { return globalThis.localStorage?.getItem(CONSENT_KEY) === "yes"; } catch { return false; } }
export function setConsent(value: boolean) { try { if (value) localStorage.setItem(CONSENT_KEY, "yes"); else localStorage.removeItem(CONSENT_KEY); } catch { /* storage blocked: consent lasts for this page only */ } }
