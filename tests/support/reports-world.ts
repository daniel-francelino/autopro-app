// Fixture única dos relatórios (Fase 0 do plano docs/engineering/reports-audit-backlog-implementation-plan.md).
// Matriz de cenários: docs/testing/reports-phase0-scenario-matrix.md.
//  - baseWorld(): linhas VERBATIM do seed() de reports-consistency.test.ts (golden R33 não muda).
//  - extendedWorld(): base + linhas novas (ids novos). Só adiciona; os únicos ajustes em linhas da base são
//    `employee_responsible_id` e `items` de OS (campos que os relatórios de overview/lucro/caixa/devedores não leem).
//  - orgBWorld(): linhas da org B (isolamento).
//  - buildWorld({ extended, orgB }): combinação pronta para createFakeSupabase.
// Hoje fixo do teste: 2026-03-25 (o teste instala vi.useFakeTimers). Período: 2026-03-01..2026-03-31.
export type Row = Record<string, unknown>
export type World = Record<string, Row[]>

export const BASE_REPORT_CODES = ['reports.commissions', 'reports.costs', 'reports.debtors', 'reports.purchases', 'reports.profit', 'reports.view']
// Códigos adicionais usados por customers/suppliers/employees/sales-items (e export-*).
export const EXTRA_REPORT_CODES = ['reports.suppliers', 'reports.customers', 'reports.employees', 'reports.sales']
export const ALL_REPORT_CODES = [...BASE_REPORT_CODES, ...EXTRA_REPORT_CODES]

export const base = { organization_id: 'org-a', deleted_at: null }
const baseB = { organization_id: 'org-b', deleted_at: null }

export function order(id: string, o: Row): Row {
  return { id, ...base, client_id: 'c1', payment_method: 'pix', total_cost_amount: 0, commission_amount: 0, is_installment: false, payment_status: 'pending', items: [], ...o }
}

