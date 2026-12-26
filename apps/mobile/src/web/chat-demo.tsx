/**
 * Chat in the visual harness: the real screens over a technician's made-up conversations. What is
 * written here stays waiting, as it would with no connection.
 */
import {
  DEMO_CHAT_CARDS,
  DEMO_CHAT_DIRECT,
  DEMO_CHAT_GROUP,
  DEMO_CHAT_LEFT,
  DEMO_CHAT_ME,
  DEMO_CHAT_STORE,
  createDemoChatController,
  demoChatPhoto,
  demoChatState,
} from '@bolusi/device/models/chat/demo';
import { t } from '@bolusi/i18n';
import { demoMedia, demoVideo, placeholderUri } from '@bolusi/modules/repair/demo';
import { createDemoVoiceRecorder } from '@bolusi/device/models/assistant/demo';
import {
  createSilentVoiceDeck,
  voicePlaybackOf,
  type SearchHit,
  type StaffChatCards,
  type StaffChatFiles,
  type StaffChatPhotos,
  type StaffChatVideos,
  type ChatPhotoParts,
} from '@bolusi/modules/screen-kit';
import { createAskPhotoReader } from '@bolusi/device/media/ask-photo';
import { AvatarButton } from '@bolusi/ui';
import { useState } from 'react';

import { ChatHome, type ChatView } from '../screens/chat/ChatHome.js';
import { copyText } from '../screens/chat/copy-text.js';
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
      ref.mediaId === demoChatPhoto(7).mediaId
        ? { kind: 'unavailable' }
        : { kind: 'ready', uri: placeholderUri(ref.mediaId) },
    ),
  share: () => Promise.resolve('done'),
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

/** A file chooser that hands over a made-up PDF at once, and an opener that opens nothing. */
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
  open: () => Promise.resolve('opened'),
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

const demoRecorder = createDemoVoiceRecorder();

/** A microphone that hears a made-up voice, and a player that only counts the seconds. */
export const DEMO_CHAT_VOICES: ChatVoices = {
  useRecorder: () => demoRecorder,
  keep: () => {
    const { mediaId, sha256 } = demoMedia();
    return Promise.resolve({ mediaId, sha256, mime: 'audio/webm', sizeBytes: 14_000 });
  },
  load: (ref) => Promise.resolve({ kind: 'ready', uri: `demo-voice:${ref.mediaId}` }),
  usePlayback: voicePlaybackOf(createSilentVoiceDeck(7_000)),
};

/** The same chats under the whole app's tabs. */
export function createDemoShellChat(): ReturnType<typeof createDemoChatController> {
  return createDemoChatController(demoChatState(NOW), () => NOW);
}

export function ChatDemo({ state }: { readonly state: ChatDemoState }): React.JSX.Element {
  const [controller] = useState(() =>
    createDemoChatController(demoChatState(NOW, state === 'empty' ? 'none' : 'some'), () => NOW),
  );
  return (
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
      initialView={VIEWS[state]}
    />
  );
}
