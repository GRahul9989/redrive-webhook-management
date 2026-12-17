export function retryDelayMs(failureNumber, { baseMs = 1000, maxMs = 3600000, random = Math.random } = {}) {
  if (!Number.isInteger(failureNumber) || failureNumber < 1) {
    throw new RangeError('failureNumber must be a positive integer');
  }
  const nominal = Math.min(maxMs, baseMs * 2 ** (failureNumber - 1));
  return Math.round(nominal * (0.8 + random() * 0.4));
}
