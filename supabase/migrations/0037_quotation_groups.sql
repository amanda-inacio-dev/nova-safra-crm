-- =============================================================
-- Migration 0037 — Vários clientes por cotação (issue #18)
--
-- Cada cliente continua sendo uma cotação completa (PDF, link do
-- portal, status e CT-e próprios). O que liga os clientes da mesma
-- cotação é o `group_id`: todos os membros compartilham o mesmo valor,
-- e cada um tem sua letra (NS_IMP_0023-A, NS_IMP_0023-B...).
--
-- Cotação de um cliente só continua com group_id/group_letter nulos —
-- nada muda para as cotações que já existem.
--
-- No Dashboard o conjunto conta como UMA cotação (é a mesma operação,
-- com mais de um tomador de serviço) — inclusive o cliente que saiu do
-- conjunto, por isso ele é marcado em `group_left_at` em vez de perder
-- o `group_id`.
--
-- Como aplicar:
--   1. Supabase > seu projeto > SQL Editor > New query
--   2. Cole TODO este arquivo e clique em "Run"
--
-- Depende de 0007 (quotations).
-- =============================================================

alter table public.quotations
  -- Identificador do conjunto. Não é FK para uma cotação de propósito:
  -- excluir um membro não pode derrubar o vínculo dos outros.
  add column if not exists group_id uuid,
  -- Letra do cliente dentro do conjunto. Fica guardada mesmo se o
  -- cliente sair do conjunto, porque continua fazendo parte do código.
  add column if not exists group_letter text,
  -- "Seguir sem este cliente": quando o cliente saiu do conjunto. Ele deixa
  -- de travar o encaminhamento dos outros, mas continua sendo a mesma operação.
  add column if not exists group_left_at timestamptz;

alter table public.quotations drop constraint if exists quotations_group_letter_check;
alter table public.quotations
  add constraint quotations_group_letter_check
  check (group_letter is null or group_letter ~ '^[A-Z]$');

-- Só as cotações de conjunto entram no índice (a imensa maioria tem group_id nulo).
create index if not exists quotations_group_id_idx
  on public.quotations (group_id)
  where group_id is not null;
