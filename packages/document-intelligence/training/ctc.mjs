/** Exact CTC gradient for adapting only the class biases of a frozen, softmax-output recognizer. */
function logSum(a, b, c = -Infinity) {
  const largest = Math.max(a, b, c);
  return Number.isFinite(largest)
    ? largest + Math.log(Math.exp(a - largest) + Math.exp(b - largest) + Math.exp(c - largest))
    : largest;
}

export function ctcBiasGradient(probabilities, labels, bias) {
  const K = bias.length,
    T = probabilities.length / K;
  if (!Number.isInteger(T) || !T || labels.some((i) => i <= 0 || i >= K))
    throw new Error('Invalid CTC training example.');
  const states = [0];
  for (const label of labels) states.push(label, 0);
  const S = states.length;
  const forward = new Float64Array(T * S).fill(-Infinity);
  const backward = new Float64Array(T * S).fill(-Infinity);
  const emission = new Float64Array(T * S),
    gradient = new Float64Array(K);
  const scale = Float64Array.from(bias, Math.exp);
  for (let t = 0; t < T; t++) {
    let sum = 0;
    for (let k = 0; k < K; k++) sum += Math.max(1e-12, probabilities[t * K + k]) * scale[k];
    for (let k = 0; k < K; k++) gradient[k] += (Math.max(1e-12, probabilities[t * K + k]) * scale[k]) / sum;
    for (let s = 0; s < S; s++)
      emission[t * S + s] = Math.log(
        (Math.max(1e-12, probabilities[t * K + states[s]]) * scale[states[s]]) / sum,
      );
  }
  forward[0] = emission[0];
  if (S > 1) forward[1] = emission[1];
  // A skip is legal only between distinct nonblank characters. Repeated letters need a separating blank.
  const canSkip = (s) => s > 1 && states[s] && states[s] !== states[s - 2];
  for (let t = 1; t < T; t++)
    for (let s = 0; s < S; s++) {
      const prev = (t - 1) * S + s;
      forward[t * S + s] =
        emission[t * S + s] +
        logSum(forward[prev], s ? forward[prev - 1] : -Infinity, canSkip(s) ? forward[prev - 2] : -Infinity);
    }
  const end = T * S - 1;
  const logLikelihood = logSum(forward[end], S > 1 ? forward[end - 1] : -Infinity);
  if (!Number.isFinite(logLikelihood)) throw new Error('Too few CTC timesteps for the reference transcript.');
  backward[end] = 0;
  if (S > 1) backward[end - 1] = 0;
  for (let t = T - 2; t >= 0; t--)
    for (let s = 0; s < S; s++) {
      const next = (t + 1) * S + s;
      backward[t * S + s] = logSum(
        backward[next] + emission[next],
        s + 1 < S ? backward[next + 1] + emission[next + 1] : -Infinity,
        s + 2 < S && canSkip(s + 2) ? backward[next + 2] + emission[next + 2] : -Infinity,
      );
    }
  for (let t = 0; t < T; t++)
    for (let s = 0; s < S; s++) {
      gradient[states[s]] -= Math.exp(forward[t * S + s] + backward[t * S + s] - logLikelihood);
    }
  return { loss: -logLikelihood, gradient };
}

export function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(Math.min(next[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1])));
    previous = next;
  }
  return previous[b.length];
}