export function baseWorld(): World {
  return {
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    // Fase 7: o usuário de teste recebe os códigos de relatório (guard por action nas rotas GET).
    roles: [{ id: 'r', name: 'relatorios', is_system_role: false, organization_id: 'org-a' }],
    actions: BASE_REPORT_CODES.map((code, i) => ({ id: `act-${i}`, code, deleted_at: null })),
    role_actions: BASE_REPORT_CODES.map((_, i) => ({ role_id: 'r', action_id: `act-${i}`, is_granted: true })),
    subscriptions: [{ id: 's1', organization_id: 'org-a', plan_key: 'pro', status: 'active', deleted_at: null }],
    clients: [{ id: 'c1', ...base, name: 'Cliente 1', created_at: '2026-03-02T10:00:00Z' }, { id: 'c2', ...base, name: 'Cliente 2', created_at: '2026-01-02T10:00:00Z' }],
    employees: [{ id: 'e1', ...base, name: 'Ana' }, { id: 'e2', ...base, name: 'Bruno' }],
    vehicles: [],
    appointments: [],
    service_orders: [
      order('A', { number: '1', status: 'completed', entry_date: '2026-03-05', total_amount: 1000, total_cost_amount: 300, commission_amount: 100, payment_status: 'paid', is_installment: true }),
      order('B', { number: '2', status: 'completed', entry_date: '2026-03-12', total_amount: 600, total_cost_amount: 100, commission_amount: 60, payment_status: 'partial', is_installment: true, client_id: 'c2' }),
      order('C', { number: '3', status: 'completed', entry_date: '2026-03-20', total_amount: 500, payment_status: 'pending', expected_payment_date: '2026-03-25' }),
      order('D', { number: '4', status: 'cancelled', entry_date: '2026-03-15', total_amount: 800 }),
      order('E', { number: '5', status: 'estimate', entry_date: '2026-03-16', total_amount: 300 }),
      order('F', { number: '6', status: 'in_progress', entry_date: '2026-03-18', total_amount: 400 }),
      order('G', { number: '7', status: 'completed', entry_date: '2026-02-28', total_amount: 700, payment_status: 'paid' }),
      order('H', { number: '8', status: 'completed', entry_date: '2026-03-09', total_amount: 999, deleted_at: '2026-03-10T00:00:00Z' })
    ],
    service_order_installments: [
      { id: 'iA', ...base, service_order_id: 'A', kind: 'installment', installment_number: 1, amount: 1000, status: 'paid', due_date: '2026-03-06' },
      { id: 'iB1', ...base, service_order_id: 'B', kind: 'installment', installment_number: 1, amount: 200, status: 'paid', due_date: '2026-03-13' },
      { id: 'iB2', ...base, service_order_id: 'B', kind: 'installment', installment_number: 2, amount: 400, status: 'pending', due_date: '2026-03-27' },
      { id: 'iF', ...base, service_order_id: 'F', kind: 'down_payment', installment_number: 1, amount: 100, status: 'paid', due_date: '2026-03-10' }
    ],
    financial_transactions: [
      { id: 't1', ...base, type: 'income', status: 'paid', amount: 1000, due_date: '2026-03-06', service_order_id: 'A', service_order_installment_id: 'iA' },
      { id: 't2', ...base, type: 'income', status: 'paid', amount: 200, due_date: '2026-03-13', service_order_id: 'B', service_order_installment_id: 'iB1' },
      { id: 't3', ...base, type: 'income', status: 'paid', amount: 100, due_date: '2026-03-10', service_order_id: 'F', service_order_installment_id: 'iF' },
      { id: 't4', ...base, type: 'expense', status: 'paid', amount: 150, due_date: '2026-03-08', category_id: 'cat1' },
      { id: 't5', ...base, type: 'expense', status: 'pending', amount: 80, due_date: '2026-03-30', category_id: 'cat1' },
      { id: 't6', ...base, type: 'expense', status: 'paid', amount: 60, due_date: '2026-03-31', category_id: 'cat-sal' },
      { id: 't7', ...base, type: 'expense', status: 'cancelled', amount: 999, due_date: '2026-03-15', category_id: 'cat1' },
      { id: 't8', ...base, type: 'income', status: 'paid', amount: 5000, due_date: '2026-04-02', service_order_id: 'A' }
    ],
    financial_categories: [{ id: 'cat1', ...base, name: 'Aluguel', type: 'expense' }, { id: 'cat-sal', ...base, name: 'Salários', type: 'expense' }],
    employee_financial_records: [
      { id: 'r1', organization_id: 'org-a', employee_id: 'e1', service_order_id: 'A', record_type: 'commission', amount: 100, status: 'paid', reference_date: '2026-03-05' },
      { id: 'r2', organization_id: 'org-a', employee_id: 'e2', service_order_id: 'B', record_type: 'commission', amount: 30, status: 'pending', reference_date: '2026-03-12' },
      { id: 'r3', organization_id: 'org-a', employee_id: 'e1', service_order_id: 'H', record_type: 'commission', amount: 99, status: 'pending', reference_date: '2026-03-09' },
      { id: 'r4', organization_id: 'org-a', employee_id: 'e1', service_order_id: null, record_type: 'bonus', amount: 40, status: 'pending', reference_date: '2026-03-31' },
      { id: 'r5', organization_id: 'org-a', employee_id: 'e2', service_order_id: 'C', record_type: 'commission', amount: 25, status: 'cancelled', reference_date: '2026-03-20' }
    ]
  }
}

