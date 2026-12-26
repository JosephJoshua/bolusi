// The PDF, Excel and CSV files sent with a question to Tanya AI (docs/ai.md, "Files in a question").
// A file is read from this device and sent inside the question, whole; what it holds is read on the
// server. What plainly cannot be read there is said here, before it is sent.
import { bytesToBase64 } from '@bolusi/core';
import {
  ASK_FILE_MAX_BYTES,
  ASK_FILE_NAME_MAX,
  type AskFile,
  type AskFileTrouble,
  type AskedFile,
} from '@bolusi/schemas';
import { useCallback, useMemo, useRef, useState } from 'react';

import { useLive } from './charts.js';
import { useLeftAs } from './left-as.js';

/** A file the person chose; `bytes` null when it is larger than a question carries. */
export interface PickedFile {
  readonly name: string;
  readonly bytes: Uint8Array | null;
}

/** A file of a question, in this conversation or one opened again. */
export interface QuestionFile extends Omit<AskedFile, 'id'> {
  readonly key: string;
  /** The file itself; null for one opened again, which only stands for it. */
  readonly sent: AskFile | null;
}

/** The files waiting to go with the next question. */
export interface ChatFiles {
  readonly staged: readonly QuestionFile[];
  /** Chooses one with the device's own chooser; undefined where none can be added now. */
  readonly add: (() => void) | undefined;
  /** Takes in one dropped or pasted; false where there is no room for it. */
  readonly bring: (read: () => Promise<PickedFile>) => boolean;
  readonly remove: (key: string) => void;
  /** One is being taken in: the question waits for it. */
  readonly reading: boolean;
  /** Why the last one cannot be sent: said by the field until the next try. */
  readonly trouble: AskFileTrouble | null;
  readonly clear: () => void;
}

const starts = (bytes: Uint8Array, ...first: readonly number[]): boolean =>
  first.every((byte, i) => bytes[i] === byte);

/** What a file is by its bytes, or by its name for plain text; null for a kind that is not read. */
function kindOf(name: string, bytes: Uint8Array): AskedFile['kind'] | null {
  if (starts(bytes, 0x25, 0x50, 0x44, 0x46)) return 'pdf';
  // An Excel workbook is a zip, an old one an OLE file.
  if (starts(bytes, 0x50, 0x4b) || starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    return /\.(?:docx?|pptx?|zip)$/i.test(name) ? null : 'sheet';
  }
  return /\.(?:csv|tsv|txt)$/i.test(name) ? 'sheet' : null;
}

/** The end of a long name says what it is. */
function shortName(name: string): string {
  const plain = name.trim();
  if (plain.length <= ASK_FILE_NAME_MAX) return plain === '' ? 'PDF' : plain;
  const end = /\.\w{1,5}$/.exec(plain)?.[0] ?? '';
  return `${plain.slice(0, ASK_FILE_NAME_MAX - end.length - 1)}…${end}`;
}

export interface HeldFiles extends Omit<ChatFiles, 'add' | 'bring'> {
  /** Those staged and on their way. */
  readonly held: number;
  /** False where there is no room for one more. */
  readonly take: (read: () => Promise<PickedFile | null>) => boolean;
}

/** The places a question has for photos and files together, counted as they are taken. */
export interface Places {
  /** Takes one; false when the question holds the most. */
  readonly take: () => boolean;
  readonly give: (count: number) => void;
}

export function usePlaces(most: number): Places {
  const taken = useRef(0);
  const take = useCallback(() => {
    if (taken.current >= most) return false;
    taken.current += 1;
    return true;
  }, [most]);
  const give = useCallback((count: number) => {
    taken.current -= count;
  }, []);
  return useMemo(() => ({ take, give }), [give, take]);
}

