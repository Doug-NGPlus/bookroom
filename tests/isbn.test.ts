import { describe, expect, it } from 'vitest'
import {
  cleanIsbnInput,
  describePriceAddOn,
  gtinCheckDigit,
  isbn10To13,
  isbn13To10,
  isValidIsbn10,
  isValidIsbn13,
  parseBarcode,
  toIsbn13
} from '@shared/isbn'

describe('checksums', () => {
  it('validates ISBN-10 including X check digits', () => {
    expect(isValidIsbn10('0306406152')).toBe(true)
    expect(isValidIsbn10('080442957X')).toBe(true)
    expect(isValidIsbn10('080442957x')).toBe(true)
    expect(isValidIsbn10('0306406153')).toBe(false)
    expect(isValidIsbn10('0000000000')).toBe(false)
  })
  it('validates ISBN-13 and rejects non-Bookland prefixes', () => {
    expect(isValidIsbn13('9780306406157')).toBe(true)
    expect(isValidIsbn13('9791090636071')).toBe(true)
    expect(isValidIsbn13('9780306406158')).toBe(false)
    expect(isValidIsbn13('4006381333931')).toBe(false)
  })
  it('computes GS1 check digits', () => {
    expect(gtinCheckDigit('978030640615')).toBe('7')
    expect(gtinCheckDigit('03600029145')).toBe('2')
  })
})

describe('conversion', () => {
  it('converts ISBN-10 to ISBN-13 and back', () => {
    expect(isbn10To13('0-306-40615-2')).toBe('9780306406157')
    expect(isbn10To13('080442957X')).toBe('9780804429573')
    expect(isbn13To10('9780306406157')).toBe('0306406152')
    expect(isbn13To10('9780804429573')).toBe('080442957X')
  })
  it('has no ISBN-10 for 979 prefixes', () => {
    expect(isbn13To10('9791090636071')).toBeNull()
  })
  it('throws on invalid ISBN-10 input', () => {
    expect(() => isbn10To13('0306406153')).toThrow()
  })
})

describe('parseBarcode', () => {
  it('accepts a plain EAN-13 book barcode', () => {
    expect(parseBarcode('9780306406157')).toEqual({
      kind: 'isbn',
      isbn13: '9780306406157',
      isbn10: '0306406152',
      from: 'isbn13'
    })
  })
  it('accepts an ISBN-10 and converts it', () => {
    expect(parseBarcode('0306406152')).toMatchObject({ kind: 'isbn', isbn13: '9780306406157', from: 'isbn10' })
  })
  it('accepts formatted ISBNs with labels and hyphens', () => {
    expect(toIsbn13('ISBN-13: 978-0-306-40615-7')).toBe('9780306406157')
    expect(toIsbn13('ISBN 0 306 40615 2')).toBe('9780306406157')
    expect(toIsbn13('="0306406152"')).toBe('9780306406157')
  })
  it('strips a symbology identifier prefix', () => {
    expect(cleanIsbnInput(']E09780306406157')).toBe('9780306406157')
  })
  it('ignores 5-digit price add-ons, with or without separators', () => {
    for (const raw of ['978030640615751599', '9780306406157 51599', '9780306406157+51599']) {
      const result = parseBarcode(raw)
      expect(result.kind).toBe('isbn')
      if (result.kind === 'isbn') {
        expect(result.isbn13).toBe('9780306406157')
        expect(result.addOn).toBe('51599')
      }
    }
  })
  it('ignores 2-digit add-ons', () => {
    const result = parseBarcode('978030640615712')
    expect(result.kind === 'isbn' && result.isbn13).toBe('9780306406157')
  })
  it('reports bad check digits clearly', () => {
    const result = parseBarcode('9780306406158')
    expect(result.kind).toBe('invalid')
    if (result.kind === 'invalid') expect(result.message).toMatch(/check digit/)
  })
  it('treats UPC-A as a retail barcode', () => {
    expect(parseBarcode('036000291452').kind).toBe('retail')
    const zeroPadded = parseBarcode('0036000291452')
    expect(zeroPadded.kind === 'retail' && zeroPadded.code).toBe('036000291452')
  })
  it('keeps a UPC add-on separate', () => {
    const result = parseBarcode('03600029145200799')
    expect(result.kind === 'retail' && result.addOn).toBe('00799')
  })
  it('rejects product EANs, ISSNs, ISMNs and EAN-8 with a message', () => {
    const cases: [string, RegExp][] = [
      ['4006381333931', /product/],
      ['9770317847001', /ISSN/],
      ['9790260000438', /ISMN/],
      ['96385074', /EAN-8/]
    ]
    for (const [code, pattern] of cases) {
      const result = parseBarcode(code)
      expect(result.kind, code).toBe('not-book')
      if (result.kind === 'not-book') expect(result.message).toMatch(pattern)
    }
  })
  it('rejects junk', () => {
    expect(parseBarcode('').kind).toBe('invalid')
    expect(parseBarcode('hello').kind).toBe('invalid')
    expect(parseBarcode('12345').kind).toBe('invalid')
  })
})

describe('describePriceAddOn', () => {
  it('reads USD and GBP prices', () => {
    expect(describePriceAddOn('51599')).toBe('$15.99')
    expect(describePriceAddOn('00799')).toBe('£7.99')
    expect(describePriceAddOn('90000')).toBe('')
    expect(describePriceAddOn(undefined)).toBe('')
  })
})
