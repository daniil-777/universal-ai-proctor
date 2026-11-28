import {afterEach, expect, it, vi} from 'vitest';
import {randomUuid} from './uuid';

afterEach(() => vi.unstubAllGlobals());

it('uses the browser UUID generator when available', () => {
  const randomUUID = vi.fn(() => '4b82b3bc-7caf-4557-9de6-3dea2e294a2e');
  vi.stubGlobal('crypto', {randomUUID});
  expect(randomUuid()).toBe('4b82b3bc-7caf-4557-9de6-3dea2e294a2e');
  expect(randomUUID).toHaveBeenCalledOnce();
});

it('formats cryptographically supplied bytes with the v4 and variant bits on LAN HTTP', () => {
  const getRandomValues = vi.fn((bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = i;
    return bytes;
  });
  vi.stubGlobal('crypto', {getRandomValues});
  expect(randomUuid()).toBe('00010203-0405-4607-8809-0a0b0c0d0e0f');
  expect(getRandomValues).toHaveBeenCalledOnce();
});
