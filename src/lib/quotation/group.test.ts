import { describe, it, expect } from 'vitest'
import {
  groupLetter,
  groupMemberCode,
  groupBaseCode,
  validateGroupClients,
  currentGroupMembers,
  summarizeGroup,
  canLeaveGroup,
  pendingMemberActions,
  groupCloseError,
  groupStatus,
  collapseGroups,
  activeGroupId,
  MAX_GROUP_CLIENTS,
} from './group'
import { versionedCode } from './version'
import type { QuotationStatus } from '@/types'

describe('groupLetter / groupMemberCode', () => {
  it('numera os clientes de A em diante', () => {
    expect(groupLetter(0)).toBe('A')
    expect(groupLetter(1)).toBe('B')
    expect(groupLetter(25)).toBe('Z')
  })

  it('recusa posição fora de A–Z', () => {
    expect(() => groupLetter(-1)).toThrow()
    expect(() => groupLetter(26)).toThrow()
  })

  it('monta o código do cliente com a letra', () => {
    expect(groupMemberCode('NS_IMP_0023', 'B')).toBe('NS_IMP_0023-B')
  })

  it('tira letra e versão para mostrar o número do conjunto', () => {
    expect(groupBaseCode('NS_IMP_0023-B')).toBe('NS_IMP_0023')
    expect(groupBaseCode('NS_IMP_0023-B-v2')).toBe('NS_IMP_0023')
  })

  it('a nova versão de um cliente mantém a letra antes do sufixo de versão', () => {
    expect(versionedCode('NS_IMP_0023-B', 2)).toBe('NS_IMP_0023-B-v2')
    expect(versionedCode('NS_IMP_0023-B-v2', 3)).toBe('NS_IMP_0023-B-v3')
  })
})

describe('validateGroupClients', () => {
  it('aceita um ou vários clientes diferentes', () => {
    expect(validateGroupClients(['a'])).toBeNull()
    expect(validateGroupClients(['a', 'b', 'c'])).toBeNull()
  })

  it('não deixa salvar sem cliente', () => {
    expect(validateGroupClients([])).toMatch(/Selecione/)
    expect(validateGroupClients(['a', ''])).toMatch(/todas as abas/)
  })

  it('não deixa repetir o mesmo cliente', () => {
    expect(validateGroupClients(['a', 'b', 'a'])).toMatch(/mais de uma vez/)
  })

  it('limita a quantidade de clientes às letras disponíveis', () => {
    const ids = Array.from({ length: MAX_GROUP_CLIENTS + 1 }, (_, i) => `c${i}`)
    expect(validateGroupClients(ids)).toMatch(/no máximo/)
  })
})

describe('currentGroupMembers', () => {
  const row = (id: string, letter: string, version = 1, parent_id: string | null = null) => ({
    id,
    parent_id,
    version,
    created_at: `2026-10-0${version}T00:00:00Z`,
    group_letter: letter,
  })

  it('fica com a versão mais recente de cada cliente, em ordem de letra', () => {
    const members = currentGroupMembers([row('b1', 'B'), row('a1', 'A'), row('b2', 'B', 2, 'b1')])
    expect(members.map((m) => m.id)).toEqual(['a1', 'b2'])
  })
})

describe('summarizeGroup', () => {
  const members = (...statuses: QuotationStatus[]) => statuses.map((status) => ({ status }))

  it('só libera para a Operação quando todos aprovaram', () => {
    expect(summarizeGroup(members('APROVADA', 'APROVADA')).allApproved).toBe(true)
    expect(summarizeGroup(members('APROVADA', 'AGUARDANDO_CLIENTE')).allApproved).toBe(false)
    expect(summarizeGroup(members('APROVADA', 'REPROVADA')).allApproved).toBe(false)
  })

  it('conta quem aprovou, reprovou e ainda não respondeu', () => {
    const summary = summarizeGroup(members('APROVADA', 'REPROVADA', 'AGUARDANDO_CLIENTE', 'PRONTA'))
    expect(summary).toMatchObject({ total: 4, approved: 1, rejected: 1, waiting: 2 })
  })

  it('conjunto vazio nunca está aprovado', () => {
    expect(summarizeGroup([]).allApproved).toBe(false)
  })

  it('reconhece o conjunto encaminhado e concluído', () => {
    expect(summarizeGroup(members('ENCAMINHADA', 'ENCAMINHADA')).allForwarded).toBe(true)
    expect(summarizeGroup(members('CONCLUIDA', 'CONCLUIDA')).allClosed).toBe(true)
  })
})

describe('groupStatus', () => {
  it('só está aprovado quando todos aprovaram', () => {
    expect(groupStatus(['APROVADA', 'APROVADA'])).toBe('APROVADA')
    expect(groupStatus(['APROVADA', 'AGUARDANDO_CLIENTE'])).toBe('AGUARDANDO_CLIENTE')
  })

  it('só está enviado quando todos receberam', () => {
    expect(groupStatus(['AGUARDANDO_CLIENTE', 'RASCUNHO'])).toBe('RASCUNHO')
  })

  it('uma recusa ainda não resolvida marca o conjunto como recusado', () => {
    expect(groupStatus(['APROVADA', 'REPROVADA'])).toBe('REPROVADA')
  })

  it('segue para Operação e conclui junto', () => {
    expect(groupStatus(['ENCAMINHADA', 'ENCAMINHADA'])).toBe('ENCAMINHADA')
    expect(groupStatus(['CONCLUIDA', 'CONCLUIDA'])).toBe('CONCLUIDA')
  })
})

