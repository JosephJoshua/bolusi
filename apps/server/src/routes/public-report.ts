// The page behind a store's counter sign (product-scope.md, "Servisan staff did not record"): a
// customer who was given no slip tells the owner. No token: the code is on the wall. The page shows
// the store's name and address, takes a report and says nothing of what is recorded. Reports are
// limited per IP, per sign, per phone number and by how many wait unanswered.
//
//   GET  /v1/public/report/:code   the page (@bolusi/schemas PublicReportPage), 404 for an unknown
//                                  or replaced code, or a closed store
//   POST /v1/public/report/:code   "Kirim laporan" (PublicReport): `{ sent: true }`, the same answer
//                                  when the same `key` is sent again, or 409 CHANGE_REFUSED with
//                                  `details.reason` (ReportRefusal)
import { normalizePhone, normalizeReportCode, phoneInvalid } from '@bolusi/modules/repair';
import {
  REPORT_PHOTO_BYTES_MAX,
  REPORT_PHOTO_EDGE_MAX,
  zPublicReport,
  type PublicReportPage,
  type ReportRefusal,
} from '@bolusi/schemas';
import type { Context } from 'hono';
import { Hono } from 'hono';

import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { enforceBucket, ipRateKey } from '../middleware/rate-limit.js';
import { zJson } from '../middleware/validator-hook.js';
import { storeClosedAt } from '../oplog/steps/scope.js';
import { plainJpeg } from '../people/jpeg.js';
import { idOfRequest } from '../request-id.js';

/** Page loads per IP per minute: many customers share one carrier address. */
export const PUBLIC_REPORT_IP_PER_MINUTE = 60;
/** Reports sent per IP per minute, taken or not. */
export const PUBLIC_REPORT_WRITE_IP_PER_MINUTE = 10;
const DAY_MS = 86_400_000;
/**
 * Reports kept per sign from one IP per day. Customers rarely have one to make, so a few behind the
 * same address fit, and one person burying the real ones under made-up ones does not.
 */
export const REPORTS_PER_IP_PER_DAY = 5;
/** Reports kept per sign per day, from anywhere. */
export const REPORTS_PER_STORE_PER_DAY = 50;
/** Unanswered reports one phone number may have at a store. */
export const MAX_WAITING_REPORTS_PER_PHONE = 3;
/** Unanswered reports a store may have. */
export const MAX_WAITING_REPORTS = 150;

/** Its address is public, but a replaced code must be gone at once. */
const PAGE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
} as const;

const refused = (reason: ReportRefusal): ApiError => new ApiError('CHANGE_REFUSED', { reason });

async function findPage(deps: ServerDeps, c: Context<AppEnv>, bucket: string, perMinute: number) {
  enforceBucket(deps.perIpStore, `${bucket}:${ipRateKey(deps.clientIp(c))}`, perMinute, deps.now());
  for (const [name, value] of Object.entries(PAGE_HEADERS)) c.header(name, value);
  const code = normalizeReportCode(c.req.param('code') ?? '');
  const link = code === null ? undefined : await deps.authDirectory.findReportLink(code);
  if (link === undefined || code === null) throw new ApiError('NOT_FOUND');
  return { ...link, code };
}

export function createPublicReportRouter(deps: ServerDeps) {
  return new Hono<AppEnv>()
    .get('/:code', async (c) => {
      const link = await findPage(deps, c, 'report', PUBLIC_REPORT_IP_PER_MINUTE);
      const store = await deps.forTenant(link.tenantId, (db) =>
        db
          .selectFrom('stores as s')
          .leftJoin('repairStorePrintSettings as p', 'p.storeId', 's.id')
          .select(['s.name', 'p.name as printedName', 'p.address'])
          .where('s.id', '=', link.storeId)
          .where('s.closedAt', 'is', null)
          .executeTakeFirst(),
      );
      if (store === undefined) throw new ApiError('NOT_FOUND');
      return c.json<PublicReportPage>({
        store: { name: store.printedName ?? store.name, address: store.address ?? '' },
      });
    })
    .post('/:code', zJson(zPublicReport), async (c) => {
      const link = await findPage(deps, c, 'report-write', PUBLIC_REPORT_WRITE_IP_PER_MINUTE);
      const report = c.req.valid('json');
      const { tenantId, storeId, code } = link;
      const phone = normalizePhone(report.phone);
      if (phone === null || phoneInvalid(report.phone)) throw refused('phoneInvalid');
      const photo = report.photo === null ? null : plainJpeg(Buffer.from(report.photo, 'base64'));
      if (
        report.photo !== null &&
        (photo === null ||
          photo.bytes.length > REPORT_PHOTO_BYTES_MAX ||
          Math.min(photo.width, photo.height) < 1 ||
          Math.max(photo.width, photo.height) > REPORT_PHOTO_EDGE_MAX)
      ) {
        throw refused('photoInvalid');
      }
      const id = idOfRequest(['report', code], report.key);
      await deps.forTenant(tenantId, async (db) => {
        // One report of a store at a time, so what waits is counted right; and the code may have
        // been replaced since it was looked up.
        const held = await db
          .selectFrom('repairReportLinks')
          .select('storeId')
          .where('storeId', '=', storeId)
          .where('code', '=', code)
          .forUpdate()
          .executeTakeFirst();
        if (held === undefined || (await storeClosedAt(db, storeId)) !== null) {
          throw new ApiError('NOT_FOUND');
        }
        const sent = await db
          .selectFrom('repairReports')
          .select('id')
          .where('id', '=', id)
          .executeTakeFirst();
        if (sent !== undefined) return;
        const waiting = await db
          .selectFrom('repairReports as r')
          .leftJoin('repairMissedDecisions as d', 'd.itemId', 'r.id')
          .select('r.phone')
          .where('r.storeId', '=', storeId)
          .where('d.itemId', 'is', null)
          .execute();
        if (waiting.filter((row) => row.phone === phone).length >= MAX_WAITING_REPORTS_PER_PHONE) {
          throw refused('alreadySent');
        }
        if (waiting.length >= MAX_WAITING_REPORTS) throw refused('busy');
        // Only reports that would be kept count: a corrected form is never held back.
        for (const [key, limit] of [
          [`report-day:${code}:${ipRateKey(deps.clientIp(c))}`, REPORTS_PER_IP_PER_DAY],
          [`report-day:${code}`, REPORTS_PER_STORE_PER_DAY],
        ] as const) {
          if (!deps.perIpStore.consume(key, limit, deps.now(), DAY_MS).allowed) {
            throw refused('busy');
          }
        }
        await db
          .insertInto('repairReports')
          .values({
            id,
            tenantId,
            storeId,
            phone,
            device: report.device,
            problem: report.problem,
            brought: report.when,
            paid: report.paid,
            photo: photo?.bytes ?? null,
            reportedAt: deps.now(),
          })
          .execute();
      });
      return c.json({ sent: true as const });
    });
}
