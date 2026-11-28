import { activityFeatures, activityScore } from "./activity-features.js";
import { activityModel } from "./activity-model.js";

let weights;
/** Score tokens independently for PET's B-Activity label. This score concerns
 * an activity mention, not the correctness or completeness of a procedure. */
export function activityHeads(words) {
  if (!weights) {
    const bytes = Uint8Array.from(atob(activityModel.weights), (char) => char.charCodeAt(0));
    weights = new Int8Array(bytes.buffer);
  }
  return words.map((token, i) => ({
    token, index: i, score: activityScore(weights, activityFeatures(words, i), activityModel.scale),
  })).filter((entry) => entry.score >= activityModel.threshold);
}

export function narrativeActivity(text) {
  if (text.length < 12 || text.length > 600 ||
      !/^(?:the|a|an|each|every|when|if|once|after|before|whenever|while|upon|then|next)\s/iu.test(text) ||
      /\b(?:was|were|previously|yesterday|formerly|not|never|example|historically)\b/iu.test(text)) return undefined;
  const tokens = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*|[^\s]/gu) || [];
  if (tokens.length > 100) return undefined;
  const heads = activityHeads(tokens).filter(({ token, index }) => {
    if (/^(?:is|are|has|says|means|contains|consists|describes|described|illustrates|indicates|denotes)$/iu.test(token)) return false;
    // A historical past tense by itself is not a stage. Simple present, modal
    // instructions and present passive are common in process specifications.
    return /[a-z]s$/iu.test(token) || /^(?:is|are|be|shall|must|will|to)$/iu.test(tokens[index - 1] || "");
  });
  if (!heads.length) return undefined;
  const guard = /^((?:if|when|unless|once|after|before)\b[^,]+),/iu.exec(text);
  return { title: text.trim().replace(/[.;]$/u, ""), condition: guard?.[1] || "" };
}
