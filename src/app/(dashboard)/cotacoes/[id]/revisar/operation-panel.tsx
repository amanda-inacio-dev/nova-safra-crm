'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FormMessage } from '@/components/ui/form-message'
import { requestRevision, closeQuotation, type CteAttachment } from '../operation-actions'
import { CteAttachments } from './cte-attachments'
import type { GroupMember } from '@/lib/quotation/load-group'
import type { LegGroupKey } from '@/lib/quotation/leg-groups'
import type { QuotationStatus } from '@/types'

/** CT-es de um cliente do conjunto (issue #18), com os blocos da cotação dele. */
export type GroupCtes = {
  member: GroupMember
  ctes: CteAttachment[]
  cteGroups: LegGroupKey[] | null
}

/** CT-es da cotação — num conjunto, um bloco por cliente, todos na mesma tela. */
function CteBlocks({
  quotationId,
  ctes,
  groupCtes,
  canEdit,
  cteGroups,
}: {
  quotationId: string
  ctes: CteAttachment[]
  groupCtes: GroupCtes[]
  canEdit: boolean
  cteGroups: LegGroupKey[] | null
}) {
  if (groupCtes.length === 0) {
    return (
      <CteAttachments
        quotationId={quotationId}
        initial={ctes}
        canEdit={canEdit}
        groups={cteGroups}
      />
    )
  }
  return (
    <div className="flex flex-col gap-3">
      {groupCtes.map(({ member, ctes: memberCtes, cteGroups: memberGroups }) => (
        <div key={member.id} className="flex flex-col gap-1">
          <span className="text-sm font-medium text-slate-700">
            Cliente {member.group_letter} · {member.clientName ?? 'Cliente'}{' '}
            <span className="text-xs font-normal text-slate-400">{member.code}</span>
          </span>
          <CteAttachments
            quotationId={member.id}
            initial={memberCtes}
            canEdit={canEdit}
            groups={memberGroups}
          />
        </div>
      ))}
    </div>
  )
}

/** Ações da Operação: solicitar revisão ou encerrar com CT-e — só faz sentido
 *  enquanto a cotação está ENCAMINHADA; depois de CONCLUIDA vira só leitura. */
export function OperationPanel({
  quotationId,
  status,
  cteUrl,
  ctes,
  cteGroups,
  groupCtes,
}: {
  quotationId: string
  status: QuotationStatus
  cteUrl: string | null
  ctes: CteAttachment[]
  cteGroups: LegGroupKey[] | null
  /** Conjunto de clientes: CT-es de cada um (vazio quando é um cliente só). */
  groupCtes: GroupCtes[]
}) {
  const isGroup = groupCtes.length > 0
  const router = useRouter()
  const [revisionText, setRevisionText] = useState('')
  const [closeObservation, setCloseObservation] = useState('')
  const [error, setError] = useState<string>()
  const [requesting, startRequesting] = useTransition()
  const [closing, startClosing] = useTransition()

  if (status === 'CONCLUIDA') {
    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <p className="font-medium">Processo encerrado.</p>
          {ctes.length === 0 && cteUrl && (
            <a
              href={cteUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-block underline"
            >
              Ver CT-e
            </a>
          )}
        </div>
        {/* Depois de encerrada, os anexos ficam só para consulta. */}
        <CteBlocks
          quotationId={quotationId}
          ctes={ctes}
          groupCtes={groupCtes}
          canEdit={false}
          cteGroups={cteGroups}
        />
      </div>
    )
  }

  if (status !== 'ENCAMINHADA') return null

  function handleRequestRevision() {
    setError(undefined)
    startRequesting(async () => {
      const res = await requestRevision(quotationId, revisionText)
      if (res?.error) {
        setError(res.error)
        return
      }
      // Depois de pedir revisão, a cotação sai de ENCAMINHADA — a Operação não
      // enxerga mais essa cotação (RLS), então a própria página atual pararia
      // de carregar (404) se ficássemos nela. Volta pra lista, que já reflete
      // a saída dela.
      window.alert('Revisão solicitada! O Comercial foi avisado.')
      router.push('/cotacoes')
    })
  }

  function handleClose() {
    setError(undefined)
    // Os CT-es são anexados no bloco acima (podem ser vários) — encerrar só
    // confirma; o servidor recusa se não houver nenhum anexado.
    const formData = new FormData()
    formData.set('observation', closeObservation)
    startClosing(async () => {
      const res = await closeQuotation(quotationId, formData)
      if (res?.error) setError(res.error)
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <FormMessage type="error">{error}</FormMessage>}

      <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-4">
        <label htmlFor="revision-obs" className="text-sm font-medium text-slate-700">
          Solicitar revisão ao Comercial
        </label>
        <Textarea
          id="revision-obs"
          rows={3}
          value={revisionText}
          onChange={(e) => setRevisionText(e.target.value)}
          placeholder="Explique o que precisa ser ajustado…"
        />
        <div>
          <Button
            onClick={handleRequestRevision}
            disabled={requesting || !revisionText.trim()}
            variant="secondary"
          >
            {requesting ? 'Enviando…' : 'Solicitar revisão'}
          </Button>
        </div>
      </div>

      <CteBlocks
        quotationId={quotationId}
        ctes={ctes}
        groupCtes={groupCtes}
        canEdit
        cteGroups={cteGroups}
      />

      <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-4">
        <span className="text-sm font-medium text-slate-700">
          {isGroup ? 'Encerrar o conjunto' : 'Encerrar processo'}
        </span>
        <p className="text-xs text-slate-400">
          {isGroup
            ? 'Anexe o CT-e de cada cliente acima — o conjunto é encerrado de uma vez, para todos.'
            : 'Anexe os CT-es no bloco acima — é preciso pelo menos um para encerrar.'}
        </p>
        <Textarea
          rows={2}
          value={closeObservation}
          onChange={(e) => setCloseObservation(e.target.value)}
          placeholder="Observação (opcional)"
        />
        <div>
          <Button onClick={handleClose} disabled={closing}>
            {closing ? 'Encerrando…' : isGroup ? 'Encerrar conjunto' : 'Encerrar processo'}
          </Button>
        </div>
      </div>
    </div>
  )
}
