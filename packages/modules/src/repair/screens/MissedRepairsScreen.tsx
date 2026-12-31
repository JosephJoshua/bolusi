/**
 * MissedRepairsScreen: "Servisan tanpa nota" (Pengaturan, the main owner's alone): stores with fewer
 * servisan than usual, what customers and Cek HP reported with an answer for each, and the signs to
 * print for the stores' counters. Read live and never kept on the phone.
 */
import { t } from '@bolusi/i18n';
import type { LikelyServisan, MissedRepairItem } from '@bolusi/schemas';
import {
  Banner,
  Button,
  ButtonRow,
  Card,
  Chip,
  ConfirmSheet,
  EmptyState,
  Fact,
  FactGrid,
  Icon,
  InlineAction,
  ListRow,
  LoadingState,
  PhotoViewer,
  Rows,
  Section,
  Text,
  TextButton,
  color,
  radius,
  size,
  space,
  type,
} from '@bolusi/ui';
import { Image } from 'expo-image';
import { useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import type { DocumentPrinter } from '../../screen-kit/index.js';
import { openLink } from '../../screen-kit/screens/open-link.js';
import { whatsAppAppUrl, whatsAppLink, whatsAppUrl } from '../../shared/whatsapp.js';
import { tn } from '../i18n.js';
import {
  decidedText,
  fewerLines,
  likelyDay,
  missedFailureText,
  missedLists,
  missedPhone,
  missedSource,
  missedTitle,
  reportFacts,
  type MissedRepairControls,
} from '../missed-repairs.js';
import { useMissedRepairs, useReportSign, type MissedForm } from '../missed-repairs-hook.js';
import type { SignStore } from '../report-sign.js';
import { useRepairRuntime } from '../runtime.js';
import { FlowScreen, type RepairChrome } from './parts.js';

const messageLink = Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl;

export function MissedRepairsScreen({
  chrome,
  controls,
  printer,
  onClose,
  testID = 'repair.missed',
}: {
  readonly chrome: RepairChrome;
  readonly controls: MissedRepairControls;
  /** Null where this phone cannot print; no sign is offered then. */
  readonly printer: DocumentPrinter | null;
  readonly onClose: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useMissedRepairs(controls);
  const site = useRepairRuntime().statusSite;
  const [signing, setSigning] = useState<SignStore | null>(null);
  const [chatFailed, setChatFailed] = useState(false);
  const { state, photo } = form;
  if (signing !== null && printer !== null && site !== null) {
    return (
      <SignStep
        chrome={chrome}
        controls={controls}
        store={signing}
        printer={printer}
        site={site}
        onBack={() => setSigning(null)}
        testID={`${testID}.signStep`}
      />
    );
  }
  const problem = form.problem ?? (chatFailed ? tn('repair.missed.chatFailed') : null);
  const lists = state.status === 'ready' ? missedLists(state.missed) : null;
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.missed.title')}
      dirty={false}
      onBack={photo === null ? onClose : form.closePhoto}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      notice={problem}
      onClearNotice={() => {
        form.clearProblem();
        setChatFailed(false);
      }}
      overlay={
        photo === null ? null : (
          <PhotoViewer
            photos={[{ key: photo.item.id, label: missedPhone(photo.item) }]}
            initialIndex={0}
            renderImage={() =>
              photo.uri === null ? (
                <ActivityIndicator style={StyleSheet.absoluteFill} color={color.onPrimary} />
              ) : (
                <Image
                  source={{ uri: photo.uri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="contain"
                  accessibilityLabel={missedPhone(photo.item)}
                />
              )
            }
            onClose={form.closePhoto}
            labels={{
              close: t('core.action.close'),
              share: tn('repair.photo.share'),
              position: () => photo.item.storeName,
              shareFailed: tn('repair.photo.shareFailed'),
            }}
            testID={`${testID}.viewer`}
          />
        )
      }
      testID={testID}
    >
      {state.status === 'loading' ? (
        <LoadingState />
      ) : state.status === 'failed' ? (
        <EmptyState
          title={missedFailureText(state.reason)}
          createLabel={t('core.action.retry')}
          onCreate={form.reload}
          ctaVariant="secondary"
          testID={`${testID}.failed`}
        />
      ) : (
        <>
          <Section
            title={tn('repair.missed.waiting.title')}
            count={lists!.waiting.length === 0 ? undefined : lists!.waiting.length}
            first
            testID={`${testID}.waiting`}
          >
            {lists!.waiting.length === 0 ? (
              <Text style={styles.muted}>{tn('repair.missed.waiting.empty')}</Text>
            ) : (
              <View style={styles.group}>
                {lists!.waiting.map((item) => (
                  <Waiting
                    key={item.id}
                    item={item}
                    form={form}
                    onChatFailed={() => setChatFailed(true)}
                    testID={`${testID}.item.${item.id}`}
                  />
                ))}
              </View>
            )}
          </Section>
          {state.missed.fewer.length === 0 ? null : (
            <Section title={tn('repair.missed.fewer.title')} testID={`${testID}.fewer`}>
              <View style={styles.group}>
                {state.missed.fewer.map((store) => {
                  const { line, behind } = fewerLines(store);
                  return (
                    <View key={store.storeId}>
                      <Text style={styles.name}>{store.storeName}</Text>
                      <Text style={styles.text}>{line}</Text>
                      {behind === null ? null : <Text style={styles.muted}>{behind}</Text>}
                    </View>
                  );
                })}
              </View>
            </Section>
          )}
          {lists!.decided.length === 0 ? null : (
            <Section title={tn('repair.missed.decided.title')} testID={`${testID}.decided`}>
              <View style={styles.group}>
                {lists!.decided.map((item) => (
                  <View key={item.id}>
                    <Text style={styles.name}>{missedTitle(item)}</Text>
                    <Text style={styles.muted}>{missedSource(item)}</Text>
                    <Text style={styles.muted}>{decidedText(item)}</Text>
                    <InlineAction
                      action={
                        <TextButton
                          label={tn('repair.missed.reopen')}
                          disabled={form.deciding !== null}
                          onPress={() => form.reopen(item)}
                          testID={`${testID}.reopen.${item.id}`}
                        />
                      }
                    >
                      <Chip
                        label={tn(`repair.missed.verdict.${item.decision?.verdict ?? 'unproven'}`)}
                        icon={item.decision?.verdict === 'true' ? 'warning' : 'ban'}
                        tone={item.decision?.verdict === 'true' ? 'warning' : 'neutral'}
                      />
                    </InlineAction>
                  </View>
                ))}
              </View>
            </Section>
          )}
          {printer === null || site === null || state.missed.stores.length === 0 ? null : (
            <Section
              title={tn('repair.missed.sign.title')}
              note={tn('repair.missed.sign.note')}
              testID={`${testID}.signs`}
            >
              <Rows style={styles.rows}>
                {state.missed.stores.map((store) => (
                  <ListRow
                    key={store.id}
                    primaryText={store.name}
                    trailing={<Text style={styles.link}>{tn('repair.missed.sign.open')}</Text>}
                    onPress={() => setSigning(store)}
                    testID={`${testID}.sign.${store.id}`}
                  />
                ))}
              </Rows>
            </Section>
          )}
        </>
      )}
    </FlowScreen>
  );
}

/** One report or phone, with what may explain it and the two answers. */
function Waiting({
  item,
  form,
  onChatFailed,
  testID,
}: {
  readonly item: MissedRepairItem;
  readonly form: MissedForm;
  readonly onChatFailed: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const chat = item.kind === 'report' ? whatsAppLink(item.phone, '', messageLink) : null;
  const busy = form.deciding !== null;
  return (
    <Card testID={testID}>
      <View style={styles.card}>
        <View>
          <Text style={styles.name}>{missedTitle(item)}</Text>
          <Text style={styles.muted}>{missedSource(item)}</Text>
          {item.hasPhoto ? (
            <TextButton
              label={tn('repair.missed.photo.open')}
              edge="start"
              onPress={() => form.openPhoto(item)}
              testID={`${testID}.photo`}
            />
          ) : null}
        </View>
        {item.kind === 'report' ? (
          <>
            <FactGrid>
              {reportFacts(item).map((fact) => (
                <Fact key={fact.label} {...fact} />
              ))}
              <Fact
                label={tn('repair.missed.phone')}
                value={item.phone}
                wide
                action={
                  chat === null ? undefined : (
                    <TextButton
                      label={tn('repair.missed.chat')}
                      onPress={() => {
                        openLink(chat).catch(onChatFailed);
                      }}
                      testID={`${testID}.chat`}
                    />
                  )
                }
              />
            </FactGrid>
            <Likely servisan={item.servisan} />
          </>
        ) : null}
        <View style={styles.answer}>
          <Text style={styles.text}>{tn(`repair.missed.ask.${item.kind}`)}</Text>
          <ButtonRow>
            <Button
              label={tn('repair.missed.answer.unproven')}
              variant="secondary"
              size="compact"
              disabled={busy}
              onPress={() => form.decide(item, 'unproven')}
              testID={`${testID}.unproven`}
            />
            <Button
              label={tn('repair.missed.answer.true')}
              variant="secondary"
              size="compact"
              disabled={busy}
              onPress={() => form.decide(item, 'true')}
              testID={`${testID}.true`}
            />
          </ButtonRow>
        </View>
      </View>
    </Card>
  );
}

function Likely({ servisan }: { readonly servisan: readonly LikelyServisan[] }): React.JSX.Element {
  return servisan.length === 0 ? (
    <Text style={styles.text}>{tn('repair.missed.likely.none')}</Text>
  ) : (
    <View style={styles.likely}>
      <Text style={styles.label}>{tn('repair.missed.likely.title')}</Text>
      {servisan.map((one) => (
        <View key={one.id}>
          <Text style={styles.name}>{one.number}</Text>
          <Text style={styles.text}>
            {`${one.customer} · ${one.device} · ${likelyDay(one.createdAt)}`}
          </Text>
          {one.sameNumber ? (
            <View style={styles.chip}>
              <Chip label={tn('repair.missed.likely.sameNumber')} icon="phone" />
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

/** A store's sign: what it says, printed or as a PDF to send to the store. */
function SignStep({
  chrome,
  controls,
  store,
  printer,
  site,
  onBack,
  testID,
}: {
  readonly chrome: RepairChrome;
  readonly controls: MissedRepairControls;
  readonly store: SignStore;
  readonly printer: DocumentPrinter;
  readonly site: string;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const sign = useReportSign(controls, store, printer, site);
  const [asking, setAsking] = useState(false);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.missed.sign.of', { store: store.name })}
      dirty={false}
      onBack={onBack}
      primaryLabel={tn('repair.missed.sign.print')}
      onPrimary={sign.print}
      secondary={{
        label: tn(
          printer.pdf.goes === 'saved'
            ? 'repair.missed.sign.pdfSaved'
            : 'repair.missed.sign.pdfShared',
        ),
        onPress: sign.pdf,
        testID: `${testID}.pdf`,
      }}
      busy={sign.busy !== null}
      errorCode={null}
      onClearError={() => undefined}
      overlay={
        asking ? (
          <ConfirmSheet
            title={tn('repair.missed.sign.replaceAsk')}
            message={tn('repair.missed.sign.replaceBody')}
            confirmLabel={tn('repair.missed.sign.replace')}
            cancelLabel={t('core.action.back')}
            onConfirm={() => {
              setAsking(false);
              sign.replace();
            }}
            onCancel={() => setAsking(false)}
            testID={`${testID}.confirm`}
          />
        ) : null
      }
      testID={testID}
    >
      {sign.problem === null ? null : (
        <Banner variant="danger" message={sign.problem} testID={`${testID}.problem`} />
      )}
      <View style={styles.sign}>
        <Text style={styles.signHeading}>{tn('repair.missed.sign.heading')}</Text>
        <Text style={styles.signRule}>{tn('repair.missed.sign.rule')}</Text>
        <Text style={styles.signText}>{tn('repair.missed.sign.ask')}</Text>
        <Icon name="qr" size={size.iconState} color={color.text} />
        <Text style={styles.signStore}>{store.printedName}</Text>
      </View>
      <View style={styles.replace}>
        <TextButton
          label={tn('repair.missed.sign.replace')}
          tone="danger"
          disabled={sign.busy !== null}
          onPress={() => setAsking(true)}
          testID={`${testID}.replace`}
        />
      </View>
    </FlowScreen>
  );
}

/** Ringkasan's card of it; the caller leaves it out while there is nothing to say. */
export function MissedRepairsCard({
  lines,
  onOpen,
}: {
  readonly lines: readonly string[];
  readonly onOpen: () => void;
}): React.JSX.Element {
  return (
    <View style={styles.home} testID="beranda-missed">
      <InlineAction
        action={
          <TextButton
            label={tn('repair.missed.card.open')}
            onPress={onOpen}
            testID="beranda-missed-open"
          />
        }
      >
        <Text style={styles.name}>{tn('repair.missed.title')}</Text>
        {lines.map((line) => (
          <Text key={line} style={styles.text}>
            {line}
          </Text>
        ))}
      </InlineAction>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.md },
  card: { gap: space.md },
  name: { ...type.name, color: color.text },
  text: { ...type.bodySm, color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
  label: { ...type.caption, color: color.textMuted },
  link: { ...type.bodySm, fontWeight: '600', color: color.primary },
  chip: { marginTop: space.xs },
  likely: { gap: space.sm },
  answer: { gap: space.sm },
  rows: { marginHorizontal: -space.lg },
  sign: {
    alignItems: 'center',
    gap: space.sm,
    padding: space.xl,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surfaceAlt,
  },
  signHeading: { ...type.title, color: color.text, textAlign: 'center' },
  signRule: { ...type.bodyBold, color: color.text, textAlign: 'center' },
  signText: { ...type.body, color: color.text, textAlign: 'center' },
  signStore: { ...type.bodySm, color: color.textMuted, textAlign: 'center' },
  replace: { alignItems: 'center', marginTop: space.xl },
  home: {
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
});
