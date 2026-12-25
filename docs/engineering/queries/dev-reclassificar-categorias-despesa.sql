-- Reclassificação das categorias de DESPESA do banco de DEV (organização única de demonstração).
-- Cria categorias novas com grupo e comportamento corretos, move os lançamentos pelas descrições e ajusta grupo/comportamento
-- das categorias existentes. Tudo em UMA transação; o final é decidido pela variável `finish`.
--
-- Simulação (não grava):  psql -v org=<ORG_ID> -v finish=ROLLBACK -f este_arquivo.sql
-- Aplicar de verdade:     psql -v org=<ORG_ID> -v finish=COMMIT   -f este_arquivo.sql
--
-- ATENÇÃO: são regras da base de DEV (descrições reais do cliente de demonstração). Não rodar em produção sem revisar
-- cada regra com o dono (ver docs/engineering/migracao-grupos-categorias-financeiras.md, seções 5, 6 e 16).
-- Só mexe em lançamentos de DESPESA ativos (deleted_at nulo) das categorias de origem listadas em _rules.

BEGIN;

CREATE TEMP TABLE _norm_probe AS SELECT 1;  -- só para garantir transação aberta antes dos CREATE TEMP

-- Descrição normalizada: maiúscula e sem acento.
CREATE OR REPLACE FUNCTION pg_temp.norm(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT upper(translate($1, 'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇáàãâäéèêëíìîïóòõôöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'))
$$;

-- 1) Categorias novas: nome, grupo, comportamento, ícone.
CREATE TEMP TABLE _new_cats(name text, expense_group text, behavior text, icon text);
INSERT INTO _new_cats VALUES
  ('Contabilidade',            'administrative',       'fixed',    'i-lucide-calculator'),
  ('Sistemas e software',      'administrative',       'fixed',    'i-lucide-monitor'),
  ('Seguros',                  'administrative',       'fixed',    'i-lucide-shield-check'),
  ('Jurídico',                 'administrative',       'variable', 'i-lucide-scale'),
  ('Juros e tarifas bancárias','administrative',       'fixed',    'i-lucide-landmark'),
  ('Telefone e internet',      'facilities_utilities', 'fixed',    'i-lucide-phone'),
  ('Energia e água',           'facilities_utilities', 'fixed',    'i-lucide-zap'),
  ('IPTU',                     'facilities_utilities', 'fixed',    'i-lucide-building-2'),
  ('Locação de veículo',       'operational',          'fixed',    'i-lucide-car'),
  ('IPVA e licenciamento',     'operational',          'fixed',    'i-lucide-file-text'),
  ('Combustível',              'operational',          'variable', 'i-lucide-fuel'),
  ('Garantias',                'operational',          'variable', 'i-lucide-shield-alert'),
  ('Ferramentas',              'operational',          'variable', 'i-lucide-wrench'),
  ('Frete e entregas',         'operational',          'variable', 'i-lucide-truck'),
  ('Alimentação da equipe',    'personnel',            'variable', 'i-lucide-utensils'),
  ('Aplicações financeiras',   'investment',           'variable', 'i-lucide-piggy-bank');

INSERT INTO public.financial_categories (organization_id, name, type, icon, color, is_default, expense_group, expense_behavior, created_by)
SELECT :'org'::uuid, n.name, 'expense', n.icon, '#64748b', false, n.expense_group, n.behavior, 'reclassificacao-dev'
FROM _new_cats n
WHERE NOT EXISTS (
  SELECT 1 FROM public.financial_categories c
  WHERE c.organization_id = :'org'::uuid AND c.type = 'expense' AND c.deleted_at IS NULL AND lower(c.name) = lower(n.name)
);

