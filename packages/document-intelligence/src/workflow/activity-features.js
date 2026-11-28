/** Shared train/inference feature map for a compact English activity-head tagger. */
export const FEATURE_COUNT = 4096;
function bin(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return 1 + ((hash >>> 0) % (FEATURE_COUNT - 1));
}
function shape(token) {
  if (/^[^\p{L}\p{N}]+$/u.test(token)) return "punct";
  if (/^\d/u.test(token)) return "number";
  if (/^[A-Z][A-Z\d]+$/u.test(token)) return "upper";
  return /^[A-Z]/u.test(token) ? "capital" : "lower";
}
export function activityFeatures(words, i) {
  const token = words[i], w = token.toLowerCase();
  const prev = words[i - 1]?.toLowerCase() || "^", next = words[i + 1]?.toLowerCase() || "$";
  const prev2 = words[i - 2]?.toLowerCase() || "^", next2 = words[i + 2]?.toLowerCase() || "$";
  const keys = [
    "w=" + w, "prev=" + prev, "next=" + next, "p2=" + prev2, "n2=" + next2,
    "context=" + prev + "/" + next, "p+w=" + prev + "/" + w, "w+n=" + w + "/" + next,
    "shape=" + shape(token), "last=" + w.slice(-1), "suffix2=" + w.slice(-2),
    "suffix3=" + w.slice(-3), "suffix4=" + w.slice(-4), "prefix2=" + w.slice(0, 2),
    "prefix3=" + w.slice(0, 3), "contextSuffix=" + prev + "/" + w.slice(-2),
    "contextPrefix=" + w.slice(-2) + "/" + next, "contextShape=" + shape(words[i - 1] || "") + "/" + shape(words[i + 1] || ""),
  ];
  return [0, ...keys.map(bin)];
}
export const logistic = (score) => 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, score))));
export function activityScore(weights, indexes, scale = 1) {
  let total = 0;
  for (const index of indexes) total += weights[index];
  return logistic(total * scale);
}
