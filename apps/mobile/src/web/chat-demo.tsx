/**
 * Chat in the visual harness: the real screens over a technician's made-up conversations. What is
 * written here stays waiting, as it would with no connection.
 */
import {
  DEMO_CHAT_ANI,
  DEMO_CHAT_CARDS,
  DEMO_CHAT_DIRECT,
  DEMO_CHAT_GROUP,
  DEMO_CHAT_JOSEPH,
  DEMO_CHAT_LEFT,
  DEMO_CHAT_ME,
  DEMO_CHAT_STORE,
  createDemoChatController,
  demoChatPhoto,
  demoChatState,
} from '@bolusi/device/models/chat/demo';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { t } from '@bolusi/i18n';
import { demoMedia, demoVideo, placeholderUri } from '@bolusi/modules/repair/demo';
import { createDemoVoiceRecorder } from '@bolusi/device/models/assistant/demo';
import {
  PersonPhotos,
  createSilentVoiceDeck,
  createVoiceTuning,
  voicePlaybackOf,
  type PersonPhotoControls,
  type SearchHit,
  type LocationAccess,
  type StaffChatCards,
  type StaffChatFiles,
  type StaffChatPhotos,
  type StaffChatVideos,
  type ChatPhotoParts,
} from '@bolusi/modules/screen-kit';
import { createDemoPersonPhotos } from '@bolusi/device/models/person-photos-demo';
import { createAskPhotoReader } from '@bolusi/device/media/ask-photo';
import { AvatarButton } from '@bolusi/ui';
import { useState } from 'react';

import { ChatHome, type ChatView } from '../screens/chat/ChatHome.js';
import { ShareInSheet } from '../screens/chat/ShareInSheet.js';
import type { SharedIn, ShareKeeper, ShareReader } from '../share-in/share-in.js';
import { copyText } from '../screens/chat/copy-text.js';
import type { PersonPhotoPicker } from '../media/person-photo-picker.js';
import type { ChatVoices } from '../screens/chat/voice.js';

/** 14.30 at the stores (WIT) on 16 December 2026. */
const NOW = Date.UTC(2026, 11, 16, 5, 30);

const VIEWS = {
  ready: { kind: 'inbox' },
  empty: { kind: 'inbox' },
  offline: { kind: 'inbox' },
  direct: { kind: 'room', id: DEMO_CHAT_DIRECT },
  store: { kind: 'room', id: DEMO_CHAT_STORE },
  group: { kind: 'room', id: DEMO_CHAT_GROUP },
  left: { kind: 'room', id: DEMO_CHAT_LEFT },
  pick: { kind: 'pick' },
  'new-group': { kind: 'group' },
  info: { kind: 'info', id: DEMO_CHAT_GROUP },
  shared: { kind: 'inbox' },
  'shared-refused': { kind: 'inbox' },
  // Something of it goes and something does not; and one that is never done being read.
  'shared-some': { kind: 'inbox' },
  'shared-loading': { kind: 'inbox' },
  // More messages than can be ticked together.
  many: { kind: 'room', id: DEMO_CHAT_GROUP },
} as const satisfies Record<string, ChatView>;

export type ChatDemoState = keyof typeof VIEWS;
export const CHAT_DEMO_STATES = Object.keys(VIEWS) as readonly ChatDemoState[];

/** A camera and a gallery that hand over a made-up photo at once, drawn as a stand-in. */
export const DEMO_CHAT_PHOTOS: StaffChatPhotos = {
  capture: () => Promise.resolve({ mediaRef: demoMedia() }),
  pick: () => Promise.resolve({ mediaRef: demoMedia() }),
  // Three picked together, as many as there is room for.
  pickMany: (most) =>
    Promise.resolve(
      Array.from(
        { length: Math.min(3, most) },
        () => () => Promise.resolve({ mediaRef: demoMedia() }),
      ),
    ),
  // One is still on its way from its sender's phone.
  load: (ref) =>
    Promise.resolve(
      [7, 8, 9].some((n) => ref.mediaId === demoChatPhoto(n).mediaId)
        ? { kind: 'unavailable' }
        : { kind: 'ready', uri: placeholderUri(ref.mediaId) },
    ),
};

