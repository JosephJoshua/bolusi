/** Servisan prices Tanya AI filled in, saved inside the chat (PC). */
import { PriceChangeCard } from '../../screen-kit/desktop/price-change-card.js';
import { useRepairPricesCard, type DraftedRepairPrices } from '../ai-prices.js';

export function RepairPricesCard({
  draft,
}: {
  readonly draft: DraftedRepairPrices;
}): React.JSX.Element | null {
  const card = useRepairPricesCard(draft);
  return card === null ? null : <PriceChangeCard {...card} testId="repair.desk.aiPrices" />;
}
