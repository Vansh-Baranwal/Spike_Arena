import { describe, it, expect } from 'vitest';
import { sha256Hex, freezeArtifacts, verifyFrozen } from '../../../src/core/freeze/freeze.js';

describe('sha256Hex', () => {
  it('computes correct hash for string', () => {
    const hash = sha256Hex('hello world');
    expect(hash).toBe('b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9');
  });

  it('computes correct hash for Uint8Array', () => {
    const data = new TextEncoder().encode('hello world');
    const hash = sha256Hex(data);
    expect(hash).toBe('b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9');
  });

  it('returns different hashes for different inputs', () => {
    const hash1 = sha256Hex('hello');
    const hash2 = sha256Hex('world');
    expect(hash1).not.toBe(hash2);
  });

  it('handles empty string', () => {
    const hash = sha256Hex('');
    expect(hash).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('freezeArtifacts', () => {
  it('freezes files in deterministic order', () => {
    const files = [
      { path: 'b.txt', content: 'content b' },
      { path: 'a.txt', content: 'content a' },
    ];
    const result = freezeArtifacts(files);
    expect(result.files).toHaveLength(2);
    expect(result.files[0]!.path).toBe('a.txt');
    expect(result.files[1]!.path).toBe('b.txt');
  });

  it('computes correct individual hashes', () => {
    const files = [
      { path: 'a.txt', content: 'hello' },
      { path: 'b.txt', content: 'world' },
    ];
    const result = freezeArtifacts(files);
    expect(result.files[0]!.sha256).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    expect(result.files[1]!.sha256).toBe('486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7');
  });

  it('computes combined hash from sorted path:sha lines', () => {
    const files = [
      { path: 'b.txt', content: 'hello' },
      { path: 'a.txt', content: 'world' },
    ];
    const result = freezeArtifacts(files);
    // Combined = sha256("a.txt:sha1\nb.txt:sha2")
    const expectedCombined = sha256Hex(
      'a.txt:486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7\n' +
      'b.txt:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
    );
    expect(result.combined).toBe(expectedCombined);
  });

  it('handles single file', () => {
    const files = [{ path: 'single.txt', content: 'content' }];
    const result = freezeArtifacts(files);
    expect(result.files).toHaveLength(1);
    expect(result.combined).toBe(sha256Hex('single.txt:' + sha256Hex('content')));
  });

  it('handles empty array', () => {
    const result = freezeArtifacts([]);
    expect(result.files).toHaveLength(0);
    expect(result.combined).toBe(sha256Hex(''));
  });
});

describe('verifyFrozen', () => {
  const originalFiles = [
    { path: 'a.txt', content: 'content a' },
    { path: 'b.txt', content: 'content b' },
  ];
  const frozen = freezeArtifacts(originalFiles);

  it('returns ok for identical files', () => {
    const result = verifyFrozen(frozen, originalFiles);
    expect(result.ok).toBe(true);
    expect(result.changed).toHaveLength(0);
  });

  it('detects modified file', () => {
    const modifiedFiles = [
      { path: 'a.txt', content: 'modified content a' },
      { path: 'b.txt', content: 'content b' },
    ];
    const result = verifyFrozen(frozen, modifiedFiles);
    expect(result.ok).toBe(false);
    expect(result.changed).toContain('a.txt');
    expect(result.changed).not.toContain('b.txt');
  });

  it('detects missing file', () => {
    const partialFiles = [{ path: 'a.txt', content: 'content a' }];
    const result = verifyFrozen(frozen, partialFiles);
    expect(result.ok).toBe(false);
    expect(result.changed).toContain('b.txt');
  });

  it('detects new file', () => {
    const extraFiles = [
      { path: 'a.txt', content: 'content a' },
      { path: 'b.txt', content: 'content b' },
      { path: 'c.txt', content: 'content c' },
    ];
    const result = verifyFrozen(frozen, extraFiles);
    expect(result.ok).toBe(false);
    expect(result.changed).toContain('c.txt');
  });

  it('returns changed files sorted', () => {
    const modifiedFiles = [
      { path: 'b.txt', content: 'modified b' },
      { path: 'a.txt', content: 'modified a' },
    ];
    const result = verifyFrozen(frozen, modifiedFiles);
    expect(result.changed).toEqual(['a.txt', 'b.txt']);
  });

  it('handles Uint8Array content', () => {
    const uint8Files = [
      { path: 'a.txt', content: new TextEncoder().encode('content a') },
      { path: 'b.txt', content: new TextEncoder().encode('content b') },
    ];
    const result = verifyFrozen(frozen, uint8Files);
    expect(result.ok).toBe(true);
  });
});