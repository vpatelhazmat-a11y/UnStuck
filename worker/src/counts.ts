import { COUNT_METRICS, type CountsReport } from '@unstuck/shared';
import type { Env } from './env';

/**
 * Adds one phone's totals to everyone's. Which phone sent them is not stored:
 * the phone itself says which things it is counting for the first time that
 * day, so there is nothing here to join a report to a person or a device.
 */
export async function addCounts(env: Env, platform: string, r: CountsReport): Promise<void> {
  const put = env.DB.prepare(
    `INSERT INTO daily_counts (day, platform, stage, metric, total, phones) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (day, platform, stage, metric) DO UPDATE SET total = total + excluded.total, phones = phones + excluded.phones`,
  );
  const rows = r.days.flatMap((d) =>
    COUNT_METRICS.filter((m) => d.add[m]).map((m) => put.bind(d.day, platform, r.stage, m, d.add[m], d.first.includes(m) ? 1 : 0)),
  );
  if (rows.length) await env.DB.batch(rows);
}
