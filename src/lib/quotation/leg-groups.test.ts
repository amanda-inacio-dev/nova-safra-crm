import { describe, it, expect } from 'vitest'
import { hasTwoCollections, legGroupsFor, normalizeLegGroup, isLegGroupKey } from './leg-groups'

describe('legGroupsFor', () => {
  it('importação DTA+DI se divide em DTA e DI', () => {
    expect(
      legGroupsFor({ operationType: 'IMPORTACAO', subtype: 'DTA_DI', twoCollections: false })
    ).toEqual(['DTA', 'DI'])
  })

  it('exportação com duas coletas se divide em Coleta 1 e Coleta 2', () => {
    expect(
      legGroupsFor({ operationType: 'EXPORTACAO', subtype: 'CHEIO', twoCollections: true })
    ).toEqual(['COLETA_1', 'COLETA_2'])
  })

  it('exportação de coleta única continua numa lista só', () => {
    expect(
      legGroupsFor({ operationType: 'EXPORTACAO', subtype: 'CHEIO', twoCollections: false })
    ).toBeNull()
  })

  it('"duas coletas" não vale fora da exportação', () => {
    expect(
      legGroupsFor({ operationType: 'IMPORTACAO', subtype: 'DTA', twoCollections: true })
    ).toBeNull()
  })
})

describe('hasTwoCollections', () => {
  it('reconhece a cotação dividida pelas coletas dos trechos', () => {
    expect(hasTwoCollections([{ legGroup: 'COLETA_1' }, { legGroup: 'COLETA_2' }])).toBe(true)
    expect(hasTwoCollections([{ legGroup: '' }, { legGroup: 'DTA' }])).toBe(false)
  })
})

describe('normalizeLegGroup', () => {
  it('mantém o bloco quando ele vale para a operação', () => {
    expect(normalizeLegGroup('COLETA_2', ['COLETA_1', 'COLETA_2'])).toBe('COLETA_2')
  })

  it('trecho sem bloco, ou de outra operação, cai no primeiro bloco', () => {
    expect(normalizeLegGroup('', ['COLETA_1', 'COLETA_2'])).toBe('COLETA_1')
    expect(normalizeLegGroup('DI', ['COLETA_1', 'COLETA_2'])).toBe('COLETA_1')
  })

  it('sem blocos, o trecho não guarda nenhum', () => {
    expect(normalizeLegGroup('COLETA_2', null)).toBeNull()
  })
})

describe('isLegGroupKey', () => {
  it('só aceita os blocos conhecidos', () => {
    expect(isLegGroupKey('COLETA_1')).toBe(true)
    expect(isLegGroupKey('COLETA_3')).toBe(false)
  })
})
