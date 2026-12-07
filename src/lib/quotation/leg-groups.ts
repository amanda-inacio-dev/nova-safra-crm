import type { OperationType } from '@/types'

/**
 * Blocos de trechos de uma cotação.
 *
 * - Importação DTA+DI: os trechos se dividem em "DTA" e "DI".
 * - Exportação com duas coletas (issue #19): "Coleta 1" e "Coleta 2".
 * - Nos demais casos não há blocos — os trechos ficam numa lista só.
 *
 * O mesmo bloco marca o CT-e na Operação (cada etapa/coleta tem o seu).
 */
export type LegGroupKey = 'DTA' | 'DI' | 'COLETA_1' | 'COLETA_2'

export const LEG_GROUP_KEYS: LegGroupKey[] = ['DTA', 'DI', 'COLETA_1', 'COLETA_2']

export const LEG_GROUP_LABEL: Record<LegGroupKey, string> = {
  DTA: 'DTA',
  DI: 'DI',
  COLETA_1: 'Coleta 1',
  COLETA_2: 'Coleta 2',
}

export function isLegGroupKey(value: unknown): value is LegGroupKey {
  return LEG_GROUP_KEYS.includes(value as LegGroupKey)
}

const COLLECTION_GROUPS: LegGroupKey[] = ['COLETA_1', 'COLETA_2']

/** A cotação está dividida em duas coletas? (Sai dos próprios trechos — não há campo à parte.) */
export function hasTwoCollections(legs: { legGroup?: string | null }[]): boolean {
  return legs.some((l) => COLLECTION_GROUPS.includes(l.legGroup as LegGroupKey))
}

/** Blocos que valem para a operação — null quando os trechos ficam numa lista só. */
export function legGroupsFor(params: {
  operationType: OperationType | '' | null
  subtype: string | null
  twoCollections: boolean
}): LegGroupKey[] | null {
  if (params.operationType === 'IMPORTACAO' && params.subtype === 'DTA_DI') return ['DTA', 'DI']
  if (params.operationType === 'EXPORTACAO' && params.twoCollections) return COLLECTION_GROUPS
  return null
}

/**
 * Bloco em que o trecho fica, conforme os blocos que valem agora.
 *
 * Um trecho sem bloco (ou com um bloco de outra operação — a pessoa trocou
 * de Importação para Exportação, por exemplo) cai no primeiro bloco. Sem
 * blocos, o trecho não guarda nenhum.
 */
export function normalizeLegGroup(
  group: string | null | undefined,
  groups: LegGroupKey[] | null
): LegGroupKey | null {
  if (!groups) return null
  return groups.includes(group as LegGroupKey) ? (group as LegGroupKey) : groups[0]
}
