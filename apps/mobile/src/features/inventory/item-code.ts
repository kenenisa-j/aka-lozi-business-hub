const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * A short, readable, unique item code such as "ITM-K3F9-7QX2". The app makes
 * it so nobody has to type or invent one. `random` is injectable for tests.
 */
export function generateItemCode(now: number = Date.now(), random: () => number = Math.random): string {
  const time = now.toString(36).toUpperCase().slice(-4).padStart(4, "0");
  let tail = "";
  for (let i = 0; i < 4; i += 1) tail += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return `ITM-${time}-${tail}`;
}
