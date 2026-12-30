import { expect, test } from 'vitest'
import { ar, dateFr } from './format'
test('formats', () => { expect(ar(1250000)).toBe('1 250 000 Ar'); expect(dateFr('2026-12-30')).toBe('30/12/2026') })
