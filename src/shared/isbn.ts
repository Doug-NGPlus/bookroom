/**
 * ISBN / EAN / UPC parsing for book barcodes.
 *
 * A book's back-cover barcode is an EAN-13 that starts with 978 or 979 (the
 * "Bookland" prefixes). It is often followed by a separate 5-digit add-on
 * that encodes the cover price — that add-on is not part of the ISBN.
 * US mass-market paperbacks sometimes carry a 12-digit UPC-A on the cover and
 * the real ISBN inside; those are reported as `retail` so the caller can ask
 * for the inside ISBN.
 */

export type BarcodeResult =
  | {
      kind: 'isbn'
      /** Canonical 13-digit ISBN. */
      isbn13: string
      /** 10-digit form, when one exists (978 prefix only). */
      isbn10: string | null
      /** What was actually scanned or typed. */
      from: 'isbn10' | 'isbn13'
      addOn?: string
    }
  | { kind: 'retail'; code: string; addOn?: string; message: string }
  | { kind: 'not-book'; code: string; message: string }
  | { kind: 'invalid'; input: string; message: string }

const digitsOnly = (value: string): boolean => /^\d+$/.test(value)

/** GS1 check digit (EAN-8, UPC-A, EAN-13) for the body without its check digit. */
export function gtinCheckDigit(body: string): string {
  let sum = 0
  for (let i = body.length - 1, weight = 3; i >= 0; i--, weight = 4 - weight) {
    sum += Number(body[i]) * weight
  }
  return String((10 - (sum % 10)) % 10)
}

export function isValidGtin(code: string): boolean {
  return (
    [8, 12, 13, 14].includes(code.length) &&
    digitsOnly(code) &&
    !/^0+$/.test(code) &&
    gtinCheckDigit(code.slice(0, -1)) === code.slice(-1)
  )
}

export function isbn10CheckDigit(body9: string): string {
  let sum = 0
  for (let i = 0; i < 9; i++) sum += Number(body9[i]) * (10 - i)
  const check = (11 - (sum % 11)) % 11
  return check === 10 ? 'X' : String(check)
}

export function isValidIsbn10(value: string): boolean {
  const code = value.toUpperCase()
  if (!/^\d{9}[\dX]$/.test(code) || /^0{10}$/.test(code)) return false
  return isbn10CheckDigit(code.slice(0, 9)) === code[9]
}

export function isValidIsbn13(value: string): boolean {
  return /^97[89]\d{10}$/.test(value) && isValidGtin(value)
}

export function isbn10To13(isbn10: string): string {
  const code = cleanIsbnInput(isbn10)
  if (!isValidIsbn10(code)) throw new Error(`Not a valid ISBN-10: ${isbn10}`)
  const body = '978' + code.slice(0, 9)
  return body + gtinCheckDigit(body)
}

/** Only 978-prefixed ISBNs have a 10-digit form. */
export function isbn13To10(isbn13: string): string | null {
  const code = cleanIsbnInput(isbn13)
  if (!isValidIsbn13(code) || !code.startsWith('978')) return null
  const body = code.slice(3, 12)
  return body + isbn10CheckDigit(body)
}

/** Strip labels, hyphens and spaces people (and some scanners) add around ISBNs. */
export function cleanIsbnInput(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^="(.*)"$/, '$1') // Goodreads exports ISBNs as ="0123456789"
    .replace(/^\][A-Za-z]\d/, '') // AIM symbology identifier, e.g. ]E0
    .replace(/^ISBN(?:-?1[03])?\s*:?\s*/i, '')
    .replace(/[-‐‑‒–\s.]/g, '')
    .toUpperCase()
}

/** Split an EAN-13/UPC-A from a trailing 2- or 5-digit add-on. */
function splitAddOn(code: string): { main: string; addOn?: string } {
  const plus = code.match(/^(\d{12,13})\+(\d{2}|\d{5})$/)
  if (plus) return { main: plus[1], addOn: plus[2] }
  if (!digitsOnly(code)) return { main: code }
  for (const mainLength of [13, 12]) {
    const extra = code.length - mainLength
    if (extra !== 2 && extra !== 5) continue
    const main = code.slice(0, mainLength)
    if (isValidGtin(main)) return { main, addOn: code.slice(mainLength) }
  }
  return { main: code }
}

