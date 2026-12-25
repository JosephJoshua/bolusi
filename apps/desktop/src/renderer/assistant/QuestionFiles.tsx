// The PDF, Excel and CSV files of a question to Tanya AI on the PC: waiting over the field and beside
// the question; and what goes with a question as a whole, where it comes from and why some cannot.
import {
  ASSISTANT_QUESTION_MAX,
  assistantFailure,
  fileDetail,
} from '@bolusi/device/models/assistant/model';
import { t } from '@bolusi/i18n';
import type {
  ChatFiles,
  ChatPhotos,
  ChatPhotoSource,
  PickedFile,
  QuestionFile,
} from '@bolusi/modules/screen-kit';
import { Warned } from '@bolusi/modules/screen-kit/desktop/draft-card';
import { ASK_ATTACHED_MAX, ASK_FILE_MAX_BYTES } from '@bolusi/schemas';
import { IconButton, Menu, Spinner } from '@bolusi/ui-web';
import {
  Camera,
  FileText,
  ImagePlus,
  Paperclip,
  Sheet as SheetIcon,
  X,
  type LucideIcon,
} from 'lucide-react';

const TEST_ID = 'desktop.assistant';

function FileWords({ file }: { readonly file: QuestionFile }): React.JSX.Element {
  const Face = file.kind === 'pdf' ? FileText : SheetIcon;
  return (
    <>
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-alt text-primary">
        <Face size={16} aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-semibold wrap-anywhere text-text">{file.name}</span>
        <span className="text-small text-text-muted">{fileDetail(file)}</span>
      </span>
    </>
  );
}

const CARD =
  'flex max-w-sm min-w-0 items-center gap-3 rounded-md border border-border py-2 pr-3 pl-2';

/** The files going with the next question, each with a way to leave it out. */
export function StagedFiles({ files }: { readonly files: ChatFiles }): React.JSX.Element | null {
  if (files.staged.length === 0 && !files.reading) return null;
  return (
    <ul className="flex flex-wrap gap-2" data-testid={`${TEST_ID}.stagedFiles`}>
      {files.staged.map((file) => (
        <li key={file.key} className={CARD}>
          <FileWords file={file} />
          <IconButton
            icon={X}
            size="sm"
            label={`${t('auth.assistant.file.remove')}: ${file.name}`}
            onClick={() => files.remove(file.key)}
            data-testid={`${TEST_ID}.stagedFile.remove`}
          />
        </li>
      ))}
      {files.reading ? (
        <li className={`${CARD} text-small text-text-muted`} role="status">
          <Spinner size={16} />
          {t('auth.assistant.file.reading')}
        </li>
      ) : null}
    </ul>
  );
}

/** Why the last photo or file is not there, and that no more fit. */
export function StagedNotes({
  photos,
  files,
  full,
  long,
}: {
  readonly photos: ChatPhotos;
  readonly files: ChatFiles;
  readonly full: boolean;
  readonly long: boolean;
}): React.JSX.Element | null {
  const trouble = photos.failed
    ? t('auth.chat.photo.failed')
    : files.trouble === null
      ? null
      : assistantFailure(`file.${files.trouble}`);
  if (trouble !== null) {
    return (
      <p className="text-small text-danger" role="status" data-testid={`${TEST_ID}.staged.failed`}>
        {trouble}
      </p>
    );
  }
  if (long) {
    return (
      <div role="status" data-testid={`${TEST_ID}.question.long`}>
        <Warned said={t('auth.assistant.questionLong', { count: ASSISTANT_QUESTION_MAX })} />
      </div>
    );
  }
  return full ? (
    <p className="text-small text-text-muted">
      {t('auth.assistant.photo.most', { count: ASK_ATTACHED_MAX })}
    </p>
  ) : null;
}

/** A question's files over its words: they stand for what was sent. */
export function AskedFiles({
  files,
}: {
  readonly files: readonly QuestionFile[];
}): React.JSX.Element | null {
  if (files.length === 0) return null;
  return (
    <ul
      className="flex max-w-[85%] flex-col items-end gap-1 self-end"
      data-testid={`${TEST_ID}.askedFiles`}
    >
      {files.map((file) => (
        <li key={file.key} className={CARD}>
          <FileWords file={file} />
        </li>
      ))}
    </ul>
  );
}

type Source = ChatPhotoSource | 'document';

const SOURCE: Record<Source, { icon: LucideIcon; label: () => string }> = {
  camera: { icon: Camera, label: () => t('auth.chat.photo.camera') },
  file: { icon: ImagePlus, label: () => t('auth.chat.photo.computer') },
  document: { icon: FileText, label: () => t('auth.assistant.file.pick') },
};

/** The button before the field that adds a photo or a file; null where none can be added now. */
export function Attach({
  photos,
  files,
  onAdded,
}: {
  readonly photos: ChatPhotos;
  readonly files: ChatFiles;
  /** Back to the field, to say what is asked of it. */
  readonly onAdded: () => void;
}): React.JSX.Element | null {
  const sources: readonly Source[] = [
    ...photos.sources,
    ...(files.add === undefined ? [] : (['document'] as const)),
  ];
  const [only, ...others] = sources;
  if (only === undefined) return null;
  const add = (source: Source): void => {
    if (source === 'document') files.add?.();
    else photos.add(source);
    onAdded();
  };
  const documents = files.add !== undefined;
  const label = t(documents ? 'auth.assistant.file.add' : 'auth.chat.photo.add');
  const button = (
    <IconButton
      icon={documents ? Paperclip : ImagePlus}
      label={label}
      {...(others.length === 0 ? { onClick: () => add(only) } : {})}
      data-testid={`${TEST_ID}.photo.add`}
    />
  );
  return others.length === 0 ? (
    button
  ) : (
    <Menu
      align="start"
      trigger={button}
      items={sources.map((source) => ({
        key: source,
        label: SOURCE[source].label(),
        icon: SOURCE[source].icon,
        onSelect: () => add(source),
      }))}
    />
  );
}

const readFile = async (file: File): Promise<PickedFile> => ({
  name: file.name,
  bytes: file.size > ASK_FILE_MAX_BYTES ? null : new Uint8Array(await file.arrayBuffer()),
});

/** A PDF, Excel or CSV file chosen from this PC; null when the chooser is closed. */
export function pickQuestionFile(): Promise<PickedFile | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,.xlsx,.xlsm,.xls,.csv,.tsv,application/pdf,text/csv';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file === undefined) resolve(null);
      else readFile(file).then(resolve, reject);
    });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** Takes in what was pasted or dropped, pictures and files alike; false when none of it was. */
export function takeIn(list: FileList, photos: ChatPhotos, files: ChatFiles): boolean {
  let taken = false;
  for (const file of list) {
    const picture = file.type.startsWith('image/');
    if (picture ? photos.paste(file) : files.bring(() => readFile(file))) taken = true;
  }
  return taken;
}
