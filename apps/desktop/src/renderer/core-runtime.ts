// The repair screens' runtime on the PC: every read and write goes to the offline core, named for
// the person this runtime was built for (the core refuses it for anyone else). Permissions come
// from the core's state, so a change in someone's grants builds a new runtime and the screens
// re-derive what they show. Photos, signatures and the ownership video are taken in the window and
// handed to the core.
import {
  createUuidV7Generator,
  retryAfterDecision,
  type CommandFrom,
  type DecisionAbout,
} from '@bolusi/core';
import { consoleDiagnostics } from '@bolusi/device/ports/diagnostics';
import type { InventoryRuntime } from '@bolusi/modules/inventory/desktop';
import type { PurchasingRuntime } from '@bolusi/modules/purchasing/desktop';
import { createDrawerChoice, type SpendCheck } from '@bolusi/modules/money';
import { catalogModelSearch, opensAhead } from '@bolusi/modules/repair';
import {
  saveAsDownload,
  type RepairPrinting,
  type RepairRuntime,
} from '@bolusi/modules/repair/desktop';
import { capturedThumbnailRef, type CapturedMedia } from '@bolusi/modules/screen-kit';
import { KTP_IMAGE_MAX_BYTES } from '@bolusi/schemas';

import type {
  CoreCaptureOutcome,
  CoreVideoLoad,
  CoreVideoOutcome,
  SessionView,
} from '../core/api.js';
import { CORE_EVENTS, type CoreMethod } from '../core/api.js';
import type { CoreClient } from './core-client.js';

import {
  compressPhoto,
  pickPhotoFile,
  pickPhotoFiles,
  playableVideo,
  smallPicture,
  type PcCapture,
  type PcPhoto,
} from './capture.js';
import { desktopPrinting, labelPrinting } from './print.js';

// The ids a form takes up front (a new ticket's) are UUIDv7 like every other id; the window mints
// its own so `newId()` stays synchronous, as the screens call it.
const newId = createUuidV7Generator({
  now: () => Date.now(),
  randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
});

/** What the window takes with its own devices; the core keeps and signs it. */
export type RuntimeCapture = Pick<
  RepairRuntime,
  'capturePhoto' | 'captureSignature' | 'recordVideo' | 'playVideo' | 'scanCode'
>;

class CaptureRefused extends Error {
  constructor(
    readonly outcome:
      | Exclude<CoreCaptureOutcome['kind'], 'captured'>
      | Exclude<CoreVideoOutcome['kind'], 'captured'>,
  ) {
    super(`capture refused: ${outcome}`);
    this.name = 'CaptureRefused';
  }
}

function captured(outcome: CoreCaptureOutcome): CapturedMedia {
  if (outcome.kind !== 'captured') throw new CaptureRefused(outcome.kind);
  return { mediaRef: outcome.mediaRef };
}

/** Keeps a picture as this person's, compressed by the phone's rule. */
export async function keepPicture(
  client: CoreClient,
  userId: string,
  photo: PcPhoto,
): Promise<CapturedMedia> {
  return captured(await client.call('media.importImage', userId, await compressPhoto(photo)));
}

/** The PC's webcam, pad, recorder and player. */
export function windowCapture(
  client: CoreClient,
  userId: string,
  capture: PcCapture,
): RuntimeCapture {
  return {
    capturePhoto: (request) =>
      capture.photo(request, (photo) => keepPicture(client, userId, photo)),
    captureSignature: (request) =>
      capture.signature(request, async (signature) =>
        captured(
          await client.call('media.captureSignature', userId, signature.strokes, signature.pad),
        ),
      ),
    recordVideo: (request) =>
      capture.video(request, async (video) => {
        const outcome = await client.call<CoreVideoOutcome>('media.importVideo', userId, video);
        if (outcome.kind !== 'captured') throw new CaptureRefused(outcome.kind);
        return { videoRef: outcome.videoRef, durationMs: video.durationMs };
      }),
    playVideo: (ref, request) =>
      capture.play(request, async () =>
        playableVideo(await client.call<CoreVideoLoad>('media.loadVideo', userId, ref)),
      ),
  };
}

