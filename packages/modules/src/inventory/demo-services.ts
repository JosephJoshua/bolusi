// The demo's Jasa: services sold with no stock, and the Umum price a shop might ask for each.

export const DEMO_SERVICE_CATEGORY = 'cat-jasa';

export const DEMO_SERVICES: Readonly<Record<string, number>> = {
  'item-jasa-pasang-tg': 10_000,
  'item-jasa-ongkir': 25_000,
};

/** The demo's Titip jual accessories and the Umum price a shop might ask for each. */
export const DEMO_ACCESSORY_PRICES: Readonly<Record<string, number>> = {
  'item-demo-titip-kabel': 25_000,
  'item-demo-titip-earphone': 35_000,
  'item-demo-titip-powerbank': 120_000,
};
