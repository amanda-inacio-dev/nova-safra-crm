'use server'

import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireRole } from '@/lib/auth/require-role'
import { createClient } from '@/lib/supabase/server'
import { formatQuotationCode } from '@/lib/quotation/code'
import { validateOperation } from '@/lib/quotation/operation'
import {
  activeGroupId,
  groupLetter,
  groupMemberCode,
  validateGroupClients,
} from '@/lib/quotation/group'
import {
  calculateInsurance,
  suspendedTaxesAmount,
  CONTAINER_INSURANCE_NAME,
} from '@/lib/quotation/estimate'
import {
  summarizeQuotationGrandTotal,
  keyForSelection,
  type LegChargeInput,
} from '@/lib/quotation/summary'
import type { OperationType, Segment, VehicleType, ValueType } from '@/types'
import type { LegGroupKey } from '@/lib/quotation/leg-groups'
import type { UnitBasis } from './nova/types'

type Supabase = Awaited<ReturnType<typeof createClient>>

export type QuotationAdditionalInput = {
  /** Vazio/nulo quando é um adicional manual (fora do catálogo). */
  additionalId?: string | null
  /** Nome livre de um adicional manual. */
  customName?: string | null
  subtypeId?: string | null
  /** Base do valor (ex.: Estadia por veículo/container). */
  unitBasis?: UnitBasis | null
  /** Alíquota de um adicional percentual — não usado mais para ICMS (agora por trecho). */
  percent?: number | null
  value?: number | null
  observation?: string | null
  /** Se este adicional entra no Total Estimado (padrão: true). */
  includeInTotal?: boolean
}

export type QuotationLegInput = {
  origin: string
  destination: string
  freightValue: number
  freightIncluded: boolean
  tollValue: number
  tollIncluded: boolean
  /** Alíquota de ICMS deste trecho (%) — aplicada só sobre a soma dele mesmo. */
  icmsRate: number
  /** Só usado quando a operação é DTA+DI. */
  legGroup: LegGroupKey | null
  /** Margens esquerda (Retirada/Entrega/Retirada e entrega) lançadas neste trecho. */
  additionals: QuotationAdditionalInput[]
}

export type QuotationInput = {
  clientId: string
  sender: string
  recipient: string
  segment: Segment | ''
  product: string
  /** Texto livre, referência interna do processo do cliente. */
  processReference?: string | null
  /** Texto livre, ex.: "10 dias", "até 30/08". */
  validity?: string | null
  vehicleType: VehicleType | ''
  valueType: ValueType | ''
  operationType: OperationType | ''
  operationSubtype: string
  operationDetail: string
  emptyContainerPortId: string
  legs: QuotationLegInput[]
  /** Adicionais GERAIS da cotação (Estadia, Handling etc.) — sem ICMS/margens esquerda. */
  additionals: QuotationAdditionalInput[]
  certificationIds: string[]
  /** Valor da mercadoria (base do seguro) — opcional. */
  merchandiseValue?: number | null
  /** Taxa do seguro em % (ex.: 0.10). */
  insuranceRate?: number | null
  /** Impostos suspensos em % da mercadoria (apenas quando a operação é DTA/DTA+DI). */
  suspendedTaxesRate?: number | null
  /** Seguro entra nos trechos (valor cheio, o mesmo em todos). */
  insuranceInTotal: boolean
}

type Prepared = {
  legs: QuotationLegInput[]
  merchandiseValue: number
  insuranceRate: number
  suspendedTaxesRate: number
  suspendedTaxesValue: number
  insuranceValue: number
  totalValue: number
  icmsValueSum: number
}

