import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  ActionQueue,
  QueueBusyError,
  QueueReplacedError,
  useQueuedAction
} from '../src/index';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;

  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });

  return {
    promise,
    resolve,
    reject
  };
}

describe('ActionQueue', () => {
  it('runs queued actions one at a time', async () => {
    const queue = new ActionQueue();
    const firstGate = createDeferred<void>();
    const events: string[] = [];

    const firstPromise = queue.enqueue(async () => {
      events.push('first:start');
      await firstGate.promise;
      events.push('first:end');
      return 'first';
    });

    const secondPromise = queue.enqueue(async () => {
      events.push('second:start');
      events.push('second:end');
      return 'second';
    });

    expect(queue.getSnapshot()).toEqual({
      isRunning: true,
      pendingCount: 1,
      activeCount: 2
    });

    firstGate.resolve();

    await expect(firstPromise).resolves.toBe('first');
    await expect(secondPromise).resolves.toBe('second');

    expect(events).toEqual([
      'first:start',
      'first:end',
      'second:start',
      'second:end'
    ]);
    expect(queue.getSnapshot()).toEqual({
      isRunning: false,
      pendingCount: 0,
      activeCount: 0
    });
  });

  it('replaces pending actions when replace-pending is used', async () => {
    const queue = new ActionQueue();
    const firstGate = createDeferred<void>();

    const firstPromise = queue.enqueue(async () => {
      await firstGate.promise;
      return 'first';
    });

    const replacedPromise = queue.enqueue(async () => 'second');
    const thirdPromise = queue.enqueue(async () => 'third', {
      strategy: 'replace-pending'
    });

    await expect(replacedPromise).rejects.toBeInstanceOf(QueueReplacedError);

    firstGate.resolve();

    await expect(firstPromise).resolves.toBe('first');
    await expect(thirdPromise).resolves.toBe('third');
  });

  it('rejects new actions when drop-while-busy is used', async () => {
    const queue = new ActionQueue();
    const firstGate = createDeferred<void>();

    const firstPromise = queue.enqueue(async () => {
      await firstGate.promise;
      return 'first';
    });

    const droppedPromise = queue.enqueue(async () => 'second', {
      strategy: 'drop-while-busy'
    });

    await expect(droppedPromise).rejects.toBeInstanceOf(QueueBusyError);

    firstGate.resolve();
    await expect(firstPromise).resolves.toBe('first');
  });
});

describe('useQueuedAction', () => {
  it('reflects queue state for queued hook calls', async () => {
    const queue = new ActionQueue();
    const firstGate = createDeferred<void>();
    const events: string[] = [];

    const { result } = renderHook(() =>
      useQueuedAction(
        async (value: string) => {
          events.push(`start:${value}`);

          if (value === 'first') {
            await firstGate.promise;
          }

          events.push(`end:${value}`);
          return value.toUpperCase();
        },
        { queue }
      )
    );

    let firstPromise!: Promise<string>;
    let secondPromise!: Promise<string>;

    act(() => {
      firstPromise = result.current.run('first');
      secondPromise = result.current.run('second');
    });

    await waitFor(() => {
      expect(result.current.isRunning).toBe(true);
      expect(result.current.pendingCount).toBe(1);
    });

    firstGate.resolve();

    await expect(firstPromise).resolves.toBe('FIRST');
    await expect(secondPromise).resolves.toBe('SECOND');

    await waitFor(() => {
      expect(result.current.isRunning).toBe(false);
      expect(result.current.pendingCount).toBe(0);
    });

    expect(events).toEqual([
      'start:first',
      'end:first',
      'start:second',
      'end:second'
    ]);
  });
});

