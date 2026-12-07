import { collapseVersions, type VersionedRow } from './version'
import type { QuotationStatus } from '@/types'

/**
 * Cotação com vários clientes (issue #18).
 *
 * Cada cliente é uma cotação completa — PDF, link do portal, status e CT-e
 * próprios — e o que une os clientes é o `group_id`. Regras do conjunto,
 * combinadas com a usuária:
 *
 * - Mesmo número, uma letra por cliente: NS_IMP_0023-A, NS_IMP_0023-B.
 * - A aprovação vale para o conjunto: só dá para encaminhar à Operação
 *   quando TODOS os clientes aprovaram.
 * - Se um cliente reprova, o Comercial decide: faz uma nova versão só para
 *   ele ou segue sem ele (o cliente sai do conjunto).
 * - A Operação recebe o conjunto junto e só encerra quando cada cliente
 *   tiver pelo menos um CT-e.
 */

/** Limite de clientes por conjunto (uma letra de A a Z para cada). */
export const MAX_GROUP_CLIENTS = 26

/** Letra do cliente pela posição: 0 → A, 1 → B... */
export function groupLetter(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_GROUP_CLIENTS) {
    throw new Error(`Posição inválida no conjunto: ${index}`)
  }
  return String.fromCharCode(65 + index)
}

/** Código de um cliente do conjunto: NS_IMP_0023 + B → NS_IMP_0023-B. */
export function groupMemberCode(baseCode: string, letter: string): string {
  return `${baseCode}-${letter}`
}

/** Número do conjunto, sem letra nem versão: NS_IMP_0023-B-v2 → NS_IMP_0023. */
export function groupBaseCode(code: string): string {
  return code.replace(/-[A-Z](-v\d+)?$/i, '')
}

/**
 * Conjunto em que a cotação está participando agora — null se ela é de um
 * cliente só ou se o cliente saiu do conjunto ("Seguir sem este cliente").
 */
export function activeGroupId(q: {
  group_id?: string | null
  group_left_at?: string | null
}): string | null {
  return q.group_id && !q.group_left_at ? q.group_id : null
}

/** Confere a lista de clientes escolhida no formulário. Devolve o erro ou null. */
export function validateGroupClients(clientIds: string[]): string | null {
  if (clientIds.length === 0) return 'Selecione o cliente.'
  if (clientIds.some((id) => !id)) return 'Selecione o cliente de todas as abas.'
  if (new Set(clientIds).size !== clientIds.length) {
    return 'O mesmo cliente foi escolhido mais de uma vez.'
  }
  if (clientIds.length > MAX_GROUP_CLIENTS) {
    return `Uma cotação pode ter no máximo ${MAX_GROUP_CLIENTS} clientes.`
  }
  return null
}

export type GroupMemberRow = VersionedRow & { group_letter: string | null }

/**
 * Membros atuais do conjunto: a versão mais recente de cada cliente, em
 * ordem de letra. (Uma nova versão de um cliente continua no conjunto e
 * substitui a anterior.)
 */
export function currentGroupMembers<T extends GroupMemberRow>(rows: T[]): T[] {
  return collapseVersions(rows).sort((a, b) =>
    (a.group_letter ?? '').localeCompare(b.group_letter ?? '')
  )
}

export type GroupSummary = {
  total: number
  approved: number
  /** Clientes que reprovaram — o Comercial precisa decidir o que fazer. */
  rejected: number
  /** Ainda sem decisão do cliente (rascunho, pronta ou aguardando). */
  waiting: number
  /** Todos aprovaram: o conjunto pode seguir para a Operação. */
  allApproved: boolean
  /** O conjunto já está com a Operação. */
  allForwarded: boolean
  allClosed: boolean
}

const WAITING_STATUSES: QuotationStatus[] = ['RASCUNHO', 'PRONTA', 'AGUARDANDO_CLIENTE']

export function summarizeGroup(members: { status: QuotationStatus }[]): GroupSummary {
  const count = (statuses: QuotationStatus[]) =>
    members.filter((m) => statuses.includes(m.status)).length
  const total = members.length
  const approved = count(['APROVADA'])
  return {
    total,
    approved,
    rejected: count(['REPROVADA']),
    waiting: count(WAITING_STATUSES),
    allApproved: total > 0 && approved === total,
    allForwarded: total > 0 && count(['ENCAMINHADA']) === total,
    allClosed: total > 0 && count(['CONCLUIDA']) === total,
  }
}