/** Base + dados novos (matriz seção 2). Todos os ids novos; ajustes na base: responsável e itens de D/E. */
export function extendedWorld(): World {
  const w = baseWorld()
  const rows = (t: string) => w[t] as Row[]
  const patch = (t: string, id: string, p: Row) => Object.assign(rows(t).find(r => r.id === id)!, p)

  // Responsáveis (employees) e itens das OS da base (D e E ganham 1 item cada).
  patch('service_orders', 'A', { employee_responsible_id: 'e1' })
  patch('service_orders', 'B', { employee_responsible_id: 'e2' })
  patch('service_orders', 'C', { employee_responsible_id: 'e2' })
  patch('service_orders', 'D', { items: [{ description: 'Freio', quantity: 1, unit_price: 800, total_amount: 800 }] })
  patch('service_orders', 'E', { items: [{ description: 'Revisão', quantity: 1, unit_price: 300, total_amount: 300 }] })

  // Ações extras (customers/suppliers/employees/sales) para o usuário de teste.
  w.actions!.push(...EXTRA_REPORT_CODES.map((code, i) => ({ id: `act-${BASE_REPORT_CODES.length + i}`, code, deleted_at: null })))
  w.role_actions!.push(...EXTRA_REPORT_CODES.map((_, i) => ({ role_id: 'r', action_id: `act-${BASE_REPORT_CODES.length + i}`, is_granted: true })))

  w.clients!.push({ id: 'c3', ...base, name: 'Cliente 3', created_at: '2026-03-03T10:00:00Z' })

  w.service_orders!.push(
    order('I', {
      number: '9', status: 'invoiced', entry_date: '2026-03-08', total_amount: 400, total_cost_amount: 100, commission_amount: 40, payment_status: 'pending',
      payment_method: null, client_id: 'c3', employee_responsible_id: 'e1', is_installment: true,
      items: [
        { description: 'Pastilha', quantity: 2, unit_price: 100, total_amount: 200, cost_amount: 50 },
        { description: 'Mão de obra', quantity: 1, unit_price: 200, total_amount: 200, cost_amount: 0 }
      ]
    }),
    order('J', {
      number: '10', status: 'delivered', entry_date: '2026-03-22', total_amount: 300, total_cost_amount: 50, payment_status: 'paid', is_installment: false,
      items: [{ description: 'Filtro', quantity: 1, unit_price: 300, total_amount: 300, cost_amount: 50 }]
    }),
    order('K', {
      number: '11', status: 'completed', entry_date: '2026-03-11', total_amount: 150, total_cost_amount: 20, payment_status: 'paid', client_id: 'c2',
      items: [
        { description: 'Peça X', quantity: 1, unit_price: 50, total_amount: 0, cost_amount: 20 },
        { description: 'Serviço Y', quantity: 1, unit_price: 150, total_amount: 150, cost_amount: 0 }
      ]
    })
  )

  w.service_order_installments!.push(
    { id: 'iI1', ...base, service_order_id: 'I', kind: 'installment', installment_number: 1, amount: 150, status: 'pending', due_date: '2026-03-10' },
    { id: 'iI2', ...base, service_order_id: 'I', kind: 'installment', installment_number: 2, amount: 250, status: 'pending', due_date: '2026-03-28' },
    { id: 'iI3', ...base, service_order_id: 'I', kind: 'installment', installment_number: 3, amount: 100, status: 'cancelled', due_date: '2026-03-12' }
  )

  w.financial_transactions!.push(
    { id: 't9', ...base, type: 'income', status: 'paid', amount: 300, due_date: '2026-03-22', service_order_id: 'J' },
    { id: 't10', ...base, type: 'expense', status: 'paid', amount: 40, due_date: '2026-03-12', category_id: null }
  )

  w.employee_financial_records!.push(
    { id: 'r6', organization_id: 'org-a', employee_id: 'e1', service_order_id: 'I', record_type: 'commission', amount: 40, status: 'pending', reference_date: '2026-03-08' },
    { id: 'r8', organization_id: 'org-a', employee_id: 'e1', service_order_id: null, record_type: 'bonus', amount: 20, status: 'paid', reference_date: '2026-03-15', payment_date: '2026-03-15' }
  )

  w.suppliers = [
    { id: 's1', ...base, name: 'Auto Peças Alfa' },
    { id: 's2', ...base, name: 'Beta' }
  ]
  w.purchases = [
    { id: 'P1', ...base, supplier_id: 's1', purchase_date: '2026-03-05', total_amount: 700, payment_status: 'paid', payment_date: '2026-03-05', invoice_number: 'NF-1', items: [{ description: 'Filtro', quantity: 4 }, { description: 'Óleo', quantity: 2 }] },
    { id: 'P2', ...base, supplier_id: 's1', purchase_date: '2026-03-12', total_amount: 300, payment_status: 'pending', due_date: '2026-03-20', invoice_number: 'NF-2', items: [{ description: 'Filtro', quantity: 1 }] },
    { id: 'P3', ...base, supplier_id: 's2', purchase_date: '2026-03-18', total_amount: 200, payment_status: 'pending', due_date: '2026-04-05', invoice_number: 'NF-3', items: [{ description: 'Pastilha', quantity: 2 }] },
    { id: 'P4', ...base, supplier_id: null, purchase_date: '2026-03-20', total_amount: 150, payment_status: 'paid', payment_date: '2026-03-20', invoice_number: 'NF-4', items: [] },
    { id: 'P5', ...base, supplier_id: 's1', purchase_date: '2026-02-27', total_amount: 999, payment_status: 'paid', items: [] },
    { id: 'P6', ...base, supplier_id: 's1', purchase_date: '2026-03-09', total_amount: 888, payment_status: 'paid', deleted_at: '2026-03-10T00:00:00Z', items: [] }
  ]
  w.purchase_returns = [
    { id: 'R1', ...base, purchase_id: 'P1', supplier_id: 's1', return_date: '2026-03-15', total_returned_amount: 100, status: 'completed' },
    { id: 'R2', ...base, purchase_id: 'P3', supplier_id: 's2', return_date: '2026-03-16', total_returned_amount: 50, status: 'cancelled' }
  ]
  w.products = []
  w.product_categories = []
  return w
}

