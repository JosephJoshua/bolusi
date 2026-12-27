// How a WhatsApp message greets a customer by the name intake wrote down. Platform-free.

/** Words before a name that name nobody by themselves: "Ibu Ana" is not "Ibu". */
const TITLES = new Set(
  'pak bapak bpk ibu bu kak kakak ka mas mbak mba bang abang haji hajah h hj'.split(' '),
);

/** "Yakobus" of "Yakobus Mandowen", as the counter greets them; "Ibu Ana" of "Ibu Ana Wanma". */
export function greetingName(name: string): string {
  const words = name.trim().split(/\s+/);
  const own = words.findIndex((word) => !TITLES.has(word.toLowerCase().replace(/\.$/, '')));
  return (own === -1 ? words : words.slice(0, own + 1)).join(' ');
}
