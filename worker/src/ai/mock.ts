import { ProviderError, type Provider, type Usage } from './providers';

const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const NOW_WORDS = /\b(today|tonight|tomorrow|asap|urgent|overdue|due|now|deadline)\b/i;
const SOMEDAY_WORDS = /\b(someday|eventually|one day|maybe|learn|dream|sometime)\b/i;

/**
 * A fake model with predictable answers, so the app and backend can be built
 * and tested without an API key or spend. Special markers drive the tests:
 * `__fail__` fails, `__garbage__` returns non-JSON, `__concern__` raises the flag.
 */
export function mockProvider(): Provider {
  return async (call, signal) => {
    await new Promise((r) => setTimeout(r, 30));
    if (signal.aborted) throw new ProviderError('Mock timed out.', 'timeout');
    const text = call.user;
    if (text.includes('__fail__')) throw new ProviderError('Mock failure.', 'busy');
    if (text.includes('__garbage__')) return { json: { nope: true }, usage: null };
    const concern = text.includes('__concern__');
    const pick = (tag: string): string => (text.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`))?.[1] ?? '').trim();
    if (call.kind === 'sort') {
      const items = pick('brain_dump')
        .split(/\n|,|;/)
        .map((s) => s.replace(/__\w+__/g, '').trim())
        .filter(Boolean)
        .map((t) => ({
          title: t.charAt(0).toUpperCase() + t.slice(1),
          bucket: NOW_WORDS.test(t) ? 'now' : SOMEDAY_WORDS.test(t) ? 'someday' : 'soon',
          energy: t.length > 30 ? 'high' : t.length > 15 ? 'medium' : 'low',
          minutes: Math.min(120, 5 + t.length),
        }));
      return { json: { items, concern }, usage: NO_USAGE };
    }
    if (call.kind === 'split') {
      const step = pick('stuck_step');
      return {
        json: { steps: [`Get ready for: ${step}`, `Do the first minute of: ${step}`, `Finish: ${step}`], concern },
        usage: NO_USAGE,
      };
    }
    const task = pick('task');
    const size =
      Number(text.match(/Size: (\d+)/)?.[1] ?? '') ||
      (text.includes('tiny steps') ? 12 : text.includes('3 to 4') ? 3 : text.includes('5 to 6') ? 5 : text.includes('10 to 12') ? 10 : 7);
    const steps = Array.from({ length: size }, (_, i) => (i === 0 ? `Open what you need for: ${task}` : `Do part ${i + 1} of: ${task}`));
    return { json: { steps, concern }, usage: NO_USAGE };
  };
}