/** Valida a cotação e calcula seguro/ICMS por trecho/total — compartilhado entre criar e editar. */
async function prepareQuotation(
  supabase: Supabase,
  input: QuotationInput
): Promise<{ error: string } | Prepared> {
  if (!input.clientId) return { error: 'Selecione o cliente.' }
  if (!input.segment) return { error: 'Selecione o segmento.' }
  if (!input.vehicleType) return { error: 'Selecione o tipo de veículo.' }
  if (!input.valueType) return { error: 'Selecione o tipo de valor.' }
  if (input.operationType !== 'IMPORTACAO' && input.operationType !== 'EXPORTACAO') {
    return { error: 'Selecione o tipo de operação.' }
  }

  const op = validateOperation({
    operationType: input.operationType,
    subtype: input.operationSubtype,
    detail: input.operationDetail,
  })
  if (!op.ok) return { error: op.error ?? 'Operação inválida.' }

  const legs = input.legs.filter((l) => l.origin.trim() || l.destination.trim())
  if (legs.length === 0) return { error: 'Adicione pelo menos um trecho.' }

  // Todo adicional (geral ou por trecho) precisa referenciar o catálogo ou ter um nome (manual).
  const allAdditionalSelections = [...input.additionals, ...legs.flatMap((l) => l.additionals)]
  for (const a of allAdditionalSelections) {
    if (!a.additionalId && !a.customName?.trim()) {
      return { error: 'Informe o nome de todos os adicionais manuais.' }
    }
  }

  // --- Seguro: base do contêiner = soma do adicional geral "Valor para efeito do contêiner" ---
  const { data: containerAdd } = await supabase
    .from('additionals')
    .select('id')
    .ilike('name', CONTAINER_INSURANCE_NAME)
    .maybeSingle()
  const containerBase = containerAdd
    ? input.additionals
        .filter((a) => a.additionalId === containerAdd.id)
        .reduce((s, a) => s + (Number(a.value) || 0), 0)
    : 0

  const isDTA =
    input.operationType === 'IMPORTACAO' &&
    (input.operationSubtype === 'DTA' || input.operationSubtype === 'DTA_DI')
  const merchandiseValue = Number(input.merchandiseValue) || 0
  const insuranceRate = Number(input.insuranceRate) || 0
  const suspendedTaxesRate = isDTA ? Number(input.suspendedTaxesRate) || 0 : 0
  const suspendedTaxesValue = suspendedTaxesAmount(merchandiseValue, suspendedTaxesRate)
  const insuranceValue = calculateInsurance({
    merchandiseValue,
    suspendedTaxesRate,
    containerBase,
    ratePercent: insuranceRate,
  })

  // --- Cada trecho aplica sua própria alíquota de ICMS sobre a soma dele mesmo. Os nomes
  // dos adicionais não importam aqui (só afetam o rótulo de exibição, não o valor somado). ---
  const legChargeInputs: LegChargeInput[] = legs.map((leg) => ({
    freightValue: Number(leg.freightValue) || 0,
    freightIncluded: leg.freightIncluded,
    tollValue: Number(leg.tollValue) || 0,
    tollIncluded: leg.tollIncluded,
    additionalSelections: leg.additionals,
    additionals: [],
    insuranceValue,
    insuranceIncluded: input.insuranceInTotal,
    icmsRatePercent: Number(leg.icmsRate) || 0,
  }))

  const generalIncludeMap = Object.fromEntries(
    input.additionals.map((a) => [keyForSelection(a), a.includeInTotal ?? true])
  )
  const grand = summarizeQuotationGrandTotal({
    legs: legChargeInputs,
    generalSelections: input.additionals,
    generalAdditionals: [],
    generalIncludeMap,
  })

  const icmsValueSum = grand.legSummaries.reduce((s, l) => s + l.icmsValue, 0)

  return {
    legs,
    merchandiseValue,
    insuranceRate,
    suspendedTaxesRate,
    suspendedTaxesValue,
    insuranceValue,
    totalValue: grand.grandTotal,
    icmsValueSum,
  }
}

