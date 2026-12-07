'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { FormMessage } from '@/components/ui/form-message'
import { createNewVersion } from '../version-actions'
import { leaveGroup } from '../group-actions'
import { statusDisplayLabel, statusColorClass } from '@/lib/quotation/status-label'
import { summarizeGroup, groupBaseCode, pendingMemberActions } from '@/lib/quotation/group'
import type { GroupMember } from '@/lib/quotation/load-group'

/**
 * Conjunto de clientes da cotação (issue #18): cada cliente tem o próprio
 * PDF/link/status, e este painel mostra o andamento de todos juntos. Aparece
 * no topo das telas de editar e de revisar.
 *
 * Se um cliente reprova ou não responde, quem decide é o Comercial: nova
 * versão só para ele, ou seguir sem ele.
 */
export function GroupPanel({
  currentId,
  members,
  forOperation,
  linkTarget = 'revisar',
}: {
  currentId: string
  members: GroupMember[]
  forOperation: boolean
  /** Para onde o "Abrir" de cada cliente leva — a mesma tela em que se está. */
  linkTarget?: 'editar' | 'revisar'
}) {
  const [error, setError] = useState<string>()
  const [pending, start] = useTransition()
  const summary = summarizeGroup(members)
  const baseCode = groupBaseCode(members[0]?.code ?? '')

  function handleNewVersion(id: string) {
    setError(undefined)
    start(async () => {
      const res = await createNewVersion(id)
      if (res?.error) setError(res.error)
    })
  }

  function handleLeave(member: GroupMember) {
    const name = member.clientName ?? `cliente ${member.group_letter}`
    if (
      !confirm(
        `Seguir sem ${name}? A cotação ${member.code ?? ''} continua existindo, mas sai do conjunto e deixa de travar o encaminhamento dos outros clientes.`
      )
    )
      return
    setError(undefined)
    start(async () => {
      const res = await leaveGroup(member.id, currentId)
      if (res?.error) setError(res.error)
    })
  }

  let message: string
  if (forOperation) {
    message = 'Anexe o CT-e de cada cliente. O conjunto é encerrado de uma vez só.'
  } else if (summary.allClosed) {
    message = 'Processo concluído para todos os clientes.'
  } else if (summary.allForwarded) {
    message = 'O conjunto está com a Operação.'
  } else if (summary.allApproved) {
    message = 'Todos os clientes aprovaram — o conjunto já pode seguir para a Operação.'
  } else if (summary.rejected > 0) {
    message =
      summary.rejected === 1
        ? 'Um cliente reprovou. Decida: fazer uma nova versão só para ele, ou seguir sem ele.'
        : `${summary.rejected} clientes reprovaram. Para cada um, decida: nova versão ou seguir sem ele.`
  } else {
    const pendingCount = summary.total - summary.approved
    message = `${summary.approved} de ${summary.total} clientes aprovaram. O conjunto só segue para a Operação quando ${pendingCount === 1 ? 'o último aprovar' : 'todos aprovarem'} — se algum não responder, você pode fazer uma nova versão para ele ou seguir sem ele.`
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-slate-800">
          Cotação com {members.length} clientes · {baseCode}
        </span>
        <span className="text-xs text-slate-500">
          Cada cliente recebe o seu próprio PDF e link.
        </span>
      </div>

      <p
        className={
          summary.rejected > 0 && !forOperation
            ? 'text-sm text-red-700'
            : summary.allApproved && !forOperation
              ? 'text-sm text-emerald-700'
              : 'text-sm text-slate-600'
        }
      >
        {message}
      </p>

      <div className="flex flex-col divide-y divide-slate-100 rounded-md border border-slate-200">
        {members.map((member) => {
          const isCurrent = member.id === currentId
          const actions = forOperation
            ? { newVersion: false, leave: false }
            : pendingMemberActions(member.status)
          return (
            <div key={member.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
              <span className="bg-brand-50 text-brand-700 flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold">
                {member.group_letter ?? '?'}
              </span>
              <span className="min-w-40 flex-1 text-sm text-slate-800">
                {member.clientName ?? 'Cliente'}
                <span className="ml-2 text-xs text-slate-400">{member.code}</span>
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${statusColorClass(
                  member.status,
                  member.hasBeenRevised,
                  forOperation
                )}`}
              >
                {statusDisplayLabel(member.status, member.hasBeenRevised, forOperation)}
              </span>
              {actions.newVersion && (
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() => handleNewVersion(member.id)}
                >
                  Nova versão
                </Button>
              )}
              {actions.leave && (
                <Button variant="secondary" disabled={pending} onClick={() => handleLeave(member)}>
                  Seguir sem este cliente
                </Button>
              )}
              {isCurrent ? (
                <span className="text-xs font-medium text-slate-400">(aberta)</span>
              ) : (
                <Link
                  href={`/cotacoes/${member.id}/${forOperation ? 'revisar' : linkTarget}`}
                  className="text-brand-700 hover:text-brand-800 text-sm font-medium"
                >
                  Abrir
                </Link>
              )}
            </div>
          )
        })}
      </div>

      {error && <FormMessage type="error">{error}</FormMessage>}
    </div>
  )
}