/** A picture as a JPEG in base64, as reading a photo's file gives it. */
export async function demoJpeg(uri: string): Promise<string> {
  const picture = new Image();
  picture.src = uri;
  await picture.decode();
  const canvas = document.createElement('canvas');
  canvas.width = picture.naturalWidth;
  canvas.height = picture.naturalHeight;
  canvas.getContext('2d')?.drawImage(picture, 0, 0);
  const data = canvas.toDataURL('image/jpeg', 0.8);
  return data.slice(data.indexOf(',') + 1);
}

/** What the harness's address asks of a stand-in (`?place=denied`), null when nothing. */
const demoAsked = (what: string): string | null =>
  typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(what);

/**
 * Profile photos in the demo: a few colleagues have one, the rest are initials. With
 * `?photo=offline` a new one does not reach the server.
 */
export const demoPersonPhotos = (userId: string): PersonPhotoControls => {
  const photos = createDemoPersonPhotos(userId, [
    DEMO_CHAT_ANI,
    DEMO_CHAT_JOSEPH,
    'u-siti',
    'u-maria',
  ]);
  return demoAsked('photo') === 'offline'
    ? { ...photos, setOwn: () => Promise.resolve('offline') }
    : photos;
};
/** A camera that is blocked, and a gallery that hands over a made-up picture at once. */
export const DEMO_PHOTO_PICKER: PersonPhotoPicker = {
  camera: () => Promise.resolve('noCamera'),
  gallery: async () => ({ jpeg: await demoJpeg(placeholderUri('own-photo')) }),
};

