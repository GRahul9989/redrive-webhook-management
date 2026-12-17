import { describe, expect, it } from 'vitest';
import { assertPublicHttpUrl, isPrivateAddress } from '../../src/lib/urlGuard.js';

describe('destination URL guard', () => {
  it('blocks local, private, and non-HTTP destinations', async () => {
    await expect(assertPublicHttpUrl('ftp://example.com')).rejects.toMatchObject({ code: 'INVALID_DESTINATION_URL' });
    await expect(assertPublicHttpUrl('http://127.0.0.1')).rejects.toMatchObject({ code: 'PRIVATE_DESTINATION_BLOCKED' });
    await expect(assertPublicHttpUrl('http://localhost')).rejects.toMatchObject({ code: 'PRIVATE_DESTINATION_BLOCKED' });
    await expect(assertPublicHttpUrl('http://internal.example', {
      resolver: async () => [{ address: '10.0.0.8' }],
    })).rejects.toMatchObject({ code: 'PRIVATE_DESTINATION_BLOCKED' });
  });

  it('allows a public resolved address and explicitly allowed local destinations', async () => {
    await expect(assertPublicHttpUrl('https://hooks.example', {
      resolver: async () => [{ address: '203.0.113.8' }],
    })).resolves.toMatchObject({ protocol: 'https:' });
    await expect(assertPublicHttpUrl('http://127.0.0.1:4100', { allowPrivate: true }))
      .resolves.toMatchObject({ hostname: '127.0.0.1' });
    expect(isPrivateAddress('192.168.1.3')).toBe(true);
  });
});