/** Somente linhas da org B (ids próprios), todas em março/2026. */
export function orgBWorld(): World {
  return {
    clients: [{ id: 'cb', ...baseB, name: 'Cliente B', created_at: '2026-03-02T10:00:00Z' }],
    employees: [{ id: 'e3', ...baseB, name: 'Carlos' }],
    service_orders: [{ id: 'X', ...baseB, number: '777', client_id: 'cb', status: 'completed', entry_date: '2026-03-05', total_amount: 123456, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: false, employee_responsible_id: 'e3', items: [{ description: 'Item B', quantity: 1, unit_price: 123456, total_amount: 123456, cost_amount: 1 }] }],
    financial_transactions: [
      { id: 'tb1', ...baseB, type: 'expense', status: 'paid', amount: 777, due_date: '2026-03-10', category_id: 'cat-b' },
      { id: 'tb2', ...baseB, type: 'income', status: 'paid', amount: 888, due_date: '2026-03-10' }
    ],
    financial_categories: [{ id: 'cat-b', ...baseB, name: 'Categoria B', type: 'expense' }],
    employee_financial_records: [{ id: 'rb1', organization_id: 'org-b', employee_id: 'e3', service_order_id: 'X', record_type: 'commission', amount: 5000, status: 'pending', reference_date: '2026-03-05' }],
    suppliers: [{ id: 's-b', ...baseB, name: 'Fornecedor B' }],
    purchases: [{ id: 'pb', ...baseB, supplier_id: 's-b', purchase_date: '2026-03-10', total_amount: 5555, payment_status: 'pending', due_date: '2026-03-30', invoice_number: 'NF-B', items: [{ description: 'Peça B', quantity: 1 }] }],
    purchase_returns: [{ id: 'rtb', ...baseB, purchase_id: 'pb', supplier_id: 's-b', return_date: '2026-03-12', total_returned_amount: 30, status: 'completed' }]
  }
}

function merge(a: World, b: World): World {
  const out: World = { ...a }
  for (const [table, rows] of Object.entries(b)) out[table] = [...(out[table] ?? []), ...rows]
  return out
}

export function buildWorld(opts: { extended?: boolean, orgB?: boolean } = {}): World {
  const world = opts.extended ? extendedWorld() : baseWorld()
  return opts.orgB ? merge(world, orgBWorld()) : world
}
