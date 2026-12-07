# Issue #19 — Exportação: duas origens/destinos (dupla coleta)

**Tipo:** AFK
**Bloqueada por:** Nada — pode começar imediatamente

## What to build

Na operação de Exportação, permitir registrar até duas coletas (duas origens/destinos), reaproveitando o padrão de agrupamento já existente para Importação DTA/DI (`LegRow.legGroup` em `src/app/(dashboard)/cotacoes/nova/legs-editor.tsx`, que hoje agrupa trechos visualmente em "Trechos — DTA" / "Trechos — DI" via `LegGroupBlock`).

Estender esse mesmo padrão para `operation_type === 'EXPORTACAO'`, com os rótulos "Coleta 1" / "Coleta 2".

## Decisões da usuária (07/12/2026)

- No formulário, uma caixa **"Duas coletas"** (só na exportação). Desmarcada, a exportação funciona como antes.
- **CT-e por coleta:** ao anexar, a Operação escolhe "Coleta 1" ou "Coleta 2", como já faz com DTA/DI.

## Implementação

Regras dos blocos centralizadas em `src/lib/quotation/leg-groups.ts` (`legGroupsFor`, `hasTwoCollections`, `normalizeLegGroup`, `LEG_GROUP_LABEL`) — usadas pelo editor de trechos, pelo `stateToInput`, pelo PDF e pelo CT-e. Não há campo novo na cotação: "duas coletas" sai dos próprios trechos (algum trecho em `COLETA_1`/`COLETA_2`). Migration `0039_export_double_collection.sql` amplia os `check` de `quotation_legs.leg_group` e `quotation_ctes.leg_group`.

## Acceptance criteria

- [x] `legGroup` em `LegRow` aceita valores adicionais para o contexto de exportação (ex.: `'COLETA_1' | 'COLETA_2'`), além dos já existentes `'DTA' | 'DI'`
- [x] `LegsEditor` exibe os blocos agrupados "Coleta 1" / "Coleta 2" quando `operation_type === 'EXPORTACAO'` e o usuário optar por duas coletas — exportação com coleta única continua funcionando como hoje (opcional, não obrigatório)
- [x] Cálculo de totais (`src/lib/quotation/summary.ts`) soma corretamente os trechos das duas coletas
- [x] PDF gerado reflete as duas coletas separadamente, no mesmo padrão visual usado hoje para DTA/DI ("Trecho 2 · Coleta 2: …")
- [x] CT-e marcado por coleta na Operação
- [x] Testes: `leg-groups.test.ts` e `form-state.test.ts` (total com trechos nas duas coletas, troca de operação descarta as coletas, DTA/DI inalterado)
- [x] Aplicar a migration `0039` no Supabase de produção **antes** de publicar (aplicada em 07/12/2026)
- [x] Validação manual pela usuária (cotação de teste NS_EXP_0006: PDF com as coletas, encaminhamento e CT-e por coleta)

## Blocked by

Nada — pode começar imediatamente