/** Grava trechos (+ margens esquerda de cada um), adicionais gerais e certificações. */
async function saveChildren(
  supabase: Supabase,
  quotationId: string,
  legs: QuotationLegInput[],
  generalAdditionals: QuotationAdditionalInput[],
  certificationIds: string[]
): Promise<string | null> {
  const legRows = legs.map((l, i) => ({
    quotation_id: quotationId,
    origin: l.origin,
    destination: l.destination,
    value: Number(l.freightValue) || 0,
    toll_value: Number(l.tollValue) || 0,
    icms_rate: l.icmsRate || null,
    leg_group: l.legGroup,
    freight_in_total: l.freightIncluded,
    toll_in_total: l.tollIncluded,
    leg_order: i,
  }))
  const { data: insertedLegs, error: legsError } = await supabase
    .from('quotation_legs')
    .insert(legRows)
    .select('id')
  if (legsError || !insertedLegs) return 'Não foi possível salvar os trechos.'

  const legAdditionalRows = legs.flatMap((leg, i) =>
    leg.additionals.map((a) => ({
      leg_id: insertedLegs[i].id,
      additional_id: a.additionalId || null,
      subtype_id: a.subtypeId ?? null,
      value: a.value ?? null,
      observation: a.observation?.trim() || null,
      include_in_total: a.includeInTotal ?? true,
    }))
  )
  if (legAdditionalRows.length > 0) {
    const { error } = await supabase.from('quotation_leg_additionals').insert(legAdditionalRows)
    if (error) return 'Não foi possível salvar os adicionais dos trechos.'
  }

  if (generalAdditionals.length > 0) {
    // `sort_order` guarda a ordem escolhida no formulário (migration 0031) —
    // é ela que manda no PDF. O índice do array já vem na ordem certa.
    const addRows = generalAdditionals.map((a, index) => ({
      quotation_id: quotationId,
      additional_id: a.additionalId || null,
      custom_name: a.customName?.trim() || null,
      subtype_id: a.subtypeId ?? null,
      unit_basis: a.unitBasis ?? null,
      percent: a.percent ?? null,
      value: a.value ?? null,
      observation: a.observation?.trim() || null,
      include_in_total: a.includeInTotal ?? true,
      sort_order: index,
    }))
    const { error: addError } = await supabase.from('quotation_additionals').insert(addRows)
    if (addError) return 'Não foi possível salvar os adicionais.'
  }

  if (certificationIds.length > 0) {
    const certRows = certificationIds.map((id) => ({
      quotation_id: quotationId,
      certification_id: id,
    }))
    const { error: certError } = await supabase.from('quotation_certifications').insert(certRows)
    if (certError) return 'Não foi possível salvar as certificações.'
  }

  return null
}

/** Colunas "de negócio" da cotação, comuns a criar e editar. */
function quotationColumns(input: QuotationInput, prepared: Prepared) {
  return {
    client_id: input.clientId,
    segment: input.segment,
    product: input.product || null,
    process_reference: input.processReference?.trim() || null,
    vehicle_type: input.vehicleType,
    value_type: input.valueType,
    operation_type: input.operationType,
    operation_subtype: input.operationSubtype,
    operation_detail: input.operationDetail || null,
    empty_container_port_id: input.emptyContainerPortId || null,
    sender: input.sender || null,
    recipient: input.recipient || null,
    validity: input.validity?.trim() || null,
    merchandise_value: prepared.merchandiseValue || null,
    insurance_rate: prepared.insuranceRate || null,
    suspended_taxes_rate: prepared.suspendedTaxesRate || null,
    suspended_taxes: prepared.suspendedTaxesValue || null,
    insurance_value: prepared.insuranceValue || null,
    icms_rate: null,
    icms_value: prepared.icmsValueSum || null,
    insurance_in_total: input.insuranceInTotal,
    total_value: prepared.totalValue,
  }
}

/** Próximo código da sequência (NS_IMP_XXXX / NS_EXP_XXXX) — número atômico no banco. */
async function nextQuotationCode(
  supabase: Supabase,
  operationType: OperationType
): Promise<string | null> {
  const { data: seq, error } = await supabase.rpc('next_quotation_number', {
    op_type: operationType,
  })
  if (error || typeof seq !== 'number') return null
  return formatQuotationCode(operationType, seq)
}

