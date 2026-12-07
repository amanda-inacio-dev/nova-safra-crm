-- =============================================================
-- Migration 0038 — Excluir adicionais da configuração
--
-- Quase todo adicional já foi usado em alguma cotação, e as cotações
-- antigas precisam continuar mostrando o nome dele (tela, PDF, nova
-- versão). Por isso "Excluir" um adicional já usado só o marca em
-- `deleted_at`: ele some da configuração e do formulário de cotação,
-- mas o registro continua existindo para o histórico. Adicional que
-- nunca foi usado é apagado de vez.
--
-- Como aplicar:
--   1. Supabase > seu projeto > SQL Editor > New query
--   2. Cole TODO este arquivo e clique em "Run"
--
-- Depende de 0005 (additionals).
-- =============================================================

alter table public.additionals
  add column if not exists deleted_at timestamptz;

-- Até aqui só havia policies de leitura/criação/edição (0005): sem esta,
-- o DELETE do adicional nunca usado era barrado pela RLS sem erro nenhum.
drop policy if exists "additionals_delete_admin" on public.additionals;
create policy "additionals_delete_admin" on public.additionals
  for delete using (public.is_admin());
