'use server'

import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth/require-role'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { notifyUser } from '@/lib/notifications/create-notification'
import { sendNotificationEmail } from '@/lib/email/send-notification-email'
import { uploadDocument } from '@/lib/storage/upload-document'
import { loadGroupMembers } from '@/lib/quotation/load-group'
import { activeGroupId, summarizeGroup, groupCloseError } from '@/lib/quotation/group'
import { isLegGroupKey, type LegGroupKey } from '@/lib/quotation/leg-groups'

const CTE_BUCKET = 'cte-documents'

export type OperationUser = { id: string; name: string; email: string }

/** Usuários da Operação ativos — alimenta o modal "Encaminhar para Operação". */
export async function getOperationUsers(): Promise<OperationUser[]> {
  await requireRole(['ADMIN', 'COMMERCIAL'])
  const supabase = await createClient()
  const { data } = await supabase
    .from('users')
    .select('id, name, email')
    .eq('role', 'OPERATION')
    .eq('active', true)
    .order('name')
  return (data ?? []) as OperationUser[]
}

/** Encaminha uma cotação aprovada para um ou mais usuários da Operação. */
export async function forwardToOperation(
  quotationId: string,
  userIds: string[],
  message?: string
): Promise<{ error?: string }> {
  const profile = await requireRole(['ADMIN', 'COMMERCIAL'])
  if (userIds.length === 0) return { error: 'Selecione ao menos um usuário da Operação.' }

  const supabase = await createClient()
  const { data: quotation } = await supabase
    .from('quotations')
    .select('id, code, status, group_id, group_left_at')
    .eq('id', quotationId)
    .single()
  if (!quotation) return { error: 'Cotação não encontrada.' }

  // Conjunto de clientes (issue #18): a aprovação vale para o conjunto — só
  // segue quando todos aprovaram, e segue todo mundo junto.
  let targets: { id: string; code: string | null }[] = [quotation]
  const groupId = activeGroupId(quotation)
  if (groupId) {
    const members = await loadGroupMembers(supabase, groupId)
    if (!summarizeGroup(members).allApproved) {
      return { error: 'Só dá para encaminhar quando todos os clientes do conjunto aprovaram.' }
    }
    targets = members
  } else if (quotation.status !== 'APROVADA') {
    return { error: 'Só cotações aprovadas podem ser encaminhadas.' }
  }

  for (const target of targets) {
    const { error: updateError } = await supabase
      .from('quotations')
      .update({ status: 'ENCAMINHADA' })
      .eq('id', target.id)
    if (updateError) return { error: 'Não foi possível encaminhar a cotação.' }

    // Grava a mensagem do Comercial no histórico (visível pros dois lados em
    // "Histórico da cotação"), não só no e-mail — registro do evento em si é só
    // um extra de auditoria, não bloqueia o fluxo principal.
    await supabase.from('quotation_events').insert({
      quotation_id: target.id,
      type: 'FORWARDED',
      actor_id: profile.id,
      client_comment: message?.trim() || null,
    })
  }
  // Um aviso só por usuário, mesmo num conjunto: a tela da cotação mostra
  // todos os clientes dele.
  const codes = targets.map((t) => t.code ?? '').join(', ')

  const admin = createAdminClient()
  const { data: settings } = await admin
    .from('app_settings')
    .select('company_name')
    .eq('id', 1)
    .single()
  const companyName = settings?.company_name ?? 'Nova Safra Transportes'
  const dashboardUrl = `${process.env.NEXT_PUBLIC_APP_URL}/cotacoes/${quotationId}/revisar`

  for (const userId of userIds) {
    await notifyUser({ userId, quotationId, type: 'FORWARDED_TO_OPERATION' })
    const { data: user } = await admin
      .from('users')
      .select('name, email, active')
      .eq('id', userId)
      .maybeSingle()
    if (user?.active && user.email) {
      await sendNotificationEmail({
        to: user.email,
        recipientName: user.name,
        quotationCode: codes,
        companyName,
        type: 'FORWARDED_TO_OPERATION',
        comment: message?.trim() || null,
        dashboardUrl,
      })
    }
  }

  revalidatePath(`/cotacoes/${quotationId}/revisar`)
  revalidatePath('/cotacoes')
  return {}
}

