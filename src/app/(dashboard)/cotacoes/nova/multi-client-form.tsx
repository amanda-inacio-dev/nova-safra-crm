'use client'

import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { FormMessage } from '@/components/ui/form-message'
import { createQuotationGroup } from '../actions'
import { QuotationForm, type QuotationFormHandle, type QuotationInitial } from './quotation-form'
import { stateToInput } from './form-state'
import { groupLetter, validateGroupClients, MAX_GROUP_CLIENTS } from '@/lib/quotation/group'
import type { ClientOption, PortOption, CertOption, AdditionalOption, NameOption } from './types'

type Slot = { key: string; clientId: string }

const newSlot = (): Slot => ({ key: crypto.randomUUID(), clientId: '' })

/** Cópia independente do estado de uma aba (nada compartilhado por referência). */
const cloneState = (state: QuotationInitial): QuotationInitial => structuredClone(state)

/**
 * Nova cotação com um ou mais clientes (issue #18).
 *
 * - "Mesmos valores para todos" ligada: preenche uma vez e só escolhe os
 *   clientes — cada um vira uma cotação igual, com o próprio PDF e link.
 * - Desligada: uma aba por cliente, cada uma alterável à vontade. Uma aba
 *   nova começa como cópia da aba aberta.
 *
 * Só a aba aberta fica montada; as outras guardam o estado delas e voltam a
 * ser montadas a partir dele (assim não há dois formulários com os mesmos
 * campos na tela ao mesmo tempo).
 */