/** One kind's share of the places: what it holds or is taking in. */
export function useShare(places: Places): Places & { readonly clear: () => void } {
  const mine = useRef(0);
  const take = useCallback(() => {
    if (!places.take()) return false;
    mine.current += 1;
    return true;
  }, [places]);
  const give = useCallback(
    (count: number) => {
      mine.current -= count;
      places.give(count);
    },
    [places],
  );
  const clear = useCallback(() => give(mine.current), [give]);
  return useMemo(() => ({ take, give, clear }), [clear, give, take]);
}

/**
 * What is staged for the next question, there again when the person comes back from another screen
 * as their half-typed words are; what was kept takes its places first.
 */
export function useStaged<T>(
  key: string,
  share: Pick<Places, 'take'>,
): readonly [readonly T[], (change: (was: readonly T[]) => readonly T[]) => void] {
  const [staged, setKept] = useLeftAs<readonly T[]>(key, []);
  const now = useRef(staged);
  const placed = useRef(false);
  if (!placed.current) {
    placed.current = true;
    staged.forEach(() => share.take());
  }
  const setStaged = useCallback(
    (change: (was: readonly T[]) => readonly T[]) => {
      now.current = change(now.current);
      setKept(now.current);
    },
    [setKept],
  );
  return [staged, setStaged];
}

/** Told apart from every file staged since the app opened, those left waiting too. */
let filesStaged = 0;

export function useHeldFiles(places: Places): HeldFiles {
  const share = useShare(places);
  const [staged, setStaged] = useStaged<QuestionFile>('assistant.files', share);
  const [coming, setComing] = useState(0);
  const [trouble, setTrouble] = useState<AskFileTrouble | null>(null);
  const live = useLive();
  // Bumped when they are cleared: one still being read then belongs to no question.
  const generation = useRef(0);
  // As they stand now, for two brought at once.
  const sizes = useRef(new Map(staged.map((file) => [file.key, file.sizeBytes])));

  const take = useCallback(
    (read: () => Promise<PickedFile | null>) => {
      if (!share.take()) return false;
      const asked = generation.current;
      const current = () => live.current && generation.current === asked;
      setTrouble(null);
      setComing((was) => was + 1);
      let kept = false;
      void read()
        .then((picked) => {
          if (picked === null || !current()) return;
          const { bytes } = picked;
          const already = [...sizes.current.values()].reduce((sum, one) => sum + one, 0);
          if (bytes === null || already + bytes.length > ASK_FILE_MAX_BYTES) {
            setTrouble('tooLarge');
            return;
          }
          if (bytes.length === 0) {
            setTrouble('empty');
            return;
          }
          const kind = kindOf(picked.name, bytes);
          if (kind === null) {
            setTrouble('unreadable');
            return;
          }
          filesStaged += 1;
          const key = `file:${String(filesStaged)}`;
          const name = shortName(picked.name);
          sizes.current.set(key, bytes.length);
          const file: QuestionFile = {
            key,
            name,
            kind,
            sizeBytes: bytes.length,
            sent: { name, data: bytesToBase64(bytes) },
          };
          kept = true;
          setStaged((was) => [...was, file]);
        })
        .catch(() => {
          if (current()) setTrouble('unreadable');
        })
        .finally(() => {
          if (!current()) return;
          setComing((was) => was - 1);
          if (!kept) share.give(1);
        });
      return true;
    },
    [live, setStaged, share],
  );
  const remove = useCallback(
    (key: string) => {
      if (sizes.current.delete(key)) share.give(1);
      setTrouble(null);
      setStaged((was) => was.filter((file) => file.key !== key));
    },
    [setStaged, share],
  );
  const clear = useCallback(() => {
    generation.current += 1;
    share.clear();
    sizes.current.clear();
    setStaged(() => []);
    setComing(0);
    setTrouble(null);
  }, [setStaged, share]);
  return {
    staged,
    held: staged.length + coming,
    take,
    remove,
    reading: coming > 0,
    trouble,
    clear,
  };
}

/** The files of a question opened again: they stand for what was sent. */
export const keptFiles = (files: readonly AskedFile[]): readonly QuestionFile[] =>
  files.map(({ id, ...file }) => ({ ...file, key: id, sent: null }));
