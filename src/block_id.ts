/** Number of random characters after `ck-` in a new checklist ID. */
export const CHECKLIST_ID_LENGTH = 8
/** Number of random characters after `ci-` in a new item ID. */
export const ITEM_ID_LENGTH = 6

/** Source of random bytes. Tests replace it to get predictable IDs. */
export type RandomBytes = (length: number) => Uint8Array

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'
// The largest multiple of 36 that fits in a byte. Bytes from here on would make some characters
// more likely than others, so they are dropped.
const BYTE_LIMIT = 252
const MAX_TRIES = 100

/** True for IDs the parser accepts: `ck-[A-Za-z0-9-]+`. */
export function isChecklistId(id: string): boolean {
  return /^ck-[A-Za-z0-9-]+$/.test(id)
}

/** True for IDs the parser accepts: `ci-[A-Za-z0-9-]+`. */
export function isItemId(id: string): boolean {
  return /^ci-[A-Za-z0-9-]+$/.test(id)
}

/** New `ck-` ID that is not in `avoid` (full IDs with prefix). */
export function newChecklistId(
  avoid: ReadonlySet<string>,
  randomBytes: RandomBytes = webCryptoBytes,
): string {
  return newId('ck-', CHECKLIST_ID_LENGTH, avoid, randomBytes)
}

/** New `ci-` ID that is not in `avoid` (full IDs with prefix). */
export function newItemId(
  avoid: ReadonlySet<string>,
  randomBytes: RandomBytes = webCryptoBytes,
): string {
  return newId('ci-', ITEM_ID_LENGTH, avoid, randomBytes)
}

function webCryptoBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length))
}

function newId(
  prefix: string,
  length: number,
  avoid: ReadonlySet<string>,
  randomBytes: RandomBytes,
): string {
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const id = prefix + randomCharacters(length, randomBytes)
    if (!avoid.has(id)) {
      return id
    }
  }
  throw new Error(`Could not generate a unique ID after ${MAX_TRIES} tries`)
}

function randomCharacters(length: number, randomBytes: RandomBytes): string {
  let characters = ''
  while (characters.length < length) {
    for (const byte of randomBytes(length - characters.length)) {
      if (byte < BYTE_LIMIT) {
        characters += ALPHABET.charAt(byte % ALPHABET.length)
      }
    }
  }
  return characters
}
