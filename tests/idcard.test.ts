// Identity document reading: MRZ check digits, printed labels, and real OCR on rendered cards.
import { describe, expect, it } from 'vitest'
import { createWorker } from 'tesseract.js'
import path from 'node:path'
import sharp from 'sharp'
import { mrzCheck, parseIdDocument, parseMrz } from '../src/main/nlp/idcard'
import { prepareForOcr } from '../src/main/services/docs'

const values = (text: string) => Object.fromEntries(parseIdDocument(text).fields.map((f) => [f.key, f.value]))

// Specimen data from ICAO Doc 9303.
const TD3 = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10'
const TD1 = 'I<UTOD231458907<<<<<<<<<<<<<<<\n7408122F1204159UTO<<<<<<<<<<<6\nERIKSSON<<ANNA<MARIA<<<<<<<<<<'

describe('machine-readable zone', () => {
  it('computes ICAO check digits', () => {
    expect(mrzCheck('L898902C3')).toBe(6)
    expect(mrzCheck('740812')).toBe(2)
  })
  it('reads passports and ID cards', () => {
    for (const mrz of [TD3, TD1]) {
      const d = parseIdDocument(`SPECIMEN\n${mrz}`)
      expect(d.mrzVerified).toBe(true)
      expect(Object.fromEntries(d.fields.map((f) => [f.key, f.value]))).toMatchObject({ fullName: 'Anna Maria Eriksson', dob: '1974-08-12', gender: 'Female', expiryDate: '2012-04-15' })
    }
    expect(parseIdDocument(TD3).type).toBe('passport')
    expect(values(TD3).documentNumber).toBe('L898902C3')
  })
  it('repairs digits misread as letters, and rejects a zone whose check digits fail', () => {
    expect(parseMrz(TD3.replace('7408122F', '74O8122F'))?.dob).toBe('1974-08-12')
    expect(parseMrz(TD3.replace('L898902C36', 'L898902C31').replace('7408122F', '7408129F'))).toBeNull()
  })
})

describe('printed labels', () => {
  it('reads values beside and below their labels', () => {
    expect(values(`NATIONAL ID CARD
Name: MARIA GONZALEZ
Father's Name: JUAN GONZALEZ
Date of Birth: 04 Mar 1990
ID No: 1990 2233 4455
Address: 12 Lake Road, Dhanmondi
Dhaka 1209, Bangladesh`)).toMatchObject({ fullName: 'Maria Gonzalez', dob: '1990-03-04', documentNumber: '1990 2233 4455', street: '12 Lake Road, Dhanmondi, Dhaka 1209, Bangladesh', postalCode: '1209', country: 'Bangladesh' })
    expect(values(`Surname\nOKAFOR\nGiven names\nCHIDI PAUL\nDate of birth   Sex\n21/11/1985   M`)).toMatchObject({ fullName: 'Chidi Paul Okafor', dob: '1985-11-21', gender: 'Male' })
  })
  it('splits US licence addresses and reads month-first dates', () => {
    expect(values(`TEXAS DRIVER LICENSE USA
DL 12345678
LN DOE
FN JANE
DOB 03/04/1988  EXP 03/04/2030
Address 500 Main St, Austin, TX 78701`)).toMatchObject({ fullName: 'Jane Doe', documentNumber: '12345678', dob: '1988-03-04', expiryDate: '2030-03-04', street: '500 Main St', city: 'Austin', state: 'TX', postalCode: '78701' })
  })
  it('marks ambiguous dates, ignores impossible ones, and invents nothing', () => {
    expect(parseIdDocument('Date of birth 03/04/1988').fields[0]).toMatchObject({ value: '1988-04-03', confidence: 'uncertain' })
    expect(values('Date of birth 31/02/1988')).toEqual({})
    expect(values('Meeting notes\nBuy milk and bread\nCall the office')).toEqual({})
    expect(values("Father's Name: JOHN SMITH\nPlace of birth: PARIS")).toEqual({})
  })
})

it('reads a photographed card end to end through OCR', async () => {
  const rows = ['NATIONAL ID CARD', 'Name: MARIA GONZALEZ', 'Date of Birth: 14 Mar 1990', 'ID No: 199022334455', 'Address: 12 Lake Road, Dhaka 1209', ...TD1.split('\n')]
  const svg = `<svg width="900" height="560" xmlns="http://www.w3.org/2000/svg"><rect width="900" height="560" fill="#dfe8ee"/>${rows.map((r, i) => `<text x="40" y="${60 + i * 62}" font-size="${i > 4 ? 40 : 30}" font-family="${i > 4 ? 'Consolas, DejaVu Sans Mono, monospace' : 'Arial, DejaVu Sans, sans-serif'}" fill="#1a1a1a">${r.replace(/</g, '&lt;')}</text>`).join('')}</svg>`
  const jpg = await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer()
  const worker = await createWorker('eng', 1, { langPath: path.resolve('resources/ocr'), gzip: false, cacheMethod: 'none' })
  const { data } = await worker.recognize(await prepareForOcr(`data:image/jpeg;base64,${jpg.toString('base64')}`))
  await worker.terminate()
  const v = values(data.text)
  expect(v.dob, data.text).toMatch(/^19(74-08-12|90-03-14)$/)
  expect(v.fullName, data.text).toMatch(/Anna Maria Eriksson|Maria Gonzalez/)
  expect(v.street).toContain('Lake Road')
}, 60_000)