/** Insere a cotação e os filhos dela. Devolve o id criado ou o erro. */
async function insertQuotation(
  supabase: Supabase,
  input: QuotationInput,
  prepared: Prepared,
  extra: { code: string; createdBy: string; groupId?: string; groupLetter?: string }
): Promise<{ id: string } | { error: string }> {
  const { data: quotation, error: qError } = await supabase
    .from('quotations')
    .insert({
      ...quotationColumns(input, prepared),
      code: extra.code,
      created_by: extra.createdBy,
      status: 'RASCUNHO',
      freight_in_total: true,
      group_id: extra.groupId ?? null,
      group_letter: extra.groupLetter ?? null,
    })
    .select('id')
    .single()
  if (qError || !quotation) return { error: 'Não foi possível salvar a cotação.' }

  const childError = await saveChildren(
    supabase,
    quotation.id,
    prepared.legs,
    input.additionals,
    input.certificationIds
  )
  if (childError) return { error: childError }
  return { id: quotation.id }
}

export async function createQuotation(input: QuotationInput): Promise<{ error?: string }> {
  const profile = await requireRole(['ADMIN', 'COMMERCIAL'])
  const supabase = await createClient()

  const prepared = await prepareQuotation(supabase, input)
  if ('error' in prepared) return { error: prepared.error }

  const code = await nextQuotationCode(supabase, input.operationType as OperationType)
  if (!code) return { error: 'Não foi possível gerar o código da cotação.' }

  const result = await insertQuotation(supabase, input, prepared, { code, createdBy: profile.id })
  if ('error' in result) return { error: result.error }

  revalidatePath('/cotacoes')
  redirect('/cotacoes')
}

/**
 * Cria uma cotação com vários clientes (issue #18): uma cotação completa por
 * cliente, todas com o mesmo número e uma letra cada (NS_IMP_0023-A, -B...).
 * Os dados de cada uma podem ser iguais ou não — quem decide é o formulário.
 */
export async function createQuotationGroup(inputs: QuotationInput[]): Promise<{ error?: string }> {
  const profile = await requireRole(['ADMIN', 'COMMERCIAL'])

  const clientError = validateGroupClients(inputs.map((i) => i.clientId))
  if (clientError) return { error: clientError }
  // Um cliente só não é conjunto: vira uma cotação comum, sem letra.
  if (inputs.length === 1) return createQuotation(inputs[0])
  // O número (NS_IMP_/NS_EXP_) é um só para o conjunto, então o tipo também.
  if (new Set(inputs.map((i) => i.operationType)).size > 1) {
    return {
      error:
        'Todos os clientes da cotação precisam ter o mesmo tipo de operação (importação ou exportação), porque compartilham o número.',
    }
  }

  const supabase = await createClient()

  // Valida todos antes de gravar qualquer um — um erro no cliente B não pode
  // deixar o cliente A salvo sozinho.
  const preparedList: Prepared[] = []
  for (const [index, input] of inputs.entries()) {
    const prepared = await prepareQuotation(supabase, input)
    if ('error' in prepared) return { error: `Cliente ${groupLetter(index)}: ${prepared.error}` }
    preparedList.push(prepared)
  }

  // O número é um só para o conjunto; o tipo de operação vem do 1º cliente.
  const baseCode = await nextQuotationCode(supabase, inputs[0].operationType as OperationType)
  if (!baseCode) return { error: 'Não foi possível gerar o código da cotação.' }

  const groupId = randomUUID()
  const createdIds: string[] = []
  for (const [index, input] of inputs.entries()) {
    const letter = groupLetter(index)
    const result = await insertQuotation(supabase, input, preparedList[index], {
      code: groupMemberCode(baseCode, letter),
      createdBy: profile.id,
      groupId,
      groupLetter: letter,
    })
    if ('error' in result) {
      // Sem transação no PostgREST: desfaz o que já entrou para não deixar um
      // conjunto pela metade (trechos/adicionais caem junto, em cascata).
      if (createdIds.length > 0) await supabase.from('quotations').delete().in('id', createdIds)
      return { error: `Cliente ${letter}: ${result.error}` }
    }
    createdIds.push(result.id)
  }

  revalidatePath('/cotacoes')
  redirect('/cotacoes')
}

