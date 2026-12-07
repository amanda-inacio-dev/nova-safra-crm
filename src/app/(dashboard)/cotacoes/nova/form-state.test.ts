import { describe, it, expect } from 'vitest'
import { stateToInput } from './form-state'
import { emptyLeg } from './leg-types'
import { summarizeQuotationGrandTotal } from '@/lib/quotation/summary'
import type { QuotationInitial } from './quotation-form'

const base: QuotationInitial = {
  clientId: 'cliente-a',
  sender: 'Remetente',
  recipient: 'Destinatário',
  segment: 'CAFE',
  product: 'Café',
  processReference: 'REF-1',
  merchandiseValue: '100000',
  validity: '10 dias',
  operation: { operationType: 'IMPORTACAO', subtype: 'DTA', detail: '' },
  vehicleType: 'CARRETA_LS',
  valueType: 'POR_CONTAINER',
  legs: [{ ...emptyLeg(), origin: 'Santos', destination: 'Varginha', freightValue: '5000,50' }],
  portId: 'porto-1',
  additionals: [
    { additionalId: 'estadia', value: 300 },
    { customName: 'Escolta', value: 150 },
  ],
  certificationIds: ['iso'],
  insuranceRate: '0,1',
  suspendedTaxesRate: '15',
  insuranceIncluded: true,
  includeMap: { 'manual:Escolta': false },
}

describe('stateToInput', () => {
  it('converte os campos de texto em números', () => {
    const input = stateToInput(base)
    expect(input.legs[0].freightValue).toBe(5000.5)
    expect(input.merchandiseValue).toBe(100000)
    expect(input.insuranceRate).toBe(0.1)
  })

  it('marca quais adicionais entram no total (padrão: entram)', () => {
    const input = stateToInput(base)
    expect(input.additionals.map((a) => a.includeInTotal)).toEqual([true, false])
  })

  it('só leva impostos suspensos em DTA/DTA+DI', () => {
    expect(stateToInput(base).suspendedTaxesRate).toBe(15)
    const export_ = stateToInput({
      ...base,
      operation: { operationType: 'EXPORTACAO', subtype: 'CHEIO', detail: '' },
    })
    expect(export_.suspendedTaxesRate).toBe(0)
  })

  // Issue #19: exportação com duas coletas.
  describe('duas coletas', () => {
    const exportState: QuotationInitial = {
      ...base,
      operation: { operationType: 'EXPORTACAO', subtype: 'CHEIO', detail: '' },
      legs: [
        { ...emptyLeg('COLETA_1'), origin: 'Varginha', destination: 'Santos' },
        { ...emptyLeg('COLETA_2'), origin: 'Guaxupé', destination: 'Santos' },
      ],
    }

    it('cada trecho guarda a sua coleta', () => {
      expect(stateToInput(exportState).legs.map((l) => l.legGroup)).toEqual([
        'COLETA_1',
        'COLETA_2',
      ])
    })

    it('o total soma os trechos das duas coletas (com o ICMS de cada um)', () => {
      const input = stateToInput({
        ...exportState,
        legs: [
          { ...exportState.legs[0], freightValue: '1000', icmsRate: '10' },
          { ...exportState.legs[1], freightValue: '2000' },
        ],
      })
      const grand = summarizeQuotationGrandTotal({
        legs: input.legs.map((l) => ({
          freightValue: l.freightValue,
          freightIncluded: l.freightIncluded,
          tollValue: l.tollValue,
          tollIncluded: l.tollIncluded,
          additionalSelections: l.additionals,
          additionals: [],
          insuranceValue: 0,
          insuranceIncluded: false,
          icmsRatePercent: l.icmsRate,
        })),
        generalSelections: [],
        generalAdditionals: [],
        generalIncludeMap: {},
      })
      expect(grand.legSummaries.map((l) => l.total)).toEqual([
        grand.legSummaries[0].base + grand.legSummaries[0].icmsValue,
        2000,
      ])
      expect(grand.grandTotal).toBeCloseTo(grand.legSummaries[0].total + 2000, 2)
    })

    it('trocar a exportação por importação descarta as coletas', () => {
      const switched = stateToInput({
        ...exportState,
        operation: { operationType: 'IMPORTACAO', subtype: 'DTA', detail: '' },
      })
      expect(switched.legs.map((l) => l.legGroup)).toEqual([null, null])
    })

    it('importação DTA+DI continua separando DTA e DI', () => {
      const dtaDi = stateToInput({
        ...base,
        operation: { operationType: 'IMPORTACAO', subtype: 'DTA_DI', detail: '' },
        legs: [emptyLeg(''), emptyLeg('DI')],
      })
      expect(dtaDi.legs.map((l) => l.legGroup)).toEqual(['DTA', 'DI'])
    })
  })

  // Issue #18: cada cliente do conjunto é salvo a partir do seu próprio estado.
  it('cada aba vira uma cotação com o seu próprio cliente e valores', () => {
    const tabB: QuotationInitial = {
      ...base,
      clientId: 'cliente-b',
      legs: [{ ...base.legs[0], freightValue: '6200' }],
      additionals: [{ additionalId: 'estadia', value: 450 }],
    }
    const [a, b] = [stateToInput(base), stateToInput(tabB)]
    expect([a.clientId, b.clientId]).toEqual(['cliente-a', 'cliente-b'])
    expect([a.legs[0].freightValue, b.legs[0].freightValue]).toEqual([5000.5, 6200])
    expect(b.additionals).toEqual([{ additionalId: 'estadia', value: 450, includeInTotal: true }])
  })
})