export function createCoreRepairRuntime(deps: {
  readonly client: CoreClient;
  readonly session: Pick<SessionView, 'permissions' | 'colleaguePermissions' | 'limits'>;
  readonly userId: string;
  readonly storeName: string;
  /** Another store open for a visit. */
  readonly visiting: boolean;
  readonly capture: RuntimeCapture;
  readonly statusSite: string;
  /**
   * Asks for the approval PIN when a decision was refused for want of one, and resolves whether a
   * decision session opened; the command then runs once more (core port.ts `retryAfterDecision`).
   */
  readonly askDecision?: (about: DecisionAbout | null) => Promise<boolean>;
}): RepairRuntime {
  const { client, userId, capture } = deps;
  const ask = (about: DecisionAbout | null): Promise<boolean> =>
    deps.askDecision?.(about) ?? Promise.resolve(false);
  /** A module's `run`, through the core, asking for the approval PIN when a decision needs it. */
  const runVia =
    (method: CoreMethod) =>
    (name: string, input: unknown, from?: CommandFrom): Promise<never> =>
      retryAfterDecision(
        () =>
          from === undefined
            ? call<never>(method, name, input)
            : call<never>(method, name, input, from),
        ask,
      );
  const granted = new Set(deps.session.permissions);
  const limitOf = (permission: string): number | null => {
    const limit = deps.session.limits[permission];
    return limit === undefined ? 0 : limit;
  };
  const call = <T>(method: CoreMethod, ...args: readonly unknown[]): Promise<T> =>
    client.call<T>(method, userId, ...args);

  const printing: RepairPrinting = desktopPrinting(
    {
      storeName: () => call('repair.print.storeName'),
      readPaper: () => call('repair.print.readPaper'),
      writePaper: (paper) => call('repair.print.writePaper', paper),
      // Replaced by the PC's printers below; the window prints, never the core.
      output: () => Promise.resolve('cancelled'),
      imageDataUri: (ref) => call('repair.print.imageDataUri', ref),
    },
    deps.storeName,
  );

  const query = ((name: string, input: unknown) =>
    call('repair.query', name, input)) as RepairRuntime['query'];
  // Only whoever may read the forecast is told what spending does to it.
  const checkSpend: SpendCheck | undefined = opensAhead({
    hasPermission: (permission) => granted.has(permission),
  })
    ? (asked) => call('money.checkSpend', asked)
    : undefined;
  // The parts list and each servisan's parts: the same person, permissions and change feed. Its
  // "fits" picker searches the phone catalog the intake uses. A PC has no camera scan: its USB
  // scanner types.
  const inventory: InventoryRuntime = {
    userId,
    query: ((name: string, input: unknown) =>
      call('inventory.query', name, input)) as InventoryRuntime['query'],
    run: runVia('inventory.run') as InventoryRuntime['run'],
    hasPermission: (permission) => granted.has(permission),
    colleagueHasPermission: (colleague, permission) =>
      deps.session.colleaguePermissions[colleague]?.includes(permission) ?? false,
    limitOf,
    newId,
    subscribe: (listener) => client.on(CORE_EVENTS.repairChanged, listener),
    searchModels: catalogModelSearch({ query }),
    // The PC's camera, for a photo of a filled count sheet; the core asks the server to read it.
    capturePhoto: (request) => runtime.capturePhoto(request),
    readCountSheet: (mediaId) => call('inventory.readCountSheet', mediaId),
    stockElsewhere: (itemIds) => call('inventory.stockElsewhere', itemIds),
    loadPhoto: (ref) => call('inventory.loadPhoto', ref),
    opnameApprovals: (opnameIds) => call('inventory.opnameApprovals', opnameIds),
    otherStores: () => call('inventory.otherStores'),
    storeKind: () => call('inventory.storeKind'),
    labelPrinter: labelPrinting(),
    ...(capture.scanCode === undefined ? {} : { scanCode: capture.scanCode }),
  };

  // Orders to suppliers: the same person, permissions and change feed; the order message is signed
  // with the store's name as the slips print it.
  const purchasing: PurchasingRuntime = {
    userId,
    query: ((name: string, input: unknown) =>
      call('purchasing.query', name, input)) as PurchasingRuntime['query'],
    run: runVia('purchasing.run') as PurchasingRuntime['run'],
    hasPermission: (permission) => granted.has(permission),
    colleagueHasPermission: (colleague, permission) =>
      deps.session.colleaguePermissions[colleague]?.includes(permission) ?? false,
    limitOf,
    newId,
    subscribe: (listener) => client.on(CORE_EVENTS.repairChanged, listener),
    storeName: () => call('purchasing.storeName'),
    gudangs: () => call('purchasing.gudangs'),
    // The PC's camera, as for a servisan's photos; the core asks the server to read it.
    capturePhoto: (request) => runtime.capturePhoto(request),
    readNota: (mediaId) => call('purchasing.readNota', mediaId),
    oftenFaulty: () => call('purchasing.oftenFaulty'),
    checkSpend,
    loadPhoto: (ref) => call('purchasing.loadPhoto', ref),
  };

  // A picture from this PC's files, or pasted or dropped into the page.
  const keepPhoto = async (picture: Blob): Promise<CapturedMedia> => {
    const bytes = new Uint8Array(await picture.arrayBuffer());
    return keepPicture(client, userId, { bytes, mime: picture.type });
  };

  // Gaji: the same person, permissions and change feed; the staff it is for are read in the core.
  const pay: NonNullable<RepairRuntime['pay']> = {
    userId,
    query: ((name: string, input: unknown) => call('pay.query', name, input)) as NonNullable<
      RepairRuntime['pay']
    >['query'],
    run: runVia('pay.run') as NonNullable<RepairRuntime['pay']>['run'],
    hasPermission: (permission) => granted.has(permission),
    colleagueHasPermission: (colleague, permission) =>
      deps.session.colleaguePermissions[colleague]?.includes(permission) ?? false,
    limitOf,
    newId,
    staff: () => call('pay.staff'),
    formerStaff: () => call('pay.formerStaff'),
    elsewhereDays: (month) => call('pay.elsewhereDays', month),
    own: (at) => call('pay.own', at),
  };

  // Price categories: the same person, permissions and change feed.
  const sales: NonNullable<RepairRuntime['sales']> = {
    userId,
    query: ((name: string, input: unknown) => call('sales.query', name, input)) as NonNullable<
      RepairRuntime['sales']
    >['query'],
    run: runVia('sales.run') as NonNullable<RepairRuntime['sales']>['run'],
    hasPermission: (permission) => granted.has(permission),
    colleagueHasPermission: (colleague, permission) =>
      deps.session.colleaguePermissions[colleague]?.includes(permission) ?? false,
    limitOf,
    newId,
    readOrder: (order) => call('sales.readOrder', order),
  };

  const runtime: RepairRuntime = {
    userId,
    query,
    run: runVia('repair.run') as RepairRuntime['run'],
    hasPermission: (permission) => granted.has(permission),
    colleagueHasPermission: (colleague, permission) =>
      deps.session.colleaguePermissions[colleague]?.includes(permission) ?? false,
    limitOf,
    newId,
    // The ledger's port: the same person, permissions and change feed as the repair screens.
    money: {
      userId,
      query: ((name: string, input: unknown) =>
        call('money.query', name, input)) as RepairRuntime['money']['query'],
      run: runVia('money.run') as RepairRuntime['money']['run'],
      hasPermission: (permission) => granted.has(permission),
      colleagueHasPermission: (colleague, permission) =>
        deps.session.colleaguePermissions[colleague]?.includes(permission) ?? false,
      limitOf,
      newId,
      stores: () => call('money.stores'),
      booksOpenFrom: () => call('money.booksOpenFrom'),
      roles: () => call('money.roles'),
      readReceipt: (mediaId, categories) => call('money.readReceipt', mediaId, categories),
      checkSpend,
      lateDevices: () => call('money.lateDevices'),
      statementElsewhere: (ask) => call('money.statementElsewhere', ask),
      drawerChoice: createDrawerChoice({
        read: () => call('money.drawer.read'),
        write: (drawer) => call('money.drawer.write', drawer),
      }),
      statementQris: {
        read: () => call('money.statementQris.read'),
        write: (paidInto) => call('money.statementQris.write', paidInto),
      },
      // QRIS through Xendit, made by the core like the staff calls; errors come back as QrisError.
      qris: {
        connections: () => call('money.qris.connections'),
        // An owner's change to the account: on this shared PC the server takes it only with the
        // approval PIN, so a refusal for want of it asks and sends it once more.
        connect: (accountId, secretKey) =>
          retryAfterDecision(() => call('money.qris.connect', accountId, secretKey), ask),
        disconnect: (accountId) =>
          retryAfterDecision(() => call('money.qris.disconnect', accountId), ask),
        createCharge: (body) => call('money.qris.createCharge', body),
        charge: (id) => call('money.qris.charge', id),
        openCharges: (documentId) => call('money.qris.openCharges', documentId),
        cancel: (id) => call('money.qris.cancel', id),
        simulate: (id) => retryAfterDecision(() => call('money.qris.simulate', id), ask),
      },
    },
    approvals: {
      userId,
      query: ((name: string, input: unknown) =>
        call('approvals.query', name, input)) as RepairRuntime['approvals']['query'],
      run: runVia('approvals.run') as RepairRuntime['approvals']['run'],
      hasPermission: (permission) => granted.has(permission),
      colleagueHasPermission: (colleague, permission) =>
        deps.session.colleaguePermissions[colleague]?.includes(permission) ?? false,
      limitOf,
      newId,
    },
    conflicts: {
      userId,
      query: ((name: string, input: unknown) =>
        call('conflicts.query', name, input)) as NonNullable<RepairRuntime['conflicts']>['query'],
      run: runVia('conflicts.run') as NonNullable<RepairRuntime['conflicts']>['run'],
      hasPermission: (permission) => granted.has(permission),
      colleagueHasPermission: (colleague, permission) =>
        deps.session.colleaguePermissions[colleague]?.includes(permission) ?? false,
      limitOf,
      newId,
    },
    searchWords: {
      userId,
      query: ((name: string, input: unknown) =>
        call('searchWords.query', name, input)) as RepairRuntime['searchWords']['query'],
      run: runVia('searchWords.run') as RepairRuntime['searchWords']['run'],
      hasPermission: (permission) => granted.has(permission),
      colleagueHasPermission: (colleague, permission) =>
        deps.session.colleaguePermissions[colleague]?.includes(permission) ?? false,
      limitOf,
      newId,
      subscribe: (listener) => client.on(CORE_EVENTS.repairChanged, listener),
    },
    subscribe: (listener) => client.on(CORE_EVENTS.repairChanged, listener),
    inventory,
    purchasing,
    pay,
    sales,
    ticketSyncStatuses: (ticketIds) => call('repair.ticketSyncStatuses', ticketIds),
    technicians: () => call('repair.technicians'),
    visiting: deps.visiting,
    readPriceList: (mediaId) => call('repair.readPriceList', mediaId),
    automaticStatus: () => call('repair.automaticStatus'),
    refused: (opId) => call('repair.refused', opId),
    customerReplies: (ticketId) => call('repair.customerReplies', ticketId),
    // Linking the store's number is an owner's decision, as connecting an account above.
    whatsAppNumber: {
      read: () => call('repair.number.read'),
      begin: (phone, personal) =>
        retryAfterDecision(() => call('repair.number.begin', phone, personal), ask),
      saveKey: (id, key) => retryAfterDecision(() => call('repair.number.saveKey', id, key), ask),
      unlink: (id) => retryAfterDecision(() => call('repair.number.unlink', id), ask),
    },
    checkHandoverPhoto: (ticketId, mediaId) => call('repair.checkHandoverPhoto', ticketId, mediaId),
    loadThumbnail: (ref) => call('repair.loadThumbnail', ref),
    // A PC has no text reader of its own: the server reads the KTP, from a picture made small here.
    async readKtp(photo) {
      const file = await runtime.loadThumbnail(capturedThumbnailRef(photo));
      if (file.kind !== 'ready') return { kind: 'unavailable' };
      const image = await smallPicture(file.uri, KTP_IMAGE_MAX_BYTES);
      return call('sales.readKtp', { mimeType: 'image/jpeg', image });
    },
    loadModelPhoto: (photo) => call('repair.loadModelPhoto', photo),
    statusSite: deps.statusSite,
    ...capture,
    // A picture from this PC's files, such as the store's logo.
    async pickPhoto() {
      const photo = await pickPhotoFile();
      if (photo === null) return null;
      return keepPicture(client, userId, photo);
    },
    pickPhotos: async () => (await pickPhotoFiles()).map((file) => () => keepPhoto(file)),
    keepPhoto,
    videoKept: (ref) => call<boolean>('media.hasLocal', ref.mediaId),
    printing,
    saveFile: saveAsDownload,
    diagnostics: consoleDiagnostics,
  };
  return runtime;
}
