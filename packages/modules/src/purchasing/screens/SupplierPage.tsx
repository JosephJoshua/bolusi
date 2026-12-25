/**
 * SupplierPage — one supplier as this store stands with them: what is left to pay on their bills,
 * the orders with parts still to come, the returns with parts still there, and any credit. Each row
 * opens its record in Belanja; "Pesan barang" starts an order to them; "Ubah" changes the details.
 */
import { formatMoney, formatPhone, keepNumbersWhole, t } from '@bolusi/i18n';
import {
  AmountRow,
  Fact,
  FactGrid,
  InlineAction,
  Rows,
  Text,
  TextButton,
  color,
  space,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { buysParts } from '../constants.js';
import { tp } from '../i18n.js';
import { usePurchasingRuntime } from '../runtime.js';
import { useSupplierPage, type SupplierStanding } from '../supplier-page.js';
import { PaymentLines } from './PaymentLines.js';
import { BillListRow, OrderListRow, ReturnListRow } from './OrderList.js';
import { ConsignmentSection, type ConsignmentTask } from './ConsignmentScreens.js';
import { hasConsignment, useSupplierConsignment } from '../consignment-page.js';

export interface SupplierPageProps {
  readonly chrome: ScreenChrome;
  readonly supplierId: string;
  readonly onBack: () => void;
  /** Beside the list on a wide screen: the list is the way back. */
  readonly hideBack?: boolean | undefined;
  readonly onEdit: (supplier: SupplierStanding['supplier']) => void;
  readonly onNewOrder: (supplierId: string) => void;
  readonly onOpenOrder: (orderId: string) => void;
  readonly onOpenBill: (billId: string) => void;
  readonly onOpenReturn: (returnId: string) => void;
  /** Take the store's credit with the supplier back as money. */
  readonly onRefund: (supplier: SupplierStanding['supplier'], credit: number) => void;
  /** A Titip jual task of this supplier: a visit, the statement, or paying what is owed. */
  readonly onConsignment: (supplier: SupplierStanding['supplier'], task: ConsignmentTask) => void;
  readonly testID?: string | undefined;
}

export function SupplierPage({
  chrome,
  supplierId,
  onBack,
  onEdit,
  onNewOrder,
  onOpenOrder,
  onOpenBill,
  onOpenReturn,
  onRefund,
  onConsignment,
  hideBack = false,
  testID = 'purchasing.supplierPage',
}: SupplierPageProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const { query, credit, today, payFirst } = useSupplierPage(supplierId, retry);
  const buys = buysParts(usePurchasingRuntime());
  const standing = query.status === 'ready' ? query.data : null;
  const titip = useSupplierConsignment(supplierId, 'lastPayment', retry);
  const consignment = titip.query.status === 'ready' ? titip.query.data : null;
  const orders = standing !== null && buys && !standing.supplier.archived;
  return (
    <FlowScreen
      chrome={chrome}
      account
      title={standing?.supplier.name ?? tp('purchasing.supplier.listTitle')}
      dirty={false}
      onBack={onBack}
      hideBack={hideBack}
      // A bill past its due date comes before ordering more from the same supplier.
      primaryLabel={
        payFirst !== null
          ? tp('purchasing.supplierPage.payOverdue')
          : orders
            ? tp('purchasing.supplierPage.newOrder')
            : undefined
      }
      onPrimary={
        payFirst !== null
          ? () => onOpenBill(payFirst)
          : orders
            ? () => onNewOrder(supplierId)
            : undefined
      }
      secondary={
        payFirst !== null && orders
          ? {
              label: tp('purchasing.supplierPage.newOrder'),
              onPress: () => onNewOrder(supplierId),
              testID: `${testID}.newOrder`,
            }
          : undefined
      }
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onBack}
        onRetry={() => setRetry((n) => n + 1)}
        testID={`${testID}.query`}
      >
        {(row) =>
          row === null ? (
            <Text style={styles.muted}>{tp('purchasing.supplierPage.notFound')}</Text>
          ) : (
            <View>
              <View>
                <InlineAction
                  action={
                    <TextButton
                      label={t('core.action.edit')}
                      accessibilityLabel={tp('purchasing.supplier.editTitle')}
                      onPress={() => onEdit(row.supplier)}
                      edge="end"
                      testID={`${testID}.edit`}
                    />
                  }
                >
                  <Text style={styles.phone} testID={`${testID}.phone`}>
                    {row.supplier.phone === null
                      ? ''
                      : keepNumbersWhole(formatPhone(row.supplier.phone))}
                  </Text>
                </InlineAction>
                {row.supplier.note === null ? null : (
                  <Text style={styles.note}>{row.supplier.note}</Text>
                )}
                {row.supplier.warrantyDays === null ? null : (
                  <Text style={styles.note} testID={`${testID}.warranty`}>
                    {tp('purchasing.supplier.warrantyDays', { count: row.supplier.warrantyDays })}
                  </Text>
                )}
              </View>
              {credit === null || credit <= 0 ? null : (
                <View style={styles.credit}>
                  <FactGrid>
                    <Fact
                      label={tp('purchasing.supplierPage.credit')}
                      value={formatMoney(credit)}
                      action={
                        <TextButton
                          label={tp('purchasing.supplierPage.take')}
                          accessibilityLabel={tp('purchasing.refund.action')}
                          onPress={() => onRefund(row.supplier, credit)}
                          edge="end"
                          testID={`${testID}.refund`}
                        />
                      }
                      wide
                      testID={`${testID}.credit`}
                    />
                  </FactGrid>
                </View>
              )}
              <ConsignmentSection
                consignment={consignment}
                canMove={titip.canMove && !row.supplier.archived}
                canPay={titip.canPay}
                onTask={(task) => onConsignment(row.supplier, task)}
                testID={`${testID}.consignment`}
              />
              <Standing
                row={row}
                quiet={hasConsignment(consignment)}
                today={today}
                onOpenOrder={onOpenOrder}
                onOpenBill={onOpenBill}
                onOpenReturn={onOpenReturn}
                testID={testID}
              />
              {row.refunds.length === 0 ? null : (
                <Section title={tp('purchasing.refund.received')} testID={`${testID}.refunds`}>
                  <PaymentLines rows={row.refunds} onVoid={null} testID={`${testID}.refund`} />
                </Section>
              )}
            </View>
          )
        }
      </QueryView>
    </FlowScreen>
  );
}