-- 2) Regras de movimentação: (categoria de origem, regex sobre a descrição normalizada, categoria de destino, ordem).
CREATE TEMP TABLE _rules(ord serial, src text, pattern text, tgt text);
INSERT INTO _rules(src, pattern, tgt) VALUES
  ('CUSTO FIXO',      'CONTABILIDADE',                              'Contabilidade'),
  ('CUSTO FIXO',      '^SISTEMA',                                   'Sistemas e software'),
  ('CUSTO FIXO',      'LOCACAO',                                    'Locação de veículo'),
  ('CUSTO FIXO',      'TELEFONE|INTERNET',                          'Telefone e internet'),
  ('CUSTO FIXO',      'ENERGIA|^AGUA',                              'Energia e água'),
  ('CUSTO FIXO',      'SEGURO',                                     'Seguros'),
  ('CUSTO FIXO',      'COMBUSTIVEL',                                'Combustível'),
  ('CUSTO FIXO',      'IPTU',                                       'IPTU'),
  ('CUSTO FIXO',      'TARIFA',                                     'Juros e tarifas bancárias'),
  ('CUSTO FIXO',      'APLICACAO',                                  'Aplicações financeiras'),
  ('CUSTO FIXO',      'ALMOCO',                                     'Alimentação da equipe'),
  ('CUSTO FIXO',      'CARBOSUL',                                   'PEÇAS'),
  ('CUSTO VARIÁVEL',  'HONORARIOS|ASSESSORIA JURIDICA|CUSTAS JUDICIAIS', 'Jurídico'),
  ('CUSTO VARIÁVEL',  'MORAES MECANICA|ALBUQUERQUE RETIFICA',       'TERCEIRIZADO'),
  ('CUSTO VARIÁVEL',  'CARBOSUL|FENIX|AUTO PECAS',                  'PEÇAS'),
  ('CUSTO VARIÁVEL',  'CARTAO INTER',                               'CARTÃO DE CRÉDITO'),
  ('CUSTO VARIÁVEL',  'GARANTIA',                                   'Garantias'),
  ('CUSTO VARIÁVEL',  'FURADEIRA|FERRAMENTA',                       'Ferramentas'),
  ('CUSTO VARIÁVEL',  'MOTOBOY|TRANSPORTE|FRETE',                   'Frete e entregas'),
  ('EMPRÉSTIMO',      '^JURO',                                      'Juros e tarifas bancárias'),
  ('EMPRÉSTIMO',      'IPVA|LICENCIAMENTO',                         'IPVA e licenciamento'),
  ('EMPRÉSTIMO',      'ALBUQUERQUE RETIFICA',                       'TERCEIRIZADO'),
  ('EMPRÉSTIMO',      'PARCELAMENTO SIMPLES',                       'Impostos'),
  ('CUSTO COM PESSOAL','ALMOCO',                                    'Alimentação da equipe'),
  ('TERCEIRIZADO',    'LUBRIFICANTES|AUTO PECAS',                   'PEÇAS'),
  ('TERCEIRIZADO',    'TRANSPORTE|FRETE',                           'Frete e entregas');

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

-- 3) Grupo e comportamento das categorias que já existiam (inclusive as padrão Salários e Impostos).
CREATE TEMP TABLE _existing(name text, expense_group text, behavior text);
INSERT INTO _existing VALUES
  ('CUSTO FIXO',        'administrative',      'fixed'),
  ('CUSTO VARIÁVEL',    'operational',         'variable'),
  ('PEÇAS',             'parts_materials',     'variable'),
  ('TERCEIRIZADO',      'outsourced_services', 'variable'),
  ('CUSTO COM PESSOAL', 'personnel',           'fixed'),
  ('Salários',          'personnel',           'fixed'),
  ('Impostos',          'taxes_fees',          'fixed'),
  ('pró-labore',        'owner_withdrawal',    'fixed'),
  ('DOAÇÃO',            'owner_withdrawal',    'variable'),
  ('EMPRÉSTIMO',        'debt_financing',      'fixed'),
  ('CARTÃO DE CRÉDITO', 'debt_financing',      'variable'),
  ('Investimento',      'investment',          'variable');

UPDATE public.financial_categories c
SET expense_group = e.expense_group, expense_behavior = e.behavior, updated_by = 'reclassificacao-dev'
FROM _existing e
WHERE c.organization_id = :'org'::uuid AND c.type = 'expense' AND c.deleted_at IS NULL AND c.name = e.name;

-- 4) Conferência (antes de decidir COMMIT/ROLLBACK).
\echo '--- movidos por origem -> destino'
SELECT src, tgt, count(*) AS lancamentos FROM _moves GROUP BY 1, 2 ORDER BY 1, 3 DESC;

\echo '--- categorias de despesa depois'
SELECT fc.name, fc.expense_group AS grupo, fc.expense_behavior AS comportamento, count(t.id) AS lancamentos, round(coalesce(sum(t.amount), 0)) AS total
FROM public.financial_categories fc
LEFT JOIN public.financial_transactions t ON t.category_id = fc.id AND t.deleted_at IS NULL
WHERE fc.organization_id = :'org'::uuid AND fc.type = 'expense' AND fc.deleted_at IS NULL
GROUP BY 1, 2, 3 ORDER BY 2, 3, 5 DESC;

\echo '--- invariante: total e quantidade de despesas ativas (deve ser igual antes e depois)'
SELECT count(*) AS despesas, round(sum(amount), 2) AS total FROM public.financial_transactions
WHERE organization_id = :'org'::uuid AND deleted_at IS NULL AND type = 'expense';

:finish;
