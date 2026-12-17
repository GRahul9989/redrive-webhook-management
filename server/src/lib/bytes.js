export function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value?.buffer && Buffer.isBuffer(value.buffer)) {
    return Buffer.from(value.buffer.subarray(0, value.position ?? value.buffer.length));
  }
  if (typeof value?.value === 'function') {
    const raw = value.value(true);
    if (Buffer.isBuffer(raw)) return raw;
  }
  return Buffer.from(value ?? '');
}
