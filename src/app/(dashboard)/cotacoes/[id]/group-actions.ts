'use server'

import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth/require-role'
import { createClient } from '@/lib/supabase/server'
import { pendingMemberActions } from '@/lib/quotation/group'
import type { QuotationStatus } from '@/types'

/**
 * "Seguir sem este cliente" (issue #18): quando um cliente do conjunto
 * reprova ou não responde, o Comercial pode tirá-lo do conjunto e seguir
 * com os demais.
 *
 * A cotação dele continua existindo (com o código e o histórico), só deixa
 * de travar o encaminhamento dos outros. Sai a família inteira de versões,
 * senão uma versão antiga continuaria aparecendo no conjunto.
 *
 * O `group_id` é mantido de propósito: no Dashboard o conjunto continua
 * contando como uma cotação só (mesma operação, outro tomador de serviço).
 */
export async function leaveGroup(
  quotationId: string,
  /** Cotação aberta na tela — é ela que é atualizada depois da ação. */
  currentId: string
): Promise<{ error?: string }> {
  await requireRole(['ADMIN', 'COMMERCIAL'])
  const supabase = await createClient()

  const { data: quotation } = await supabase
    .from('quotations')
    .select('id, parent_id, status, group_id, group_left_at')
    .eq('id', quotationId)
    .single()
  if (!quotation?.group_id || quotation.group_left_at) {
    return { error: 'Esta cotação não faz parte de um conjunto.' }
  }
  if (!pendingMemberActions(quotation.status as QuotationStatus).leave) {
    return {
      error:
        quotation.status === 'APROVADA'
          ? 'Este cliente já aprovou — ele não está travando o conjunto.'
          : 'Este cliente já seguiu para a Operação junto com o conjunto.',
    }
  }

  const rootId = quotation.parent_id ?? quotation.id
  const { error } = await supabase
    .from('quotations')
    .update({ group_left_at: new Date().toISOString() })
    .eq('group_id', quotation.group_id)
    .or(`id.eq.${rootId},parent_id.eq.${rootId}`)
  if (error) return { error: 'Não foi possível tirar o cliente do conjunto.' }

  // O quadro do conjunto aparece nas duas telas da cotação.
  revalidatePath(`/cotacoes/${currentId}/revisar`)
  revalidatePath(`/cotacoes/${currentId}/editar`)
  revalidatePath('/cotacoes')
  return {}
}
