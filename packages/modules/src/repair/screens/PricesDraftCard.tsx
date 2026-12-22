/** Servisan prices Tanya AI filled in, saved inside the chat (phone). */
import { PriceChangeCard } from '../../screen-kit/screens/price-change-card.js';
import { useRepairPricesCard, type DraftedRepairPrices } from '../ai-prices.js';

export function RepairPricesCard({
  draft,
}: {
  readonly draft: DraftedRepairPrices;
}): React.JSX.Element | null {
  const card = useRepairPricesCard(draft);
  return card === null ? null : <PriceChangeCard {...card} testID="repair.aiPrices" />;
}
