// A few days of staff chat for the Tanya AI eval and its tests, written as people in the stores
// write: short forms, slang, slips, and most of it about nothing asked.
import type { TenantDb } from '@bolusi/db-server';
import {
  CHAT_LEVEL,
  directConversationId,
  storeConversationId,
  type ChatChange,
} from '@bolusi/schemas';

import { syncChat } from '../src/chat/service.js';
import { uuidv7 } from '../src/uuidv7.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface ChatPeople {
  readonly tenantId: string;
  readonly owner: string;
  /** Manajer of the first store. */
  readonly manager: string;
  /** Two technicians of the first store, and one of the second. */
  readonly andi: string;
  readonly beni: string;
  readonly citra: string;
  readonly stores: readonly [string, string];
  readonly now: number;
}

type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Writes the chats through the app's own rules, and names what tests go back to. */
export async function seedChats(
  run: <T>(work: (db: TenantDb) => Promise<T>) => Promise<T>,
  at: ChatPeople,
) {
  const { owner, manager, andi, beni, citra, now } = at;
  const [sorong, sentani] = at.stores.map(storeConversationId) as [string, string];
  /** Store time `hour`.`minute` of the day `back` days ago. */
  const when = (back: number, hour: number, minute = 0): number =>
    Math.floor((now + 9 * HOUR_MS) / DAY_MS) * DAY_MS -
    9 * HOUR_MS -
    back * DAY_MS +
    hour * HOUR_MS +
    minute * 60_000;
  const send = async (
    userId: string,
    changes: readonly Without<ChatChange, 'changeId'>[],
    clock = now,
  ): Promise<void> => {
    const answer = await run((db) =>
      syncChat(
        db,
        { tenantId: at.tenantId, userId, deviceId: null },
        {
          cursor: 0,
          want: [],
          changes: changes.map((one) => ({ ...one, changeId: uuidv7(clock) }) as ChatChange),
        },
        clock,
        CHAT_LEVEL,
      ),
    );
    const refused = answer.results.find((one) => one.status !== 'ok');
    if (refused !== undefined) throw new Error(JSON.stringify(refused));
  };
  const say = async (
    conversationId: string,
    userId: string,
    sentAt: number,
    body: string,
    announcement = false,
  ): Promise<string> => {
    const messageId = uuidv7(sentAt);
    await send(
      userId,
      [
        {
          type: 'message.send',
          messageId,
          conversationId,
          body,
          media: [],
          card: null,
          location: null,
          replyTo: null,
          mentions: [],
          announcement,
          forwardOf: null,
          sentAt,
        },
      ],
      sentAt,
    );
    return messageId;
  };

  const belanja = uuidv7(when(6, 8));
  await send(owner, [
    {
      type: 'group.create',
      conversationId: belanja,
      title: 'Belanja Barang',
      memberIds: [manager, citra],
    },
  ]);
  await send(andi, [{ type: 'direct.open', peerId: beni }]);
  const pair = directConversationId(andi, beni);

  await say(sorong, manager, when(5, 8, 2), 'Selamat pagi semua, jangan lupa absen ya');
  await say(sorong, andi, when(5, 8, 10), 'pagi pak');
  await say(sorong, beni, when(5, 9, 41), 'lampu depan mati lagi, udah sy lapor pln');
  await say(sorong, andi, when(4, 10, 15), 'layar a15 yg baru dtg kemarin 2 biji cacat, ada garis');
  await say(sorong, manager, when(4, 10, 20), 'Pisahkan dulu, jangan dipasang. Foto ya');
  await say(sorong, andi, when(4, 10, 32), 'siap pak');
  await say(sorong, beni, when(3, 13, 5), 'bpk Yakobus dtg marah2 hpnya blm jadi, sy bilang besok');
  await say(
    sorong,
    manager,
    when(3, 13, 9),
    'Kasih gratis tempered glass saja kalau besok selesai',
  );
  await say(sorong, beni, when(2, 16, 30), 'hp bpk yakobus udah diambil, sy kasih tg gratis');
  await say(belanja, owner, when(3, 9), 'Baterai iPhone 11 di Sumber Jaya sekarang berapa?');
  await say(belanja, manager, when(3, 9, 30), 'naik jadi 105 rb bos, papua cellular masih 95');
  await say(belanja, owner, when(3, 9, 34), 'Kalau begitu ambil di Papua Cellular saja, 20 biji');
  await say(belanja, citra, when(3, 11), 'sentani jg butuh 5 ya');
  await say(belanja, manager, when(3, 11, 12), 'ok 25 total, sy pesan sore ini');
  const slip = await say(
    pair,
    andi,
    when(2, 12, 40),
    'ben sy pinjam 50rb dari laci tadi, bsk sy ganti',
  );
  await say(pair, beni, when(2, 12, 44), 'jgn lah di, minta kasbon aja ke pak marten');
  await say(pair, andi, when(2, 12, 45), 'iya deh nanti sy bilang');
  await say(
    sentani,
    citra,
    when(1, 15),
    'internet sentani putus dari siang, transaksi pake offline dulu',
  );
  await say(sentani, owner, when(1, 15, 20), 'Teknisi Indihome sudah dihubungi?');
  await say(sentani, citra, when(1, 15, 26), 'sudah, katanya datang besok jam 10');
  const libur = await say(
    sorong,
    manager,
    when(1, 17),
    'Toko tutup tanggal 25 dan 26 Desember. Tanggal 27 buka seperti biasa jam 9.',
    true,
  );
  const etalase = await say(
    sorong,
    manager,
    when(1, 17, 10),
    'Bersihkan etalase depan dan rapikan casing',
  );
  await send(manager, [
    {
      type: 'task.set',
      messageId: etalase,
      assigneeId: beni,
      dueDay: new Date(when(-1, 9)).toISOString().slice(0, 10),
    },
  ]);
  const lapor = await say(sorong, manager, when(4, 17), 'Hitung ulang stok casing iPhone');
  await send(manager, [
    {
      type: 'task.set',
      messageId: lapor,
      assigneeId: andi,
      dueDay: new Date(when(1, 9)).toISOString().slice(0, 10),
    },
  ]);
  await say(sorong, andi, when(0, 9, 5), 'pak sy ijin telat, ban bocor di jln');
  await say(sorong, manager, when(0, 9, 8), 'Ya, hati-hati');
  return { sorong, sentani, belanja, pair, messages: { slip, libur, etalase, lapor } };
}
