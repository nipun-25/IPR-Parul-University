import { randomInt } from 'node:crypto';
import { PASSWORD_REGEX } from '@ipr/shared';

// Unambiguous characters only (no 0/O, 1/l/I) so the password can be typed from an email.
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '!@#$%^&*-_=+?';
const ALL = UPPER + LOWER + DIGITS + SYMBOLS;

const pick = (set: string): string => set[randomInt(set.length)];

/**
 * Cryptographically random one-time password that satisfies the portal password
 * policy (PASSWORD_REGEX): at least one upper, lower, digit and symbol.
 */
export function generateTemporaryPassword(length = 16): string {
  if (length < 12) throw new Error('Temporary passwords must be at least 12 characters');
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < length) chars.push(pick(ALL));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  const password = chars.join('');
  if (!PASSWORD_REGEX.test(password)) throw new Error('Generated password failed policy check');
  return password;
}
