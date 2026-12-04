import { describe, expect, it, vi } from 'vitest';
import { runWithBackupRetries } from './retryWithBackup';

describe('runWithBackupRetries', () => {
  it('主渠道首次成功时不触发备用渠道', async () => {
    const runPrimary = vi.fn().mockResolvedValue('ok');
    const onFallback = vi.fn();
    const runBackup = vi.fn();

    const result = await runWithBackupRetries({
      retries: 2,
      hasBackup: true,
      runPrimary,
      onFallback,
      runBackup,
    });

    expect(result).toEqual({ ok: true, value: 'ok', usedBackup: false });
    expect(runPrimary).toHaveBeenCalledTimes(1);
    expect(runPrimary).toHaveBeenCalledWith(0);
    expect(onFallback).not.toHaveBeenCalled();
    expect(runBackup).not.toHaveBeenCalled();
  });

  it('主渠道在重试后成功时不触发备用渠道', async () => {
    const runPrimary = vi
      .fn()
      .mockRejectedValueOnce(new Error('格式错误 1'))
      .mockResolvedValueOnce('recovered');
    const onFallback = vi.fn();
    const runBackup = vi.fn();

    const result = await runWithBackupRetries({
      retries: 2,
      hasBackup: true,
      runPrimary,
      onFallback,
      runBackup,
    });

    expect(result).toEqual({ ok: true, value: 'recovered', usedBackup: false });
    expect(runPrimary).toHaveBeenCalledTimes(2);
    expect(onFallback).not.toHaveBeenCalled();
    expect(runBackup).not.toHaveBeenCalled();
  });

  it('retries=0 且主渠道失败时立即切换备用渠道并执行 1 次', async () => {
    const runPrimary = vi.fn().mockRejectedValue(new Error('主渠道失败'));
    const onFallback = vi.fn();
    const runBackup = vi.fn().mockResolvedValue('backup-ok');

    const result = await runWithBackupRetries({
      retries: 0,
      hasBackup: true,
      runPrimary,
      onFallback,
      runBackup,
    });

    expect(result).toEqual({ ok: true, value: 'backup-ok', usedBackup: true });
    expect(runPrimary).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith('主渠道失败');
    expect(runBackup).toHaveBeenCalledTimes(1);
    expect(runBackup).toHaveBeenCalledWith(0);
  });

  it('主渠道重试耗尽后切换备用渠道并按相同次数重试直到成功', async () => {
    const runPrimary = vi
      .fn()
      .mockRejectedValueOnce(new Error('p1'))
      .mockRejectedValueOnce(new Error('p2'))
      .mockRejectedValueOnce(new Error('p3'));
    const onFallback = vi.fn();
    const runBackup = vi
      .fn()
      .mockRejectedValueOnce(new Error('b1'))
      .mockRejectedValueOnce(new Error('b2'))
      .mockResolvedValueOnce('b3-ok');

    const result = await runWithBackupRetries({
      retries: 2,
      hasBackup: true,
      runPrimary,
      onFallback,
      runBackup,
    });

    expect(result).toEqual({ ok: true, value: 'b3-ok', usedBackup: true });
    expect(runPrimary.mock.calls.map(c => c[0])).toEqual([0, 1, 2]);
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith('p3');
    expect(runBackup.mock.calls.map(c => c[0])).toEqual([0, 1, 2]);
  });

  it('未配置备用渠道时主渠道耗尽直接返回失败', async () => {
    const runPrimary = vi.fn().mockRejectedValue(new Error('主渠道报错'));
    const onFallback = vi.fn();
    const runBackup = vi.fn();

    const result = await runWithBackupRetries({
      retries: 1,
      hasBackup: false,
      runPrimary,
      onFallback,
      runBackup,
    });

    expect(result).toEqual({ ok: false, aborted: false, lastError: '主渠道报错', usedBackup: false });
    expect(runPrimary).toHaveBeenCalledTimes(2);
    expect(onFallback).not.toHaveBeenCalled();
    expect(runBackup).not.toHaveBeenCalled();
  });

  it('主备渠道均耗尽时返回最后一次备用渠道错误', async () => {
    const runPrimary = vi.fn().mockRejectedValue(new Error('主渠道失败'));
    const onFallback = vi.fn();
    const runBackup = vi
      .fn()
      .mockRejectedValueOnce(new Error('备用第1次失败'))
      .mockRejectedValueOnce(new Error('备用第2次失败'));

    const result = await runWithBackupRetries({
      retries: 1,
      hasBackup: true,
      runPrimary,
      onFallback,
      runBackup,
    });

    expect(result).toEqual({ ok: false, aborted: false, lastError: '备用第2次失败', usedBackup: true });
    expect(runPrimary).toHaveBeenCalledTimes(2);
    expect(runBackup).toHaveBeenCalledTimes(2);
  });

  it('主渠道阶段收到 AbortSignal 时立即中止且不切换备用渠道', async () => {
    const controller = new AbortController();
    const runPrimary = vi.fn().mockImplementation(async () => {
      controller.abort();
      throw new Error('aborted');
    });
    const onFallback = vi.fn();
    const runBackup = vi.fn();

    const result = await runWithBackupRetries({
      retries: 2,
      signal: controller.signal,
      hasBackup: true,
      runPrimary,
      onFallback,
      runBackup,
    });

    expect(result).toEqual({ ok: false, aborted: true, lastError: '', usedBackup: false });
    expect(runPrimary).toHaveBeenCalledTimes(1);
    expect(onFallback).not.toHaveBeenCalled();
    expect(runBackup).not.toHaveBeenCalled();
  });

  it('备用渠道阶段收到 AbortSignal 时立即中止', async () => {
    const controller = new AbortController();
    const runPrimary = vi.fn().mockRejectedValue(new Error('primary fail'));
    const onFallback = vi.fn();
    const runBackup = vi.fn().mockImplementation(async () => {
      controller.abort();
      throw new Error('aborted in backup');
    });

    const result = await runWithBackupRetries({
      retries: 2,
      signal: controller.signal,
      hasBackup: true,
      runPrimary,
      onFallback,
      runBackup,
    });

    expect(result).toEqual({ ok: false, aborted: true, lastError: '', usedBackup: true });
    expect(runPrimary).toHaveBeenCalledTimes(3);
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(runBackup).toHaveBeenCalledTimes(1);
  });
});
