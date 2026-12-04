export interface RunWithBackupRetriesOptions<T> {
  /** 最大重试次数（不含首次请求；0 表示只请求 1 次）。 */
  retries: number;
  signal?: AbortSignal;
  hasBackup: boolean;
  runPrimary: (attempt: number) => Promise<T>;
  onFallback?: (primaryLastError: string) => Promise<void> | void;
  runBackup?: (attempt: number) => Promise<T>;
}

export type RunWithBackupRetriesResult<T> =
  | { ok: true; value: T; usedBackup: boolean }
  | { ok: false; aborted: true; lastError: string; usedBackup: boolean }
  | { ok: false; aborted: false; lastError: string; usedBackup: boolean };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 先按主渠道执行 `retries + 1` 次；全部失败且配置了备用渠道时，
 * 触发 `onFallback` 并在备用渠道上再执行 `retries + 1` 次。
 * 任意时刻收到 AbortSignal 立即中止，不再继续重试或切换。
 */
export async function runWithBackupRetries<T>(
  opts: RunWithBackupRetriesOptions<T>,
): Promise<RunWithBackupRetriesResult<T>> {
  const maxRetries = Math.max(0, Math.floor(Number(opts.retries) || 0));
  let lastError = '';

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts.signal?.aborted) {
      return { ok: false, aborted: true, lastError: '', usedBackup: false };
    }
    try {
      const value = await opts.runPrimary(attempt);
      if (opts.signal?.aborted) {
        return { ok: false, aborted: true, lastError: '', usedBackup: false };
      }
      return { ok: true, value, usedBackup: false };
    } catch (error) {
      if (opts.signal?.aborted) {
        return { ok: false, aborted: true, lastError: '', usedBackup: false };
      }
      lastError = errorMessage(error);
    }
  }

  if (!opts.hasBackup || !opts.runBackup) {
    return { ok: false, aborted: false, lastError, usedBackup: false };
  }

  await opts.onFallback?.(lastError);
  if (opts.signal?.aborted) {
    return { ok: false, aborted: true, lastError: '', usedBackup: true };
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts.signal?.aborted) {
      return { ok: false, aborted: true, lastError: '', usedBackup: true };
    }
    try {
      const value = await opts.runBackup(attempt);
      if (opts.signal?.aborted) {
        return { ok: false, aborted: true, lastError: '', usedBackup: true };
      }
      return { ok: true, value, usedBackup: true };
    } catch (error) {
      if (opts.signal?.aborted) {
        return { ok: false, aborted: true, lastError: '', usedBackup: true };
      }
      lastError = errorMessage(error);
    }
  }

  return { ok: false, aborted: false, lastError, usedBackup: true };
}
