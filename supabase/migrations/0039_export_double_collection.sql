-- =============================================================
-- Migration 0039 — Exportação com duas coletas (issue #19)
--
-- Os trechos de uma exportação podem se dividir em "Coleta 1" e
-- "Coleta 2", do mesmo jeito que a importação DTA+DI se divide em
-- "DTA" e "DI". O CT-e anexado pela Operação também diz de qual
-- coleta ele é.
--
-- Como aplicar:
--   1. Supabase > seu projeto > SQL Editor > New query
--   2. Cole TODO este arquivo e clique em "Run"
--
-- Depende de 0014 (quotation_legs.leg_group) e 0032 (quotation_ctes).
-- =============================================================

alter table public.quotation_legs drop constraint if exists quotation_legs_leg_group_check;
alter table public.quotation_legs
  add constraint quotation_legs_leg_group_check
  check (leg_group is null or leg_group in ('DTA', 'DI', 'COLETA_1', 'COLETA_2'));

alter table public.quotation_ctes drop constraint if exists quotation_ctes_leg_group_check;
alter table public.quotation_ctes
  add constraint quotation_ctes_leg_group_check
  check (leg_group is null or leg_group in ('DTA', 'DI', 'COLETA_1', 'COLETA_2'));
