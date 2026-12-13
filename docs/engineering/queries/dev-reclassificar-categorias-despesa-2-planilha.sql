-- 2ª passada da reclassificação das categorias de DESPESA do banco de DEV, seguindo a planilha do dono (FINANCEIRO MOTOR):
--   FIXAS: contabilidade, programa (sistema), internet/telefone, água, luz, motorista, aluguel, funcionário (salários).
--   OSCILANTES (variáveis): gasolina, produto de banho, despesa do carro.
-- Ajusta o comportamento das categorias, cria Aluguel, Motorista, Manutenção de veículo e Bonificações e comissões, e move os
-- lançamentos que ficaram em categoria errada. Uma transação; o final é decidido pela variável `finish`.
--
-- Simulação (não grava):  psql -v org=<ORG_ID> -v finish=ROLLBACK -f este_arquivo.sql
-- Aplicar de verdade:     psql -v org=<ORG_ID> -v finish=COMMIT   -f este_arquivo.sql
-- Regras da base de DEV; não rodar em produção sem revisar com o dono.

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.norm(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT upper(translate($1, 'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇáàãâäéèêëíìîïóòõôöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'))
$$;

CREATE TEMP TABLE _new_cats(name text, expense_group text, behavior text, icon text);
INSERT INTO _new_cats VALUES
  ('Motorista',                'personnel',            'fixed',    'i-lucide-user'),
  ('Manutenção de veículo',    'operational',          'variable', 'i-lucide-wrench'),
  ('Bonificações e comissões', 'personnel',            'variable', 'i-lucide-gift');

-- A categoria padrão Aluguel existe, mas estava excluída (soft delete) e sem lançamentos: restaura.
UPDATE public.financial_categories SET deleted_at = NULL, updated_by = 'reclassificacao-dev'
WHERE organization_id = :'org'::uuid AND type = 'expense' AND is_default = true AND name = 'Aluguel' AND deleted_at IS NOT NULL;

INSERT INTO public.financial_categories (organization_id, name, type, icon, color, is_default, expense_group, expense_behavior, created_by)
SELECT :'org'::uuid, n.name, 'expense', n.icon, '#64748b', false, n.expense_group, n.behavior, 'reclassificacao-dev'
FROM _new_cats n
WHERE NOT EXISTS (
  SELECT 1 FROM public.financial_categories c
  WHERE c.organization_id = :'org'::uuid AND c.type = 'expense' AND c.deleted_at IS NULL AND lower(c.name) = lower(n.name)
);

CREATE TEMP TABLE _rules(ord serial, src text, pattern text, tgt text);
INSERT INTO _rules(src, pattern, tgt) VALUES
  ('CUSTO VARIÁVEL',    '^SISTEMA',                          'Sistemas e software'),
  ('CUSTO VARIÁVEL',    'COMBUSTIVEL',                       'Combustível'),
  ('CUSTO VARIÁVEL',    'MANUTENCAO DE VEICULO',             'Manutenção de veículo'),
  ('CUSTO VARIÁVEL',    'LOCACAO',                           'Locação de veículo'),
  ('CUSTO VARIÁVEL',    'FERRAGEM',                          'Ferramentas'),
  ('CUSTO COM PESSOAL', 'BONIFICACAO|COMISSAO',              'Bonificações e comissões');

CREATE TEMP TABLE _moves AS
SELECT DISTINCT ON (t.id) t.id AS tx_id, s.name AS src, r.tgt
FROM public.financial_transactions t
JOIN public.financial_categories s ON s.id = t.category_id AND s.organization_id = :'org'::uuid
JOIN _rules r ON r.src = s.name AND pg_temp.norm(t.description) ~ r.pattern
WHERE t.organization_id = :'org'::uuid AND t.deleted_at IS NULL AND t.type = 'expense'
ORDER BY t.id, r.ord;

UPDATE public.financial_transactions t
SET category_id = c.id, category = c.name
FROM _moves m
JOIN public.financial_categories c ON c.organization_id = :'org'::uuid AND c.type = 'expense' AND c.deleted_at IS NULL AND c.name = m.tgt
WHERE t.id = m.tx_id;

-- Comportamento das categorias (fixas = lista da planilha e equivalentes; carro/combustível/banho = oscilantes).
CREATE TEMP TABLE _behavior(name text, behavior text);
INSERT INTO _behavior VALUES
  ('Contabilidade',        'fixed'),
  ('Sistemas e software',  'fixed'),
  ('Telefone e internet',  'fixed'),
  ('Energia e água',       'fixed'),
  ('Aluguel',              'fixed'),
  ('Motorista',            'fixed'),
  ('Salários',             'fixed'),
  ('Locação de veículo',   'variable'),
  ('IPVA e licenciamento', 'variable'),
  ('Combustível',          'variable');

UPDATE public.financial_categories c
SET expense_behavior = b.behavior, updated_by = 'reclassificacao-dev'
FROM _behavior b
WHERE c.organization_id = :'org'::uuid AND c.type = 'expense' AND c.deleted_at IS NULL AND c.name = b.name;

\echo '--- movidos por origem -> destino'
SELECT src, tgt, count(*) AS lancamentos FROM _moves GROUP BY 1, 2 ORDER BY 1, 3 DESC;

\echo '--- categorias de despesa dentro do resultado (grupo, comportamento)'
SELECT fc.name, fc.expense_group AS grupo, fc.expense_behavior AS comportamento, count(t.id) AS lancamentos, round(coalesce(sum(t.amount), 0)) AS total
FROM public.financial_categories fc
LEFT JOIN public.financial_transactions t ON t.category_id = fc.id AND t.deleted_at IS NULL
WHERE fc.organization_id = :'org'::uuid AND fc.type = 'expense' AND fc.deleted_at IS NULL
  AND fc.expense_group NOT IN ('investment', 'owner_withdrawal', 'debt_financing', 'parts_materials')
GROUP BY 1, 2, 3 ORDER BY 3, 5 DESC;

\echo '--- invariante: total e quantidade de despesas ativas (igual antes e depois)'
SELECT count(*) AS despesas, round(sum(amount), 2) AS total FROM public.financial_transactions
WHERE organization_id = :'org'::uuid AND deleted_at IS NULL AND type = 'expense';

:finish;