describe('collapseGroups (Dashboard)', () => {
  type Row = {
    id: string
    status: QuotationStatus
    created_at: string
    group_id: string | null
    group_left_at: string | null
  }
  const row = (
    id: string,
    status: QuotationStatus,
    group_id: string | null = null,
    group_left_at: string | null = null,
    created_at = '2026-10-01T10:00:00Z'
  ): Row => ({ id, status, created_at, group_id, group_left_at })

  it('o conjunto conta como UMA cotação; as avulsas continuam contando uma cada', () => {
    const rows = collapseGroups([
      row('avulsa-1', 'APROVADA'),
      row('a', 'APROVADA', 'g1'),
      row('b', 'APROVADA', 'g1'),
      row('avulsa-2', 'RASCUNHO'),
    ])
    expect(rows.map((r) => r.id)).toEqual(['avulsa-1', 'a', 'avulsa-2'])
    expect(rows[1].status).toBe('APROVADA')
  })

  it('conjunto com um cliente ainda sem resposta fica aguardando', () => {
    const [group] = collapseGroups([
      row('a', 'APROVADA', 'g1'),
      row('b', 'AGUARDANDO_CLIENTE', 'g1'),
    ])
    expect(group.status).toBe('AGUARDANDO_CLIENTE')
  })

  it('cliente que saiu não conta de novo nem trava o status', () => {
    const rows = collapseGroups([
      row('a', 'ENCAMINHADA', 'g1'),
      row('b', 'REPROVADA', 'g1', '2026-10-02T00:00:00Z'),
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0].status).toBe('ENCAMINHADA')
  })

  it('usa a data do primeiro cliente criado', () => {
    const [group] = collapseGroups([
      row('a', 'RASCUNHO', 'g1', null, '2026-10-05T00:00:00Z'),
      row('b', 'RASCUNHO', 'g1', null, '2026-10-01T00:00:00Z'),
    ])
    expect(group.created_at).toBe('2026-10-01T00:00:00Z')
  })
})

describe('activeGroupId', () => {
  it('ignora cotação avulsa e cliente que saiu do conjunto', () => {
    expect(activeGroupId({ group_id: 'g1', group_left_at: null })).toBe('g1')
    expect(activeGroupId({ group_id: 'g1', group_left_at: '2026-10-02T00:00:00Z' })).toBeNull()
    expect(activeGroupId({ group_id: null })).toBeNull()
  })
})

describe('pendingMemberActions', () => {
  it('oferece nova versão e seguir sem ele também para quem não respondeu', () => {
    expect(pendingMemberActions('AGUARDANDO_CLIENTE')).toEqual({ newVersion: true, leave: true })
    expect(pendingMemberActions('REPROVADA')).toEqual({ newVersion: true, leave: true })
    expect(pendingMemberActions('PRONTA')).toEqual({ newVersion: true, leave: true })
  })

  it('rascunho ainda não foi enviado: só dá para seguir sem ele', () => {
    expect(pendingMemberActions('RASCUNHO')).toEqual({ newVersion: false, leave: true })
  })

  it('quem já aprovou ou seguiu para a Operação não trava o conjunto', () => {
    for (const status of ['APROVADA', 'ENCAMINHADA', 'CONCLUIDA'] as QuotationStatus[]) {
      expect(pendingMemberActions(status)).toEqual({ newVersion: false, leave: false })
    }
  })
})

describe('canLeaveGroup', () => {
  it('só antes de ir para a Operação', () => {
    expect(canLeaveGroup('REPROVADA')).toBe(true)
    expect(canLeaveGroup('AGUARDANDO_CLIENTE')).toBe(true)
    expect(canLeaveGroup('ENCAMINHADA')).toBe(false)
    expect(canLeaveGroup('CONCLUIDA')).toBe(false)
  })
})

describe('groupCloseError', () => {
  const member = (letter: string, cteCount: number, status: QuotationStatus = 'ENCAMINHADA') => ({
    status,
    cteCount,
    group_letter: letter,
    clientName: `Cliente ${letter}`,
  })

  it('encerra quando todos estão com a Operação e têm CT-e', () => {
    expect(groupCloseError([member('A', 1), member('B', 2)])).toBeNull()
  })

  it('aponta quais clientes ainda estão sem CT-e', () => {
    expect(groupCloseError([member('A', 1), member('B', 0), member('C', 0)])).toBe(
      'Anexe o CT-e de: B (Cliente B), C (Cliente C).'
    )
  })

  it('não encerra se algum cliente não está com a Operação', () => {
    expect(groupCloseError([member('A', 1), member('B', 1, 'APROVADA')])).toMatch(/todos/)
  })
})
