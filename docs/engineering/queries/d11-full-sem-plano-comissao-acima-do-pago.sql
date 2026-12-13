-- DI-11-02 (READ-ONLY, NAO EXECUTAR sem autorizacao do dono).
-- OS em modo de comissao 'full', SEM linha 'installment' ativa, cuja comissao ativa (pendente + paga) esta
-- ACIMA do direito proporcional ao PAGO. Sao OS legadas que receberam 100% pela regra antiga de 'full'
-- (avulso/adiantamento liberavam cheio). Pela regra nova, 'full' sem plano so tem comissao quando as linhas
-- PAGAS cobrem o total; chamadas que so aumentam (avulso, pagar linha, editar OS, generate-commissions
-- automatico) NAO reduzem a pendente existente (protecao DI-11-02). Estorno de recebimento e exclusao de
-- linha ainda podem reduzir. Esta consulta lista o que ficaria "acima do pago" para decisao do dono.
--
-- Direito por OS = service_orders.commission_amount (ultimo valor calculado). Pago = soma das linhas 'paid'.
-- Nenhuma escrita. Revisar por organizacao antes de qualquer acao.

with pago as (
  select i.organization_id, i.service_order_id, sum(i.amount) as pago_total
  from service_order_installments i
  where i.deleted_at is null and i.status = 'paid'
  group by 1, 2
),
com as (
  select r.organization_id, r.service_order_id,
         sum(r.amount) as comissao_ativa,
         sum(r.amount) filter (where r.status = 'pending') as comissao_pendente,
         sum(r.amount) filter (where r.status = 'paid') as comissao_paga
  from employee_financial_records r
  where r.deleted_at is null and r.record_type = 'commission'
  group by 1, 2
)
select o.organization_id,
       o.id as service_order_id,
       o.number,
       o.status,
       o.total_amount,
       coalesce(p.pago_total, 0) as pago_total,
       o.commission_amount as direito,
       round(o.commission_amount * least(1, coalesce(p.pago_total, 0) / nullif(o.total_amount, 0)), 2) as direito_proporcional_ao_pago,
       c.comissao_ativa,
       c.comissao_pendente,
       c.comissao_paga
from service_orders o
join com c on c.service_order_id = o.id and c.organization_id = o.organization_id
left join pago p on p.service_order_id = o.id and p.organization_id = o.organization_id
where o.deleted_at is null
  and o.commission_release_mode = 'full'
  and not exists (
    select 1 from service_order_installments i
    where i.service_order_id = o.id and i.organization_id = o.organization_id
      and i.kind = 'installment' and i.deleted_at is null
  )
  and coalesce(p.pago_total, 0) < o.total_amount - 0.01          -- pago nao cobre o total
  and c.comissao_ativa > round(o.commission_amount * least(1, coalesce(p.pago_total, 0) / nullif(o.total_amount, 0)), 2) + 0.01
order by o.organization_id, o.number;
