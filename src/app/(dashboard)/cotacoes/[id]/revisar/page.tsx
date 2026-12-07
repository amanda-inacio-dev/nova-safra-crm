import { notFound } from 'next/navigation'
import { requireRole } from '@/lib/auth/require-role'
import { createClient } from '@/lib/supabase/server'
import { RevisarPdfPanel, type QuotationEvent, type VersionSummary } from './revisar-panel'
import { getOperationUsers, type CteAttachment } from '../operation-actions'
import { clientEmailOptions, type ClientEmailOption } from '@/lib/quotation/client-emails'
import { getEmailTemplate } from '@/lib/email-templates/get-template'
import { loadGroupMembers } from '@/lib/quotation/load-group'
import { activeGroupId } from '@/lib/quotation/group'
import { loadCteGroups } from '@/lib/quotation/load-cte-groups'
import type { GroupCtes } from './operation-panel'
import type { QuotationStatus } from '@/types'

/**
 * Gerar o PDF sobe um Chrome headless — na Vercel isso passa fácil dos 10s
 * padrão numa execução "fria". 60s é o teto do plano Hobby e vale para todas
 * as Server Actions desta página (é aqui que o botão "Gerar PDF" vive).
 */
export const maxDuration = 60

export default async function RevisarQuotationPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const profile = await requireRole(['ADMIN', 'COMMERCIAL', 'OPERATION'])
  const { id } = await params

  const supabase = await createClient()
  const [{ data }, { data: eventsData }, { data: userRow }] = await Promise.all([
    supabase
      .from('quotations')
      .select(
        'id, code, status, pdf_url, version, parent_id, group_id, group_left_at, cte_url, client_id, operation_type, operation_subtype, client_response_alert_enabled, client_response_alert_days, client_response_alert_sent_at, client:clients(name, contact_name, email)'
      )
      .eq('id', id)
      .single(),
    supabase
      .from('quotation_events')
      .select('type, client_comment, created_at')
      .eq('quotation_id', id)
      .order('created_at', { ascending: false }),
    supabase.from('users').select('signature_url').eq('id', profile.id).single(),
  ])

  if (!data) notFound()
  const events = (eventsData ?? []) as QuotationEvent[]

  const rootId = data.parent_id ?? data.id
  const { data: familyData } = await supabase
    .from('quotations')
    .select('id, code, version, status')
    .or(`id.eq.${rootId},parent_id.eq.${rootId}`)
    .order('version', { ascending: true })
  const versions = (familyData ?? []) as VersionSummary[]

  const operationUsers =
    profile.role !== 'OPERATION' && data.status === 'APROVADA' ? await getOperationUsers() : []

  // CT-es anexados (migration 0032). Se ela ainda não foi aplicada, a consulta
  // falha e a tela abre sem a lista, em vez de quebrar.
  const { data: ctesData } = await supabase
    .from('quotation_ctes')
    .select('id, file_url, file_name, leg_group, created_at')
    .eq('quotation_id', id)
    .order('created_at')
  const ctes = (ctesData ?? []) as CteAttachment[]

  // Conjunto de clientes (issue #18). A Operação anexa o CT-e de cada cliente
  // nesta mesma tela, então ela recebe os anexos de todos os membros.
  const groupId = activeGroupId(data)
  const groupMembers = groupId ? await loadGroupMembers(supabase, groupId) : []

  // Etapa de cada CT-e: DTA/DI ou Coleta 1/2 (issue #19), conforme os trechos.
  const cteGroupsById = await loadCteGroups(supabase, [data.id, ...groupMembers.map((m) => m.id)], {
    operationType: data.operation_type,
    subtype: data.operation_subtype,
  })
  const cteGroups = cteGroupsById[data.id] ?? null

  let groupCtes: GroupCtes[] = []
  if (profile.role === 'OPERATION' && groupMembers.length > 0) {
    const { data: allCtes } = await supabase
      .from('quotation_ctes')
      .select('id, quotation_id, file_url, file_name, leg_group, created_at')
      .in(
        'quotation_id',
        groupMembers.map((m) => m.id)
      )
      .order('created_at')
    const rows = (allCtes ?? []) as (CteAttachment & { quotation_id: string })[]
    groupCtes = groupMembers.map((member) => ({
      member,
      ctes: rows.filter((c) => c.quotation_id === member.id),
      cteGroups: cteGroupsById[member.id] ?? null,
    }))
  }

  // Destinatários possíveis: contato principal + adicionais (migration 0028).
  // A Operação não envia cotação ao cliente, então nem carrega essa lista.
  const client = data.client as unknown as {
    name: string
    contact_name: string | null
    email: string | null
  } | null
  let clientEmails: ClientEmailOption[] = []
  if (profile.role !== 'OPERATION') {
    const { data: contactsData } = await supabase
      .from('client_contacts')
      .select('name, email, role')
      .eq('client_id', data.client_id)
      .order('created_at')
    clientEmails = clientEmailOptions(client ?? {}, contactsData ?? [])
  }

  // Texto padrão do modal "Solicitar retorno" (issue #17) — só faz sentido pra
  // quem envia cotação, a Operação nem vê o botão.
  const followUpTemplate =
    profile.role !== 'OPERATION' ? await getEmailTemplate('client_followup_request') : null

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Revisar cotação {data.code}</h1>
        <p className="mt-1 text-slate-500">
          {profile.role === 'OPERATION'
            ? 'Confira o documento e siga com o processo.'
            : 'Gere o PDF, confira o resultado e confirme para avançar a cotação.'}
        </p>
      </div>

      <RevisarPdfPanel
        quotationId={data.id}
        status={data.status as QuotationStatus}
        initialPdfUrl={data.pdf_url}
        events={events}
        initialSignatureUrl={userRow?.signature_url ?? null}
        version={data.version}
        versions={versions}
        role={profile.role}
        cteUrl={data.cte_url}
        operationUsers={operationUsers}
        clientEmails={clientEmails}
        ctes={ctes}
        cteGroups={cteGroups}
        initialAlertEnabled={data.client_response_alert_enabled ?? false}
        initialAlertDays={data.client_response_alert_days ?? null}
        noResponseAlertSent={Boolean(data.client_response_alert_sent_at)}
        initialFollowUpMessage={followUpTemplate?.body ?? ''}
        groupMembers={groupMembers}
        groupCtes={groupCtes}
      />
    </div>
  )
}
