/** A receipt, Kiriman or quote number as it is matched: capitals, without its dashes. */
export function plainNumber(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