export function MultiClientQuotationForm({
  clients,
  ...formOptions
}: {
  clients: ClientOption[]
  ports: PortOption[]
  additionals: AdditionalOption[]
  certifications: CertOption[]
  senders: NameOption[]
  recipients: NameOption[]
  routeOrigins: NameOption[]
  routeDestinations: NameOption[]
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string>()

  const [slots, setSlots] = useState<Slot[]>(() => [newSlot()])
  const [sameValues, setSameValues] = useState(true)
  const [activeKey, setActiveKey] = useState(() => slots[0].key)
  // Estado guardado de cada aba (modo "valores diferentes") e o estado comum
  // (modo "mesmos valores"). `undefined` = formulário em branco.
  const [tabStates, setTabStates] = useState<Record<string, QuotationInitial>>({})
  const [sharedState, setSharedState] = useState<QuotationInitial>()
  // Muda quando um formulário precisa ser remontado a partir do estado guardado.
  const [generation, setGeneration] = useState(0)
  const formRef = useRef<QuotationFormHandle>(null)

  const clientName = (id: string) => clients.find((c) => c.id === id)?.name
  const activeSlot = slots.find((s) => s.key === activeKey) ?? slots[0]

  /** Estado da aba aberta agora, já com o que foi digitado. */
  function snapshot(): QuotationInitial | undefined {
    return formRef.current?.getState()
  }

  function setClient(key: string, clientId: string) {
    setSlots((prev) => prev.map((s) => (s.key === key ? { ...s, clientId } : s)))
  }

  function addClient() {
    const slot = newSlot()
    if (!sameValues) {
      // A aba nova começa como cópia da aba aberta.
      const current = snapshot()
      setTabStates((prev) => ({
        ...prev,
        [activeKey]: current ?? prev[activeKey],
        ...(current ? { [slot.key]: cloneState(current) } : {}),
      }))
      setActiveKey(slot.key)
      setGeneration((g) => g + 1)
    }
    setSlots((prev) => [...prev, slot])
  }

  function removeClient(key: string) {
    const remaining = slots.filter((s) => s.key !== key)
    setSlots(remaining)
    setTabStates((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    if (key === activeKey) {
      setActiveKey(remaining[0].key)
      // No modo "mesmos valores" o formulário é um só e continua aberto; só
      // nas abas é preciso trocar para o estado de outro cliente.
      if (!sameValues) setGeneration((g) => g + 1)
    }
  }

  function openTab(key: string) {
    if (key === activeKey) return
    const current = snapshot()
    if (current) setTabStates((prev) => ({ ...prev, [activeKey]: current }))
    setActiveKey(key)
    setGeneration((g) => g + 1)
  }

  function toggleSameValues(next: boolean) {
    const current = snapshot()
    if (next) {
      // Voltar a "mesmos valores": a aba aberta passa a valer para todos.
      if (
        slots.length > 1 &&
        !confirm(
          `Os dados da aba ${groupLetter(slots.indexOf(activeSlot))} vão valer para todos os clientes, e as alterações feitas nas outras abas serão descartadas. Continuar?`
        )
      )
        return
      setSharedState(current)
    } else {
      // Separar: cada cliente começa com uma cópia do que já foi preenchido.
      setTabStates(
        Object.fromEntries(current ? slots.map((s) => [s.key, cloneState(current)]) : []) as Record<
          string,
          QuotationInitial
        >
      )
    }
    setSameValues(next)
    setGeneration((g) => g + 1)
  }

  function submit() {
    setError(undefined)
    const clientError = validateGroupClients(slots.map((s) => s.clientId))
    if (clientError) {
      setError(clientError)
      return
    }
    const current = snapshot()
    if (!current) return

    const inputs = slots.map((slot) => {
      const state = sameValues
        ? current
        : slot.key === activeKey
          ? current
          : (tabStates[slot.key] ?? current)
      return stateToInput({ ...state, clientId: slot.clientId })
    })

    startTransition(async () => {
      const res = await createQuotationGroup(inputs)
      if (res?.error) setError(res.error)
    })
  }

  const formInitial = sameValues ? sharedState : tabStates[activeSlot.key]

  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <section className="flex flex-col gap-4 rounded-lg border border-slate-200 bg-white p-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Clientes</h2>
          {slots.length > 1 && (
            <p className="mt-1 text-sm text-slate-500">
              Cada cliente recebe o seu próprio PDF e link, com o mesmo número de cotação e uma
              letra (A, B, C…). O conjunto só segue para a Operação quando todos aprovarem.
            </p>
          )}
        </div>

        {sameValues ? (
          <div className="flex flex-col gap-2">
            {slots.map((slot, index) => (
              <div key={slot.key} className="flex items-center gap-3">
                {slots.length > 1 && (
                  <span className="bg-brand-50 text-brand-700 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                    {groupLetter(index)}
                  </span>
                )}
                <ClientSelect
                  clients={clients}
                  value={slot.clientId}
                  onChange={(id) => setClient(slot.key, id)}
                />
                {slots.length > 1 && <RemoveButton onClick={() => removeClient(slot.key)} />}
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
              {slots.map((slot, index) => {
                const active = slot.key === activeSlot.key
                return (
                  <button
                    key={slot.key}
                    type="button"
                    onClick={() => openTab(slot.key)}
                    className={
                      active
                        ? 'bg-brand-700 rounded-md px-3 py-1.5 text-sm font-medium text-white'
                        : 'rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50'
                    }
                  >
                    {groupLetter(index)} · {clientName(slot.clientId) ?? 'Sem cliente'}
                  </button>
                )
              })}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-500">
                Cliente da aba {groupLetter(slots.indexOf(activeSlot))}:
              </span>
              <ClientSelect
                clients={clients}
                value={activeSlot.clientId}
                onChange={(id) => setClient(activeSlot.key, id)}
              />
              {slots.length > 1 && <RemoveButton onClick={() => removeClient(activeSlot.key)} />}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={addClient}
            disabled={slots.length >= MAX_GROUP_CLIENTS}
            className="text-brand-700 hover:text-brand-800 text-sm font-medium disabled:opacity-50"
          >
            + Adicionar cliente
          </button>
          {slots.length > 1 && (
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={sameValues}
                onChange={(e) => toggleSameValues(e.target.checked)}
                className="accent-brand-700 h-4 w-4"
              />
              Mesmos valores para todos os clientes
            </label>
          )}
        </div>
        {!sameValues && (
          <p className="text-xs text-slate-400">
            Cada aba pode ser alterada à vontade. Um cliente novo começa como cópia da aba aberta.
          </p>
        )}
      </section>

      <QuotationForm
        key={`${sameValues ? 'shared' : activeSlot.key}-${generation}`}
        clients={clients}
        {...formOptions}
        initial={formInitial}
        handleRef={formRef}
        embedded
      />

      <div className="flex items-center justify-end gap-3 rounded-lg border border-slate-200 bg-white p-5">
        <button
          type="button"
          onClick={() => router.push('/cotacoes')}
          className="rounded-md px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
        >
          Cancelar
        </button>
        <Button onClick={submit} disabled={pending}>
          {pending
            ? 'Salvando…'
            : slots.length > 1
              ? `Salvar rascunho (${slots.length} clientes)`
              : 'Salvar rascunho'}
        </Button>
      </div>

      {error && <FormMessage type="error">{error}</FormMessage>}
    </div>
  )
}

function ClientSelect({
  clients,
  value,
  onChange,
}: {
  clients: ClientOption[]
  value: string
  onChange: (id: string) => void
}) {
  return (
    <Select
      aria-label="Cliente"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="max-w-md"
    >
      <option value="">Selecione o cliente…</option>
      {clients.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </Select>
  )
}

function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-xs font-medium text-red-600 hover:text-red-700"
    >
      Remover
    </button>
  )
}
