/** Sell prices Tanya AI filled in, saved inside the chat (phone). */
import { PriceChangeCard } from '../../screen-kit/screens/price-change-card.js';
import { useSalesPricesCard, type DraftedSalesPrices } from '../ai-prices.js';

export function SalesPricesCard({
  draft,
}: {
  readonly draft: DraftedSalesPrices;
}): React.JSX.Element | null {
  const card = useSalesPricesCard(draft);
  return card === null ? null : <PriceChangeCard {...card} testID="sales.aiPrices" />;
}