function Standing({
  row,
  quiet,
  today,
  onOpenOrder,
  onOpenBill,
  onOpenReturn,
  testID,
}: {
  readonly row: SupplierStanding;
  /** The page already shows Titip jual, so "nothing running" is not said. */
  readonly quiet: boolean;
  readonly today: number;
  readonly onOpenOrder: (orderId: string) => void;
  readonly onOpenBill: (billId: string) => void;
  readonly onOpenReturn: (returnId: string) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const bills = row.bills;
  const more = (shown: number, total: number) =>
    total > shown ? (
      <Text style={styles.muted}>
        {tp('purchasing.supplierPage.more', { count: total - shown })}
      </Text>
    ) : null;
  if ((bills === null || bills.total === 0) && row.ordersTotal === 0 && row.returnsTotal === 0) {
    return quiet ? null : (
      <Text style={styles.muted} testID={`${testID}.nothing`}>
        {tp(
          bills === null
            ? 'purchasing.supplierPage.nothingNoBills'
            : 'purchasing.supplierPage.nothing',
        )}
      </Text>
    );
  }
  return (
    <>
      {bills === null || bills.total === 0 ? null : (
        <Section
          title={tp('purchasing.supplierPage.owed')}
          count={bills.total}
          testID={`${testID}.bills`}
        >
          {bills.total > 1 ? (
            <AmountRow
              label={tp('purchasing.supplierPage.owedTotal')}
              value={bills.owed}
              strong
              testID={`${testID}.bills.total`}
            />
          ) : null}
          {/* One bill says it in its own chip. */}
          {bills.overdue === 0 || bills.total < 2 ? null : (
            <Text style={styles.warning} testID={`${testID}.bills.overdue`}>
              {tp('purchasing.supplierPage.overdue', { count: bills.overdue })}
            </Text>
          )}
          <Rows>
            {bills.rows.map((bill) => (
              <BillListRow
                key={bill.id}
                row={bill}
                bySupplier
                view="unpaid"
                selected={false}
                today={today}
                onOpen={onOpenBill}
                testID={`${testID}.bill.${bill.id}`}
              />
            ))}
          </Rows>
          {more(bills.rows.length, bills.total)}
        </Section>
      )}
      {row.ordersTotal === 0 ? null : (
        <Section
          title={tp('purchasing.supplierPage.orders')}
          count={row.ordersTotal}
          testID={`${testID}.orders`}
        >
          <Rows>
            {row.orders.map((order) => (
              <OrderListRow
                key={order.id}
                row={order}
                bySupplier
                selected={false}
                onOpen={onOpenOrder}
                testID={`${testID}.order.${order.id}`}
              />
            ))}
          </Rows>
          {more(row.orders.length, row.ordersTotal)}
        </Section>
      )}
      {row.returnsTotal === 0 ? null : (
        <Section
          title={tp('purchasing.supplierPage.returns')}
          count={row.returnsTotal}
          testID={`${testID}.returns`}
        >
          <Rows>
            {row.returns.map((ret) => (
              <ReturnListRow
                key={ret.id}
                row={ret}
                bySupplier
                selected={false}
                onOpen={onOpenReturn}
                testID={`${testID}.return.${ret.id}`}
              />
            ))}
          </Rows>
          {more(row.returns.length, row.returnsTotal)}
        </Section>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  // Sections keep their own room above; the credit sits a little under the number.
  credit: { marginTop: space.lg },
  phone: { ...type.bodyBold, color: color.text },
  note: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  muted: { ...type.body, color: color.textMuted },
  warning: { ...type.bodySm, color: color.warning, marginTop: space.sm },
});
