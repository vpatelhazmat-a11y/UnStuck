import { expect, it } from 'vitest';
import { inOrder } from '../src/inOrder';

const after = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

it('finishes each job before the next, however long it takes, and carries on after a failure', async () => {
  const queue = inOrder();
  const log: string[] = [];
  const slow = queue(async () => {
    await after(20);
    log.push('show');
    return 'shown';
  });
  const broken = queue(async () => {
    log.push('broken');
    throw new Error('no');
  });
  const quick = queue(async () => void log.push('hide'));
  await expect(broken).rejects.toThrow('no');
  await quick;
  expect(await slow).toBe('shown');
  expect(log).toEqual(['show', 'broken', 'hide']);
});