/** Operação pede pro Comercial revisar de novo — volta o status pra APROVADA. */
export async function requestRevision(
  quotationId: string,
  observation: string
): Promise<{ error?: string }> {
  const profile = await requireRole(['ADMIN', 'OPERATION'])
  const trimmed = observation.trim()
  if (!trimmed) return { error: 'Escreva uma observação explicando o que precisa ser revisado.' }

  const supabase = await createClient()
  const { data: quotation } = await supabase
    .from('quotations')
    .select('id, code, created_by, status, group_id, group_left_at')
    .eq('id', quotationId)
    .single()
  if (!quotation) return { error: 'Cotação não encontrada.' }
  if (quotation.status !== 'ENCAMINHADA') {
    return { error: 'Só é possível solicitar revisão de cotações encaminhadas.' }
  }

  // Conjunto de clientes (issue #18): a Operação recebeu tudo junto, então a
  // revisão devolve o conjunto inteiro ao Comercial.
  const groupId = activeGroupId(quotation)
  const targets = groupId
    ? (await loadGroupMembers(supabase, groupId)).filter((m) => m.status === 'ENCAMINHADA')
    : [quotation]

  for (const target of targets) {
    // O evento precisa ser gravado ANTES de mudar o status: a policy de insert de
    // quotation_events pra Operação só permite enquanto a cotação ainda está
    // ENCAMINHADA — depois de virar APROVADA, o insert seria barrado pela RLS.
    const { error: eventError } = await supabase.from('quotation_events').insert({
      quotation_id: target.id,
      type: 'REVISION_REQUESTED',
      actor_id: profile.id,
      client_comment: trimmed,
    })
    if (eventError) return { error: 'Não foi possível solicitar a revisão.' }

    // Usa a função dedicada (SECURITY DEFINER) em vez de um update direto — ver
    // migration 0023 pro motivo (a policy genérica de UPDATE não se comportou
    // como esperado nessa transição específica ENCAMINHADA -> APROVADA).
    const { error: updateError } = await supabase.rpc('operation_request_revision', {
      p_quotation_id: target.id,
    })
    if (updateError) return { error: 'Não foi possível solicitar a revisão.' }
  }

  const admin = createAdminClient()
  await notifyUser({ userId: quotation.created_by, quotationId, type: 'REVISION_REQUESTED' })
  const { data: creator } = await admin
    .from('users')
    .select('name, email, active')
    .eq('id', quotation.created_by)
    .maybeSingle()
  if (creator?.active && creator.email) {
    const { data: settings } = await admin
      .from('app_settings')
      .select('company_name')
      .eq('id', 1)
      .single()
    await sendNotificationEmail({
      to: creator.email,
      recipientName: creator.name,
      quotationCode: quotation.code ?? '',
      companyName: settings?.company_name ?? 'Nova Safra Transportes',
      type: 'REVISION_REQUESTED',
      comment: trimmed,
      dashboardUrl: `${process.env.NEXT_PUBLIC_APP_URL}/cotacoes/${quotationId}/revisar`,
    })
  }

  revalidatePath(`/cotacoes/${quotationId}/revisar`)
  revalidatePath('/cotacoes')
  return {}
}

export type CteAttachment = {
  id: string
  file_url: string
  file_name: string | null
  leg_group: LegGroupKey | null
  created_at: string
}

/**
 * Anexa mais um CT-e à cotação (migration 0032).
 *
 * Uma operação pode gerar vários CT-es; numa DTA+DI eles são de etapas
 * diferentes, por isso o anexo pode ser marcado como DTA ou DI — e numa
 * exportação com duas coletas (issue #19), como Coleta 1 ou Coleta 2.
 */
export async function addCte(
  quotationId: string,
  formData: FormData
): Promise<{ error?: string; cte?: CteAttachment }> {
  const profile = await requireRole(['ADMIN', 'OPERATION'])

  const file = formData.get('cte')
  if (!(file instanceof File) || file.size === 0) return { error: 'Selecione o arquivo do CT-e.' }

  const rawGroup = String(formData.get('leg_group') ?? '').trim()
  const legGroup = isLegGroupKey(rawGroup) ? rawGroup : null

  const { url, error: uploadError } = await uploadDocument(CTE_BUCKET, file, `${quotationId}/`)
  if (uploadError || !url) return { error: uploadError ?? 'Não foi possível enviar o CT-e.' }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('quotation_ctes')
    .insert({
      quotation_id: quotationId,
      file_url: url,
      file_name: file.name,
      leg_group: legGroup,
      uploaded_by: profile.id,
    })
    .select('id, file_url, file_name, leg_group, created_at')
    .single()

  if (error || !data) {
    console.error('[addCte] falha ao salvar o anexo:', error)
    return { error: 'Não foi possível salvar o CT-e.' }
  }

  revalidatePath(`/cotacoes/${quotationId}/revisar`)
  return { cte: data as CteAttachment }
}

/** Remove um anexo — só quem enviou (ou um Admin), conforme a policy 0032. */
export async function deleteCte(quotationId: string, cteId: string): Promise<{ error?: string }> {
  await requireRole(['ADMIN', 'OPERATION'])

  const supabase = await createClient()
  const { error } = await supabase.from('quotation_ctes').delete().eq('id', cteId)
  if (error) {
    console.error('[deleteCte] falha ao remover o anexo:', error)
    return { error: 'Não foi possível remover o CT-e.' }
  }

  revalidatePath(`/cotacoes/${quotationId}/revisar`)
  return {}
}