/** A supplier's nota, as the demo's camera sees it for Tanya AI. */
const NOTA_LINES = [
  ['5  LCD Samsung A14', '950.000'],
  ['3  Baterai Vivo Y12', '300.000'],
] as const;
const loadNota: StaffChatPhotos['load'] = () =>
  Promise.resolve({
    kind: 'ready',
    uri: `data:image/svg+xml;utf8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#8a7a66"/><g transform="rotate(-2 300 400)"><rect x="50" y="50" width="500" height="700" fill="#f7f4ec"/><g font-family="monospace" font-size="24" fill="#2f3136"><text x="300" y="120" text-anchor="middle" font-size="30" font-weight="bold">Sumber Jaya Sparepart</text><text x="80" y="180">28 November 2026</text>${NOTA_LINES.map(
        ([name, price], i) =>
          `<text x="80" y="${String(260 + i * 48)}">${name}</text><text x="520" y="${String(260 + i * 48)}" text-anchor="end">${price}</text>`,
      ).join(
        '',
      )}<line x1="80" y1="350" x2="520" y2="350" stroke="#2f3136" stroke-dasharray="8 8"/><g font-size="28" font-weight="bold"><text x="80" y="400">TOTAL</text><text x="520" y="400" text-anchor="end">1.250.000</text></g></g></g></svg>`,
    )}`,
  });

let demoFiles = 0;
/** A supplier's price list chosen on the phone: an Excel workbook by its first bytes. */
const demoFile: ChatPhotoParts['pickFile'] = () => {
  const bytes = new Uint8Array(84_000);
  bytes.set([0x50, 0x4b]);
  // The next one chosen is another: one that answers with a price list, then one that is locked.
  demoFiles += 1;
  const name =
    demoFiles % 2 === 1 ? 'Daftar harga LCD Desember.xlsx' : 'Daftar harga terkunci.xlsx';
  return Promise.resolve({ name, bytes });
};

/** The same camera and gallery for a question to Tanya AI. */
export const DEMO_ASK_PHOTOS: ChatPhotoParts = {
  ...DEMO_CHAT_PHOTOS,
  load: loadNota,
  read: createAskPhotoReader(loadNota, demoJpeg),
  pickFile: demoFile,
};

/** A recorder that hands over a made-up clip at once, and a player that shows nothing. */
export const DEMO_CHAT_VIDEOS: StaffChatVideos = {
  record: () => Promise.resolve({ videoRef: demoVideo(), durationMs: 12_000 }),
  play: () => undefined,
};

/**
 * Choosers that hand over a made-up PDF or clip at once; opening, saving and sharing touch nothing.
 * `?hand=failed`, `noApp` or `denied` is how each of those ends, and `?video=long` a clip that is
 * too long.
 */
export const DEMO_CHAT_FILES: StaffChatFiles = {
  pick: () => {
    const { mediaId, sha256 } = demoMedia();
    return Promise.resolve({
      kind: 'file',
      mediaId,
      sha256,
      mime: 'application/pdf',
      sizeBytes: 1_300_000,
      name: 'Nota supplier 14 Desember.pdf',
    });
  },
  pickVideo: () => {
    if (demoAsked('video') === 'long') return Promise.resolve('videoTooLong');
    const { mediaId, sha256 } = demoMedia();
    return Promise.resolve({
      kind: 'video',
      mediaId,
      sha256,
      mime: 'video/mp4',
      sizeBytes: 6_100_000,
      durationMs: 24_000,
    });
  },
  handoff: {
    steps: () => ['open', 'save', 'share'],
    run: (step, file) => {
      const ends = demoAsked('hand');
      if (ends === 'failed' || ends === 'noApp' || ends === 'denied') return Promise.resolve(ends);
      return Promise.resolve(
        step === 'open'
          ? 'opened'
          : step === 'share'
            ? 'shared'
            : file.kind === 'file'
              ? 'savedDownloads'
              : 'savedGallery',
      );
    },
  },
};

const DEMO_CARD_HITS: readonly SearchHit[] = [
  {
    ...DEMO_CHAT_CARDS.ticket,
    at: NOW,
    detail: 'Yohanis Wenda · Samsung Galaxy A14 · Baru masuk',
    facts: ['Yohanis Wenda', 'Samsung Galaxy A14', 'Baru masuk'],
  },
  { ...DEMO_CHAT_CARDS.item, at: 0, detail: 'Stok 0' },
  {
    kind: 'inventory.item',
    id: 'item-demo-lcd-a12',
    at: 0,
    title: 'LCD Samsung Galaxy A12',
    detail: 'Stok 2',
  },
  {
    ...DEMO_CHAT_CARDS.customer,
    at: NOW,
    title: 'Yance Wanggai',
    detail: '0812-4455-7781',
  },
  {
    ...DEMO_CHAT_CARDS.sale,
    at: NOW,
    detail: 'Yance Wanggai · Rp\u00A0185.000 · Hari ini',
    facts: ['Yance Wanggai', 'Rp\u00A0185.000', 'Hari ini'],
  },
  {
    ...DEMO_CHAT_CARDS.transfer,
    at: NOW,
    detail: 'Dari Gudang Jakarta · Dalam perjalanan · Kemarin',
    facts: ['Dari Gudang Jakarta', 'Dalam perjalanan', 'Kemarin'],
  },
];

/** A place of the harness: what it finds by the words typed, among the records above. */
function demoSource(key: string, title: string, kind: string) {
  return {
    key,
    title,
    find: (text: string) =>
      Promise.resolve(
        DEMO_CARD_HITS.filter(
          (hit) =>
            hit.kind === kind &&
            `${hit.title} ${hit.detail ?? ''}`.toLowerCase().includes(text.toLowerCase()),
        ),
      ),
  };
}

/** What a technician may read here, of each kind but a bill; a card opens nothing in the harness. */
export const DEMO_CHAT_CARD_KIT: StaffChatCards = {
  sources: [
    demoSource('repair.tickets', 'Servisan', 'repair.ticket'),
    demoSource('inventory.items', 'Barang', 'inventory.item'),
    demoSource('repair.customers', 'Pelanggan', 'repair.customer'),
    demoSource('sales.sales', 'Penjualan', 'sales.sale'),
    demoSource('inventory.transfers', 'Kiriman', 'inventory.transfer'),
  ],
  lookup: (card) =>
    Promise.resolve(
      DEMO_CARD_HITS.find((hit) => hit.kind === card.kind && hit.id === card.id) ?? null,
    ),
  opener: {
    kinds: [
      'repair.ticket',
      'inventory.item',
      'repair.customer',
      'sales.sale',
      'inventory.transfer',
    ],
    open: () => undefined,
  },
};

/**
 * Where the harness phone is: in the store's street, unless the address says otherwise
 * (`?place=rough`, `denied`, `off`, `none`, or `finding`, which never ends).
 */
export const DEMO_CHAT_LOCATION: LocationAccess = {
  ask: () => {
    const asked = demoPlace();
    return Promise.resolve(asked === 'denied' || asked === 'off' ? asked : 'granted');
  },
  fix: () => {
    const asked = demoPlace();
    if (asked === 'finding') return new Promise(() => undefined);
    return Promise.resolve(
      asked === 'none'
        ? null
        : { lat: -0.86291, lng: 134.06401, accuracyMeters: asked === 'rough' ? 640 : 12 },
    );
  },
};
const demoPlace = (): string | null => demoAsked('place');

/** What another app shared in: a photo, a clip and a workbook with words, or things that do not go. */
const DEMO_SHARED: Partial<Record<ChatDemoState, SharedIn>> = {
  shared: {
    id: 'demo-shared',
    text: 'https://contoh.id/harga-lcd',
    pieces: [
      { uri: 'demo:foto', name: 'IMG_2041.jpg', mime: 'image/jpeg' },
      { uri: 'demo:foto-2', name: 'IMG_2042.jpg', mime: 'image/jpeg' },
      { uri: 'demo:video', name: 'VID_2043.mp4', mime: 'video/mp4' },
      { uri: 'demo:excel', name: 'Daftar harga LCD Desember.xlsx', mime: null },
    ],
    unread: [],
    tooBig: [],
    leftOut: false,
  },
  'shared-refused': {
    id: 'demo-refused',
    text: '',
    pieces: [
      { uri: 'demo:apk', name: 'aplikasi.apk', mime: 'application/vnd.android.package-archive' },
      { uri: 'demo:long', name: 'Rekaman toko.mp4', mime: 'video/mp4' },
    ],
    unread: [],
    tooBig: [],
    leftOut: false,
  },
  'shared-some': {
    id: 'demo-some',
    text: '',
    pieces: [
      { uri: 'demo:excel', name: 'Daftar harga LCD Desember.xlsx', mime: null },
      { uri: 'demo:long', name: 'Rekaman toko.mp4', mime: 'video/mp4' },
    ],
    unread: [],
    tooBig: [],
    leftOut: false,
  },
  'shared-loading': {
    id: 'demo-loading',
    text: '',
    pieces: [{ uri: 'demo:slow', name: 'VID_2043.mp4', mime: 'video/mp4' }],
    unread: [],
    tooBig: [],
    leftOut: false,
  },
};
const DEMO_SHARE_PORT: ShareReader = {
  full: () => false,
  sizeOf: (uri) => (uri === 'demo:slow' ? new Promise(() => undefined) : Promise.resolve(84_000)),
  lengthOf: (uri) => Promise.resolve(uri === 'demo:long' ? 192_000 : 24_000),
  playable: (uri) => Promise.resolve(uri),
};
const DEMO_SHARE_KEEPER: ShareKeeper = {
  photo: () => Promise.resolve({ kind: 'image', ...demoMedia() }),
  video: ({ durationMs }) => {
    const { mediaId, sha256, sizeBytes } = demoMedia();
    return Promise.resolve({ mediaId, sha256, sizeBytes, mime: 'video/mp4', durationMs });
  },
  file: ({ mime }) => {
    const { mediaId, sha256, sizeBytes } = demoMedia();
    return Promise.resolve({ mediaId, sha256, sizeBytes, mime });
  },
};

const demoRecorder = createDemoVoiceRecorder();

/** A microphone that hears a made-up voice, and a player that only counts the seconds. */
export const DEMO_CHAT_VOICES: ChatVoices = {
  useRecorder: () => demoRecorder,
  keep: () => {
    const { mediaId, sha256 } = demoMedia();
    return Promise.resolve({ mediaId, sha256, mime: 'audio/webm', sizeBytes: 14_000 });
  },
  load: (ref) => Promise.resolve({ kind: 'ready', uri: `demo-voice:${ref.mediaId}` }),
  usePlayback: voicePlaybackOf(createSilentVoiceDeck(7_000), createVoiceTuning({ ear: true })),
};

/** The same chats under the whole app's tabs. */
export function createDemoShellChat(): ReturnType<typeof createDemoChatController> {
  return createDemoChatController(demoChatState(NOW), () => NOW);
}

/** The group with its last messages said over again under other ids, all of them read. */
function manyMessages(state: ChatState): ChatState {
  const held = state.messages.get(DEMO_CHAT_GROUP) ?? [];
  const last = held[held.length - 1];
  if (last === undefined) return state;
  const more = Array.from({ length: 24 }, (_, at) => ({
    ...last,
    id: `018f0000-0000-7000-8000-0000000090${String(at + 10)}`,
    seq: last.seq + at + 1,
    sentAt: last.sentAt + at * 60_000,
    body: `Kiriman nomor ${String(at + 1)} sudah sampai.`,
    media: [],
    file: null,
    forwarded: false,
  }));
  return { ...state, messages: new Map(state.messages).set(DEMO_CHAT_GROUP, [...held, ...more]) };
}

export function ChatDemo({ state }: { readonly state: ChatDemoState }): React.JSX.Element {
  const [controller] = useState(() =>
    createDemoChatController(
      state === 'many'
        ? manyMessages(demoChatState(NOW))
        : demoChatState(NOW, state === 'empty' ? 'none' : 'some'),
      () => NOW,
    ),
  );
  const [shared, setShared] = useState(DEMO_SHARED[state] ?? null);
  const [opened, setOpened] = useState<{ conversationId: string; nonce: number } | null>(null);
  const [photos] = useState(() => demoPersonPhotos(DEMO_CHAT_ME));
  return (
    <PersonPhotos photos={photos} mayRemove={false}>
      <ChatHome
        controller={controller}
        now={() => NOW}
        offline={state === 'offline'}
        syncChip={null}
        avatar={
          <AvatarButton
            userId={DEMO_CHAT_ME}
            initials="BS"
            accessibilityLabel={t('core.account.menu')}
            onPress={() => undefined}
          />
        }
        copyText={copyText}
        photos={DEMO_CHAT_PHOTOS}
        voices={DEMO_CHAT_VOICES}
        videos={DEMO_CHAT_VIDEOS}
        files={DEMO_CHAT_FILES}
        cards={DEMO_CHAT_CARD_KIT}
        canAnnounce
        canOversee
        location={DEMO_CHAT_LOCATION}
        open={opened}
        initialView={VIEWS[state]}
      />
      {shared === null ? null : (
        <ShareInSheet
          share={shared}
          port={DEMO_SHARE_PORT}
          chat={controller}
          keeper={DEMO_SHARE_KEEPER}
          now={() => NOW}
          onSent={(conversationId) => {
            setShared(null);
            setOpened({ conversationId, nonce: 1 });
          }}
          onClose={() => setShared(null)}
        />
      )}
    </PersonPhotos>
  );
}
