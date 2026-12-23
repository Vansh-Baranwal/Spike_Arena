import { createHash } from 'node:crypto';

/**
 * Computes SHA-256 hex digest of the input data.
 */
export function sha256Hex(data: string | Uint8Array): string {
  const hash = createHash('sha256');
  if (typeof data === 'string') {
    hash.update(data, 'utf8');
  } else {
    hash.update(data);
  }
  return hash.digest('hex');
}

/**
 * Represents a frozen file with its path and hash.
 */
export interface FrozenFile {
  path: string;
  sha256: string;
}

/**
 * Represents a frozen artifact set with combined hash.
 */
export interface FrozenArtifacts {
  files: FrozenFile[];
  combined: string;
}

/**
 * Freezes a set of files by computing their individual hashes and a combined hash.
 * Files are sorted by path before hashing to ensure deterministic results.
 */
export function freezeArtifacts(files: { path: string; content: string | Uint8Array }[]): FrozenArtifacts {
  // Sort files by path for deterministic ordering
  const sortedFiles = [...files].sort((a, b) => a.path.localeCompare(b.path));
  
  const frozenFiles: FrozenFile[] = [];
  const lines: string[] = [];
  
  for (const file of sortedFiles) {
    const sha256 = sha256Hex(file.content);
    frozenFiles.push({ path: file.path, sha256 });
    lines.push(`${file.path}:${sha256}`);
  }
  
  // Combined hash is SHA-256 of "path:sha" lines joined by newline
  const combined = sha256Hex(lines.join('\n'));
  
  return {
    files: frozenFiles,
    combined,
  };
}

/**
 * Result of verifying frozen artifacts against current files.
 */
export interface VerifyResult {
  ok: boolean;
  changed: string[];
}

/**
 * Verifies that the current files match the frozen artifacts.
 * Returns { ok: true, changed: [] } if all match, otherwise { ok: false, changed: [...] }.
 */
export function verifyFrozen(frozen: FrozenArtifacts, files: { path: string; content: string | Uint8Array }[]): VerifyResult {
  const changed: string[] = [];
  
  // Create a map for quick lookup
  const frozenMap = new Map(frozen.files.map(f => [f.path, f.sha256]));
  const currentMap = new Map(files.map(f => [f.path, sha256Hex(f.content)]));
  
  // Check all frozen files exist and match
  for (const [path, expectedSha] of frozenMap) {
    const currentSha = currentMap.get(path);
    if (currentSha === undefined) {
      changed.push(path);
    } else if (currentSha !== expectedSha) {
      changed.push(path);
    }
  }
  
  // Check for new files not in frozen set
  for (const [path] of currentMap) {
    if (!frozenMap.has(path)) {
      changed.push(path);
    }
  }
  
  return {
    ok: changed.length === 0,
    changed: changed.sort((a, b) => a.localeCompare(b)),
  };
}