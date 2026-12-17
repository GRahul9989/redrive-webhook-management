import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { AppError } from './errors.js';

function isPrivateIPv4(value) {
  const octets = value.split('.').map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b] = octets;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function isPrivateIPv6(value) {
  const ip = value.toLowerCase().split('%')[0];
  return (
    ip === '::' ||
    ip === '::1' ||
    ip.startsWith('fc') ||
    ip.startsWith('fd') ||
    /^fe[89ab]/.test(ip) ||
    ip.startsWith('::ffff:') ||
    ip.startsWith('2001:db8:')
  );
}

export function isPrivateAddress(address) {
  const version = isIP(address);
  return version === 4 ? isPrivateIPv4(address) : version === 6 ? isPrivateIPv6(address) : true;
}

export async function assertPublicHttpUrl(value, { allowPrivate = false, resolver = lookup } = {}) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new AppError(400, 'INVALID_DESTINATION_URL', 'Enter a valid destination URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new AppError(400, 'INVALID_DESTINATION_URL', 'Only credential-free HTTP(S) URLs are allowed.');
  }
  if (allowPrivate) return url;

  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw new AppError(400, 'PRIVATE_DESTINATION_BLOCKED', 'Private and loopback destinations are blocked.');
  }
  let addresses;
  try {
    addresses = isIP(hostname)
      ? [{ address: hostname }]
      : await resolver(hostname, { all: true, verbatim: true });
  } catch {
    throw new AppError(400, 'DESTINATION_DNS_FAILED', 'The destination hostname could not be resolved.');
  }
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new AppError(400, 'PRIVATE_DESTINATION_BLOCKED', 'Private and loopback destinations are blocked.');
  }
  return url;
}