/** Avisa o Comercial responsável que o processo foi encerrado — com o CT-e já
 *  anexado, direto no e-mail. Envolto em try/catch: a cotação já foi encerrada,
 *  então uma falha aqui (ex.: SUPABASE_SERVICE_ROLE_KEY ausente) não pode
 *  derrubar a Server Action e mascarar o encerramento que já aconteceu — só logamos. */
async function notifyQuotationClosed(params: {
  quotationId: string
  code: string | null
  createdBy: string
  cteUrl: string
}): Promise<void> {
  const { quotationId, code, createdBy, cteUrl } = params
  try {
    const admin = createAdminClient()
    await notifyUser({ userId: createdBy, quotationId, type: 'QUOTATION_CLOSED' })
    const { data: creator } = await admin
      .from('users')
      .select('name, email, active')
      .eq('id', createdBy)
      .maybeSingle()
    if (creator?.active && creator.email) {
      const { data: settings } = await admin
        .from('app_settings')
        .select('company_name')
        .eq('id', 1)
        .single()
      const { error: emailError } = await sendNotificationEmail({
        to: creator.email,
        recipientName: creator.name,
        quotationCode: code ?? '',
        companyName: settings?.company_name ?? 'Nova Safra Transportes',
        type: 'QUOTATION_CLOSED',
        dashboardUrl: `${process.env.NEXT_PUBLIC_APP_URL}/cotacoes/${quotationId}/revisar`,
        // O botão do e-mail leva ao primeiro CT-e; os demais ficam na tela da cotação.
        attachmentUrl: cteUrl,
      })
      if (emailError) {
        console.error(
          `[closeQuotation] falha ao enviar e-mail de encerramento (cotação=${quotationId}):`,
          emailError
        )
      }
    } else {
      console.warn(
        `[closeQuotation] comercial ${createdBy} sem e-mail ativo — e-mail de encerramento não enviado (cotação=${quotationId})`
      )
    }
  } catch (notifyErr) {
    console.error(
      `[closeQuotation] falha ao notificar o comercial do encerramento (cotação=${quotationId}):`,
      notifyErr
    )
  }
}

/** Encerra o processo: exige pelo menos um CT-e anexado, status -> CONCLUIDA.
 *  Num conjunto de clientes (issue #18), encerra todos juntos — e só quando
 *  cada cliente tiver o seu CT-e. */
export async function closeQuotation(
  quotationId: string,
  formData: FormData
): Promise<{ error?: string }> {
  const profile = await requireRole(['ADMIN', 'OPERATION'])

  const observation = String(formData.get('observation') ?? '').trim()

  const supabase = await createClient()
  const { data: quotation } = await supabase
    .from('quotations')
    .select('id, code, created_by, status, group_id, group_left_at')
    .eq('id', quotationId)
    .single()
  if (!quotation) return { error: 'Cotação não encontrada.' }
  if (quotation.status !== 'ENCAMINHADA') {
    return { error: 'Só é possível encerrar cotações encaminhadas.' }
  }

  const groupId = activeGroupId(quotation)
  const members = groupId ? await loadGroupMembers(supabase, groupId) : null
  const targets: { id: string; code: string | null }[] = members ?? [quotation]

  // Os CT-es são anexados antes (podem ser vários) — encerrar só confere se
  // cada cotação tem pelo menos um.
  const { data: ctes } = await supabase
    .from('quotation_ctes')
    .select('quotation_id, file_url')
    .in(
      'quotation_id',
      targets.map((t) => t.id)
    )
    .order('created_at')
  const attached = (ctes ?? []) as { quotation_id: string; file_url: string }[]
  const ctesOf = (id: string) => attached.filter((c) => c.quotation_id === id)

  if (members) {
    const closeError = groupCloseError(
      members.map((m) => ({ ...m, cteCount: ctesOf(m.id).length }))
    )
    if (closeError) return { error: closeError }
  } else if (ctesOf(quotationId).length === 0) {
    return { error: 'Anexe pelo menos um CT-e antes de encerrar.' }
  }

  for (const target of targets) {
    const firstCte = ctesOf(target.id)[0].file_url
    // `cte_url` continua guardando o primeiro anexo: é o que as telas antigas e
    // o e-mail de aviso usam como "o CT-e" da cotação.
    const { error: updateError } = await supabase
      .from('quotations')
      .update({ status: 'CONCLUIDA', cte_url: firstCte })
      .eq('id', target.id)
    if (updateError) return { error: 'Não foi possível encerrar o processo.' }

    await supabase.from('quotation_events').insert({
      quotation_id: target.id,
      type: 'CLOSED',
      actor_id: profile.id,
      client_comment: observation || null,
    })
  }

  // Um aviso por cliente: cada e-mail leva o CT-e daquele cliente.
  for (const target of targets) {
    await notifyQuotationClosed({
      quotationId: target.id,
      code: target.code,
      createdBy: quotation.created_by,
      cteUrl: ctesOf(target.id)[0].file_url,
    })
  }

  revalidatePath(`/cotacoes/${quotationId}/revisar`)
  revalidatePath('/cotacoes')
  return {}
}