/** Grava as alterações numa cotação existente (dados + trechos/adicionais/certificações). */
async function applyUpdate(
  supabase: Supabase,
  quotationId: string,
  input: QuotationInput,
  prepared: Prepared
): Promise<string | null> {
  const { error: qError } = await supabase
    .from('quotations')
    .update(quotationColumns(input, prepared))
    .eq('id', quotationId)
  if (qError) return 'Não foi possível salvar as alterações.'

  // Substitui trechos/adicionais/certificações (mais simples e confiável que calcular um diff).
  // quotation_leg_additionals é apagado em cascata junto com quotation_legs.
  await supabase.from('quotation_legs').delete().eq('quotation_id', quotationId)
  await supabase.from('quotation_additionals').delete().eq('quotation_id', quotationId)
  await supabase.from('quotation_certifications').delete().eq('quotation_id', quotationId)

  return saveChildren(
    supabase,
    quotationId,
    prepared.legs,
    input.additionals,
    input.certificationIds
  )
}

export async function updateQuotation(
  quotationId: string,
  input: QuotationInput,
  /** Outros clientes do mesmo conjunto que recebem as mesmas alterações —
   *  cada um mantém o próprio cliente (issue #18). */
  alsoApplyTo: string[] = []
): Promise<{ error?: string }> {
  await requireRole(['ADMIN', 'COMMERCIAL'])
  const supabase = await createClient()

  const { data: existing } = await supabase
    .from('quotations')
    .select('status, group_id, group_left_at')
    .eq('id', quotationId)
    .single()
  if (existing?.status === 'CONCLUIDA') {
    return { error: 'Esta cotação está concluída e não pode mais ser editada.' }
  }

  // Confere os outros clientes ANTES de gravar qualquer coisa: precisam ser do
  // mesmo conjunto e ainda editáveis.
  type Sibling = { id: string; code: string | null; status: string; client_id: string }
  let siblings: Sibling[] = []
  const targets = [...new Set(alsoApplyTo)].filter((id) => id !== quotationId)
  if (targets.length > 0) {
    const groupId = existing ? activeGroupId(existing) : null
    if (!groupId) return { error: 'Esta cotação não faz parte de um conjunto.' }
    const { data } = await supabase
      .from('quotations')
      .select('id, code, status, client_id')
      .in('id', targets)
      .eq('group_id', groupId)
      .is('group_left_at', null)
    siblings = (data ?? []) as Sibling[]
    if (siblings.length !== targets.length) {
      return { error: 'Algum dos outros clientes não faz mais parte deste conjunto.' }
    }
    const closed = siblings.find((s) => s.status === 'CONCLUIDA')
    if (closed) return { error: `A cotação ${closed.code ?? ''} está concluída e não pode mudar.` }
  }

  const prepared = await prepareQuotation(supabase, input)
  if ('error' in prepared) return { error: prepared.error }

  const error = await applyUpdate(supabase, quotationId, input, prepared)
  if (error) return { error }

  // O cálculo não depende do cliente, então o `prepared` serve para todos.
  for (const sibling of siblings) {
    const siblingError = await applyUpdate(
      supabase,
      sibling.id,
      { ...input, clientId: sibling.client_id },
      prepared
    )
    if (siblingError) return { error: `${sibling.code ?? 'Outro cliente'}: ${siblingError}` }
  }

  revalidatePath('/cotacoes')
  redirect('/cotacoes')
}

export async function deleteQuotation(quotationId: string): Promise<{ error?: string }> {
  await requireRole(['ADMIN', 'COMMERCIAL'])
  const supabase = await createClient()

  const { error } = await supabase.from('quotations').delete().eq('id', quotationId)
  if (error) return { error: 'Não foi possível excluir a cotação.' }

  revalidatePath('/cotacoes')
  redirect('/cotacoes')
}