/** Ordem do ciclo da cotação, do começo ao fim (Recusada fica de fora: é um desvio). */
const STATUS_PROGRESS: QuotationStatus[] = [
  'RASCUNHO',
  'PRONTA',
  'AGUARDANDO_CLIENTE',
  'APROVADA',
  'ENCAMINHADA',
  'CONCLUIDA',
]

/**
 * Status do conjunto visto como UMA cotação (Dashboard).
 *
 * - Algum cliente recusou (e continua no conjunto) → Recusada: o Comercial
 *   ainda precisa decidir o que fazer.
 * - Senão, vale o cliente mais atrasado: o conjunto só está "aprovado"
 *   quando todos aprovaram, só está "enviado" quando todos receberam etc.
 */
export function groupStatus(statuses: QuotationStatus[]): QuotationStatus {
  if (statuses.includes('REPROVADA')) return 'REPROVADA'
  const ranks = statuses.map((s) => STATUS_PROGRESS.indexOf(s)).filter((r) => r >= 0)
  return ranks.length > 0 ? STATUS_PROGRESS[Math.min(...ranks)] : 'RASCUNHO'
}

export type GroupableRow = {
  status: QuotationStatus
  created_at: string
  group_id?: string | null
  group_left_at?: string | null
}

/**
 * Junta os clientes de um mesmo conjunto numa linha só — no Dashboard o
 * conjunto conta como UMA cotação (é a mesma operação, com mais de um
 * tomador de serviço). Recebe as linhas já com as versões colapsadas.
 *
 * O cliente que saiu do conjunto continua sendo a mesma operação (não conta
 * de novo), mas não pesa no status — senão uma recusa já resolvida travaria
 * o conjunto para sempre.
 */
export function collapseGroups<T extends GroupableRow>(rows: T[]): T[] {
  const groups = new Map<string, T[]>()
  const order: (T | string)[] = []

  for (const row of rows) {
    if (!row.group_id) {
      order.push(row)
      continue
    }
    const members = groups.get(row.group_id)
    if (members) members.push(row)
    else {
      groups.set(row.group_id, [row])
      order.push(row.group_id)
    }
  }

  return order.map((entry) => {
    if (typeof entry !== 'string') return entry
    const members = groups.get(entry)!
    const active = members.filter((m) => !m.group_left_at)
    const basis = active.length > 0 ? active : members
    const createdAt = members.map((m) => m.created_at).sort()[0]
    return {
      ...members[0],
      status: groupStatus(basis.map((m) => m.status)),
      created_at: createdAt,
    }
  })
}

/** Um cliente só pode sair do conjunto antes de ir para a Operação. */
export function canLeaveGroup(status: QuotationStatus): boolean {
  return status !== 'ENCAMINHADA' && status !== 'CONCLUIDA'
}

/**
 * Ações que o Comercial tem para um cliente que está travando o conjunto —
 * não só quando ele recusa, mas também quando ele não responde (pedido da
 * usuária). Quem já aprovou não trava nada, então não recebe ação.
 *
 * - Nova versão: depois de enviada ao cliente (um rascunho é só editar).
 * - Seguir sem este cliente: a qualquer momento antes de aprovar.
 */
export function pendingMemberActions(status: QuotationStatus): {
  newVersion: boolean
  leave: boolean
} {
  const blocking = canLeaveGroup(status) && status !== 'APROVADA'
  return {
    newVersion: blocking && status !== 'RASCUNHO',
    leave: blocking,
  }
}

/** Nome do cliente no conjunto para mensagens: "B (Cooxupé)". */
export function memberLabel(member: { group_letter: string | null; clientName: string | null }) {
  const letter = member.group_letter ?? '?'
  return member.clientName ? `${letter} (${member.clientName})` : letter
}

/**
 * Confere se a Operação pode encerrar o conjunto: todos ainda com ela e
 * cada cliente com pelo menos um CT-e. Devolve o erro ou null.
 */
export function groupCloseError(
  members: {
    status: QuotationStatus
    cteCount: number
    group_letter: string | null
    clientName: string | null
  }[]
): string | null {
  if (members.length === 0) return 'Cotação não encontrada.'
  if (members.some((m) => m.status !== 'ENCAMINHADA')) {
    return 'Só é possível encerrar quando todos os clientes do conjunto estão com a Operação.'
  }
  const missing = members.filter((m) => m.cteCount === 0)
  if (missing.length > 0) {
    return `Anexe o CT-e de: ${missing.map(memberLabel).join(', ')}.`
  }
  return null
}
