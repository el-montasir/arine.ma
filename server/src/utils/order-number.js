import { randomInt } from 'node:crypto'

// Order numbers for new orders: "AR-" + 4 characters, e.g. AR-4TB8.
// Only characters that are hard to confuse on a phone: A-Z and 2-9 without
// 0, O, 1, I and L. Older orders keep their AR-YYYYMMDD-XXXX numbers.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

// Both formats, for lookups (new: AR-XXXX, old: AR-YYYYMMDD-XXXX).
export const ORDER_NUMBER_RE = /^AR-(?:[A-HJKMNP-Z2-9]{4}|\d{8}-\d{4})$/

export function generateOrderNumber() {
  let code = ''
  for (let i = 0; i < 4; i++) code += ALPHABET[randomInt(ALPHABET.length)] // CSPRNG: not guessable
  return `AR-${code}`
}

// A number no order uses yet. Checked before the insert so a collision never
// aborts the surrounding transaction; the UNIQUE column still guards races.
export async function freeOrderNumber(db) {
  for (let i = 0; i < 25; i++) {
    const orderNumber = generateOrderNumber()
    const taken = await db.order.findUnique({ where: { orderNumber }, select: { id: true } })
    if (!taken) return orderNumber
  }
  throw new Error('No free order number after 25 tries')
}

// "ar-4tb8 " → "AR-4TB8": customers may type it in any case.
export const normalizeOrderNumber = (value) => String(value ?? '').trim().toUpperCase()
