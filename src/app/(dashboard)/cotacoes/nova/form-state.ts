import { keyForSelection } from '@/lib/quotation/summary'
import { hasTwoCollections, legGroupsFor, normalizeLegGroup } from '@/lib/quotation/leg-groups'
import { toNumber } from './types'
import type { QuotationInput } from '../actions'
import type { QuotationInitial } from './quotation-form'

/**
 * Converte o estado do formulário (o que está nos campos) nos dados que vão
 * para o servidor.
 *
 * Fica fora do componente porque o formulário de vários clientes (issue #18)
 * guarda as abas inativas só como estado — na hora de salvar, todas passam
 * por aqui, montadas ou não.
 */
export function stateToInput(state: QuotationInitial): QuotationInput {
  const isDTA =
    state.operation.operationType === 'IMPORTACAO' &&
    (state.operation.subtype === 'DTA' || state.operation.subtype === 'DTA_DI')

  // Bloco de cada trecho (DTA/DI ou Coleta 1/2) conforme a operação de agora —
  // se a pessoa trocou de operação, um bloco que não vale mais é descartado.
  const legGroups = legGroupsFor({
    operationType: state.operation.operationType,
    subtype: state.operation.subtype,
    twoCollections: hasTwoCollections(state.legs),
  })

  return {
    clientId: state.clientId,
    sender: state.sender,
    recipient: state.recipient,
    segment: state.segment,
    product: state.product,
    processReference: state.processReference,
    validity: state.validity,
    vehicleType: state.vehicleType,
    valueType: state.valueType,
    operationType: state.operation.operationType,
    operationSubtype: state.operation.subtype,
    operationDetail: state.operation.detail,
    emptyContainerPortId: state.portId,
    legs: state.legs.map((l) => ({
      origin: l.origin,
      destination: l.destination,
      freightValue: toNumber(l.freightValue),
      freightIncluded: l.freightIncluded,
      tollValue: toNumber(l.tollValue),
      tollIncluded: l.tollIncluded,
      icmsRate: toNumber(l.icmsRate),
      legGroup: normalizeLegGroup(l.legGroup, legGroups),
      additionals: l.additionals,
    })),
    // Adicional geral entra no total a menos que tenha sido desmarcado.
    additionals: state.additionals.map((sel) => ({
      ...sel,
      includeInTotal: state.includeMap[keyForSelection(sel)] ?? true,
    })),
    certificationIds: state.certificationIds,
    merchandiseValue: toNumber(state.merchandiseValue),
    insuranceRate: toNumber(state.insuranceRate),
    // Impostos suspensos só existem em DTA/DTA+DI.
    suspendedTaxesRate: isDTA ? toNumber(state.suspendedTaxesRate) : 0,
    insuranceInTotal: state.insuranceIncluded,
  }
}
