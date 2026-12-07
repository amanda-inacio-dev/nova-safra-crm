import 'server-only'
import { currentGroupMembers } from './group'
import type { createClient } from '@/lib/supabase/server'
import type { QuotationStatus } from '@/types'

type Supabase = Awaited<ReturnType<typeof createClient>>

export type GroupMember = {
  id: string
  code: string | null
  status: QuotationStatus
  version: number
  parent_id: string | null
  created_at: string
  group_letter: string | null
  client_id: string
  clientName: string | null
  /** Passou por "Solicitar revisão" da Operação (muda o rótulo do status). */
  hasBeenRevised: boolean
}

type RawMember = Omit<GroupMember, 'clientName' | 'hasBeenRevised'> & {
  client: { name: string } | null
}

/**
 * Clientes atuais de um conjunto (issue #18): a versão mais recente de cada
 * um, em ordem de letra, sem os que saíram ("Seguir sem este cliente").
 * Respeita a RLS de quem chama — a Operação, por exemplo, só enxerga os
 * membros que estão com ela.
 */
export async function loadGroupMembers(
  supabase: Supabase,
  groupId: string
): Promise<GroupMember[]> {
  const { data } = await supabase
    .from('quotations')
    .select(
      'id, code, status, version, parent_id, created_at, group_letter, client_id, client:clients(name)'
    )
    .eq('group_id', groupId)
    .is('group_left_at', null)

  const members = currentGroupMembers((data ?? []) as unknown as RawMember[])
  if (members.length === 0) return []

  const { data: events } = await supabase
    .from('quotation_events')
    .select('quotation_id')
    .eq('type', 'REVISION_REQUESTED')
    .in(
      'quotation_id',
      members.map((m) => m.id)
    )
  const revised = new Set(((events ?? []) as { quotation_id: string }[]).map((e) => e.quotation_id))

  return members.map(({ client, ...member }) => ({
    ...member,
    clientName: client?.name ?? null,
    hasBeenRevised: revised.has(member.id),
  }))
}
