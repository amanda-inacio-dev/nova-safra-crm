import 'server-only'
import { hasTwoCollections, legGroupsFor, type LegGroupKey } from './leg-groups'
import type { createClient } from '@/lib/supabase/server'
import type { OperationType } from '@/types'

type Supabase = Awaited<ReturnType<typeof createClient>>

/**
 * Blocos em que o CT-e de cada cotação pode ser marcado (DTA/DI ou
 * Coleta 1/2), por id. A exportação só tem coletas quando os trechos dela
 * foram divididos — por isso olha os trechos de cada uma.
 */
export async function loadCteGroups(
  supabase: Supabase,
  quotationIds: string[],
  operation: { operationType: string | null; subtype: string | null }
): Promise<Record<string, LegGroupKey[] | null>> {
  if (quotationIds.length === 0) return {}

  const { data } = await supabase
    .from('quotation_legs')
    .select('quotation_id, leg_group')
    .in('quotation_id', quotationIds)
  const legs = (data ?? []) as { quotation_id: string; leg_group: string | null }[]

  return Object.fromEntries(
    quotationIds.map((id) => [
      id,
      legGroupsFor({
        operationType: operation.operationType as OperationType | null,
        subtype: operation.subtype,
        twoCollections: hasTwoCollections(
          legs.filter((l) => l.quotation_id === id).map((l) => ({ legGroup: l.leg_group }))
        ),
      }),
    ])
  )
}