const SCAN_AGAIN = 'That barcode didn’t read correctly. Scan the ISBN barcode again, or type the ISBN.'

export function parseBarcode(raw: unknown): BarcodeResult {
  const input = String(raw ?? '')
  const cleaned = cleanIsbnInput(input)
  if (!cleaned) return { kind: 'invalid', input, message: 'Scan or type an ISBN.' }

  if (/^\d{9}[\dX]$/.test(cleaned)) {
    if (isValidIsbn10(cleaned)) {
      const isbn13 = isbn10To13(cleaned)
      return { kind: 'isbn', isbn13, isbn10: cleaned, from: 'isbn10' }
    }
    if (cleaned.includes('X')) {
      return { kind: 'invalid', input, message: 'That ISBN-10’s check digit doesn’t match. Check the number and try again.' }
    }
  }

  const { main, addOn } = splitAddOn(cleaned)
  if (!digitsOnly(main) || ![8, 12, 13].includes(main.length)) {
    return { kind: 'invalid', input, message: SCAN_AGAIN }
  }
  if (!isValidGtin(main)) {
    return {
      kind: 'invalid',
      input,
      message: main.length === 13 && /^97[89]/.test(main)
        ? 'That ISBN’s check digit doesn’t match. Scan it again or check the number.'
        : SCAN_AGAIN
    }
  }

  if (main.length === 13) {
    if (main.startsWith('9790')) {
      return { kind: 'not-book', code: main, message: 'This is an ISMN (printed music) barcode, not a book ISBN.' }
    }
    if (/^97[89]/.test(main)) {
      return { kind: 'isbn', isbn13: main, isbn10: isbn13To10(main), from: 'isbn13', ...(addOn ? { addOn } : {}) }
    }
    if (main.startsWith('977')) {
      return { kind: 'not-book', code: main, message: 'This is a magazine or journal (ISSN) barcode, not a book ISBN.' }
    }
    if (main.startsWith('0')) return retail(main.slice(1), addOn)
    return {
      kind: 'not-book',
      code: main,
      message: 'This is a product barcode, not a book. Look for the barcode starting with 978 or 979.'
    }
  }
  if (main.length === 12) return retail(main, addOn)
  return {
    kind: 'not-book',
    code: main,
    message: 'This short EAN-8 product barcode isn’t a book ISBN. Look for the barcode starting with 978 or 979.'
  }
}

function retail(code: string, addOn?: string): BarcodeResult {
  return {
    kind: 'retail',
    code,
    ...(addOn ? { addOn } : {}),
    message:
      'Retail (UPC) barcode. Mass-market paperbacks often print the real ISBN inside the front cover — scan that next, or enter the title.'
  }
}

/** Return the canonical ISBN-13 for any valid ISBN-10/13 input, or "". */
export function toIsbn13(value: unknown): string {
  const result = parseBarcode(value)
  return result.kind === 'isbn' ? result.isbn13 : ''
}

/** Describe a 5-digit price add-on (e.g. 51599 → "$15.99"). */
export function describePriceAddOn(addOn: string | undefined): string {
  if (!addOn || !/^\d{5}$/.test(addOn)) return ''
  if (addOn === '90000' || addOn === '99999') return ''
  const amount = Number(addOn.slice(1)) / 100
  const currency: Record<string, string> = { '0': '£', '5': '$', '6': 'CA$' }
  const symbol = currency[addOn[0]]
  return symbol ? `${symbol}${amount.toFixed(2)}` : ''
}

/** Insert hyphens for readability without claiming registration-group accuracy. */
export function displayIsbn(isbn13: string): string {
  return /^\d{13}$/.test(isbn13) ? `${isbn13.slice(0, 3)}-${isbn13.slice(3, 12)}-${isbn13.slice(12)}` : isbn13
}
