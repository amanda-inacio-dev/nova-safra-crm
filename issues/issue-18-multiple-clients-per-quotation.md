# Issue #18 — Múltiplos clientes por cotação

**Tipo:** AFK
**Bloqueada por:** Nada — pode começar imediatamente

## What to build

Permitir que uma cotação tenha mais de um cliente vinculado, cada um com seu próprio valor e adicionais. Hoje `quotations.client_id` é uma FK única e obrigatória (`not null`, migration `0007_quotations.sql`), e o formulário (`quotation-form.tsx`) usa um `<Select>` simples de cliente.

Introduzir uma tabela de junção `quotation_clients` (`quotation_id, client_id, total_value, created_at`) e `quotation_client_additionals` (`quotation_client_id, additional_id`) para os adicionais por cliente. Avaliar durante a implementação se `quotations.client_id` é mantido como "cliente principal" (compatibilidade com PDF/portal existentes) ou se todo o restante do sistema passa a ler da tabela de junção — decisão técnica com impacto em RLS, geração de PDF, portal do cliente (`client_token`) e a tela "Cotações por cliente".

## Decisões da usuária (03/10/2026)

- **Cada cliente recebe o seu próprio PDF e link** (vê só o seu valor).
- **Pode mudar tudo ou nada** entre os clientes: formulário com abas + chave "Mesmos valores para todos".
- **Aprovação em conjunto:** o conjunto só segue para a Operação quando todos aprovam.
- **Se um cliente reprova, o Comercial decide:** nova versão só para ele, ou seguir sem ele.
- **Operação recebe junto, com CT-e por cliente**, e encerra tudo de uma vez quando todos têm CT-e.
- **Numeração:** mesmo número + letra — `NS_IMP_0023-A`, `NS_IMP_0023-B` (versões: `NS_IMP_0023-B-v2`).

## Decisão técnica

Em vez da tabela de junção prevista acima, **cada cliente é uma cotação completa** (linha própria em `quotations`, com `client_id`, PDF, `client_token`, status e CT-es próprios), ligadas por `group_id` + `group_letter` (migration `0037_quotation_groups.sql`). Como "cada cliente recebe o seu PDF e link" e cada um aprova separadamente, a junção obrigaria a duplicar status/PDF/token por cliente; assim o PDF, o portal, o alerta de "sem retorno", as versões e a RLS continuam funcionando sem mudança. As regras do conjunto ficam em `src/lib/quotation/group.ts`.

## Acceptance criteria

- [x] Migration: ~~tabela `quotation_clients` e `quotation_client_additionals`~~ colunas `group_id`/`group_letter` em `quotations` (ver decisão técnica)
- [x] Formulário de nova cotação permite adicionar múltiplos clientes, cada um com dropdown de cliente, valores e adicionais próprios (abas) — ou os mesmos para todos
- [x] RLS revisada para refletir a visibilidade multi-cliente — nenhuma mudança necessária: cada cliente é uma cotação comum, coberta pelas policies existentes
- [x] PDF da cotação reflete os ~~múltiplos clientes~~ valores/adicionais de cada cliente — um PDF por cliente
- [x] Tela "Cotações por cliente" (`cotacoes/por-cliente`) continua funcionando, listando a cotação para cada cliente vinculado
- [x] Validação: não permitir salvar cotação sem nenhum cliente vinculado (nem o mesmo cliente duas vezes, nem tipos de operação diferentes no conjunto)
- [x] Dashboard conta o conjunto como **uma** cotação (pedido da usuária: é a mesma operação, com mais de um tomador de serviço). Status do conjunto: recusado se algum cliente ainda no conjunto recusou; senão, o do cliente mais atrasado (`groupStatus`/`collapseGroups`). Cliente que saiu do conjunto fica marcado em `group_left_at` (mantém o `group_id`), então não conta de novo. A lista de Cotações continua mostrando uma linha por cliente.
- [x] Testes: `group.test.ts` (letras, códigos, validação, andamento do conjunto, encerramento), `form-state.test.ts` (cada aba vira uma cotação com os próprios valores) e `operation-actions.test.ts` (encerramento do conjunto exige CT-e de cada cliente)
- [x] Aplicar a migration `0037` no Supabase de produção **antes** de publicar o código (aplicada em 21/10/2026)
- [x] Validação manual end-to-end (feita pela usuária rodando o sistema local contra o banco de produção)

## Blocked by

Nada — pode começar imediatamente
