// Dados fictícios da conta de demonstração. Puro (sem banco): usado por create-demo-account.mjs.
// Os ids são determinísticos, então rodar de novo só completa o que faltar, sem duplicar.
import { createHash } from 'node:crypto'

export const DEMO_EMAIL = 'demo@autopro.test'

export function demoId(key) {
  const h = createHash('sha1').update(`autopro-demo-account:${key}`).digest('hex')
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export const DEMO_ORG_ID = demoId('organization')

const AUTHOR = 'demo-account-script'
const FIRST_OS_NUMBER = 1001
const INITIAL_BALANCE = 5000

const CLIENTS = [
  ['Cliente Exemplo Ana', 'pf'], ['Cliente Exemplo Bruno', 'pf'], ['Cliente Exemplo Carla', 'pf'],
  ['Cliente Exemplo Diego', 'pf'], ['Cliente Exemplo Elisa', 'pf'], ['Cliente Exemplo Fábio', 'pf'],
  ['Cliente Exemplo Gabriela', 'pf'], ['Transportadora Fictícia Ltda', 'pj'],
  ['Locadora Modelo Ltda', 'pj'], ['Padaria Demonstração ME', 'pj']
]

const VEHICLES = [
  ['Fiat', 'Uno', 2015], ['Volkswagen', 'Gol', 2018], ['Chevrolet', 'Onix', 2020], ['Ford', 'Ka', 2017],
  ['Toyota', 'Corolla', 2019], ['Honda', 'Civic', 2016], ['Hyundai', 'HB20', 2021], ['Renault', 'Sandero', 2018],
  ['Fiat', 'Strada', 2022], ['Volkswagen', 'Saveiro', 2019], ['Chevrolet', 'S10', 2017], ['Ford', 'Ranger', 2020]
]

const EMPLOYEES = ['Mecânico Exemplo João', 'Mecânica Exemplo Marina', 'Atendente Exemplo Paulo']

// [nome, categoria, preço de venda, custo]
const PRODUCTS = [
  ['Troca de óleo (mão de obra)', 0, 200, 0], ['Alinhamento', 0, 225, 0], ['Balanceamento', 0, 150, 0],
  ['Revisão de freios', 0, 375, 0], ['Diagnóstico eletrônico', 0, 300, 0], ['Troca de embreagem', 0, 1125, 0],
  ['Limpeza de bicos', 0, 450, 0], ['Higienização do ar-condicionado', 0, 325, 0],
  ['Óleo 5W30 (litro)', 1, 55, 32], ['Filtro de óleo', 1, 68, 33], ['Filtro de ar', 1, 90, 45],
  ['Filtro de combustível', 1, 75, 39], ['Pastilha de freio', 1, 285, 165], ['Disco de freio', 1, 480, 315],
  ['Kit de embreagem', 1, 1170, 780], ['Bateria 60Ah', 1, 780, 540], ['Vela de ignição', 1, 53, 27],
  ['Correia dentada', 1, 210, 128], ['Amortecedor', 2, 570, 375], ['Pneu 175/70 R13', 2, 540, 405]
]

const PRODUCT_CATEGORIES = ['Serviços', 'Peças', 'Suspensão e pneus']

// [dias atrás, status, pagamento, forma, índices dos produtos]
const ORDERS = [
  [55, 'completed', 'paid', 'pix', [0, 8, 9]],
  [50, 'completed', 'paid', 'credit_card', [3, 12]],
  [44, 'completed', 'pending', 'bank_slip', [5, 14]],
  [39, 'completed', 'paid', 'cash', [1, 2]],
  [33, 'completed', 'paid', 'debit_card', [4, 16]],
  [27, 'completed', 'paid', 'pix', [15]],
  [21, 'completed', 'paid', 'credit_card', [18, 1]],
  [16, 'completed', 'paid', 'pix', [0, 8, 9, 10]],
  [12, 'completed', 'pending', 'pix', [3, 12, 13]],
  [8, 'completed', 'paid', 'cash', [6]],
  [4, 'completed', 'pending', 'pix', [7]],
  [7, 'in_progress', 'pending', null, [5, 14]],
  [5, 'in_progress', 'pending', null, [4, 17]],
  [3, 'waiting_for_part', 'pending', null, [3, 13]],
  [2, 'in_progress', 'pending', null, [19, 1, 2]],
  [2, 'open', 'pending', null, [0, 8]],
  [1, 'open', 'pending', null, [4]],
  [6, 'estimate', 'pending', null, [18, 1]],
  [1, 'estimate', 'pending', null, [5, 14]],
  [0, 'estimate', 'pending', null, [15]]
]

// [chave, descrição, categoria padrão, valor, dias atrás (negativo = futuro), paga]
const EXPENSES = [
  ['rent-prev', 'Aluguel do galpão', 'Aluguel', 900, 48, true],
  ['rent', 'Aluguel do galpão', 'Aluguel', 900, 18, true],
  ['rent-next', 'Aluguel do galpão', 'Aluguel', 900, -12, false],
  ['power', 'Energia elétrica', 'Outros', 260, 14, true],
  ['supplier', 'Compra de peças', 'Fornecedores', 620, 25, true],
  ['supplier-next', 'Compra de peças', 'Fornecedores', 480, -9, false],
  ['tax', 'Imposto do mês', 'Impostos', 310, 11, true],
  ['ads', 'Anúncios locais', 'Marketing', 150, 6, true]
]

export function buildDemoData(categoryDefaults, now = new Date()) {
  const org = DEMO_ORG_ID
  const day = offset => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })
    .format(new Date(now.getTime() - offset * 86_400_000))
  const at = offset => `${day(offset)}T12:00:00-03:00`
  const base = (key, offset = 60) => ({ id: demoId(key), organization_id: org, created_by: AUTHOR, updated_by: AUTHOR, created_at: at(offset) })

  const financialCategories = categoryDefaults.map((c) => {
    const row = base(`financial-category:${c.type}:${c.name}`)
    delete row.updated_by
    return { ...row, ...c, is_default: true }
  })
  const category = (name, type) => {
    const found = financialCategories.find(c => c.name === name && c.type === type)
    if (!found) throw new Error(`Categoria financeira padrão ausente: ${name} (${type})`)
    return { category: found.name, category_id: found.id }
  }

  const productCategories = PRODUCT_CATEGORIES.map((name, i) => ({ ...base(`product-category:${i}`), name }))

  const products = PRODUCTS.map(([name, cat, price, cost], i) => ({
    ...base(`product:${i}`), name, type: 'unit', category_id: productCategories[cat].id,
    track_inventory: false, unit_sale_price: price, unit_cost_price: cost, code: i + 1
  }))

  const clients = CLIENTS.map(([name, personType], i) => ({
    ...base(`client:${i}`), name, person_type: personType,
    phone: `110000000${String(i).padStart(2, '0')}`, email: `cliente${i + 1}@exemplo.test`
  }))

  const vehicles = VEHICLES.map(([brand, model, year], i) => ({
    ...base(`vehicle:${i}`), client_id: clients[i % clients.length].id, brand, model, year,
    license_plate: `DMO${i % 10}A${String(10 + i)}`, fuel_type: 'flex'
  }))

  const employees = EMPLOYEES.map((name, i) => ({
    ...base(`employee:${i}`), name, person_type: 'pf', tax_id: `0000000000${i + 1}`,
    phone: `110000001${String(i).padStart(2, '0')}`
  }))

  const bankAccountId = demoId('bank-account')
  const serviceOrders = []
  const installments = []
  const transactions = []

  ORDERS.forEach(([offset, status, paymentStatus, method, productIndexes], i) => {
    const number = `OS${FIRST_OS_NUMBER + i}`
    const completed = status === 'completed'
    const items = productIndexes.map((p) => {
      const product = products[p]
      const quantity = PRODUCTS[p][0].startsWith('Óleo') ? 4 : 1
      const total = product.unit_sale_price * quantity
      return {
        product_id: product.id, description: product.name, quantity,
        unit_price: product.unit_sale_price, cost_price: product.unit_cost_price,
        total_price: total, total_amount: total, cost_amount: product.unit_cost_price * quantity,
        category_id: product.category_id, category_name: PRODUCT_CATEGORIES[PRODUCTS[p][1]],
        commissions: [], commission_total: 0, total_commission: 0
      }
    })
    const total = items.reduce((sum, item) => sum + item.total_amount, 0)
    const vehicle = vehicles[i % vehicles.length]
    const order = {
      ...base(`service-order:${i}`, offset), number, client_id: vehicle.client_id, vehicle_id: vehicle.id,
      employee_responsible_id: employees[i % 2].id, entry_date: day(offset),
      completion_date: completed ? day(offset) : null, status, payment_status: paymentStatus,
      payment_method: method, is_installment: completed, installment_count: completed ? 1 : 0,
      items, total_amount: total, total_cost_amount: items.reduce((sum, item) => sum + item.cost_amount, 0)
    }
    serviceOrders.push(order)
    if (!completed) return

    const paid = paymentStatus === 'paid'
    const installmentId = demoId(`installment:${i}`)
    const transactionId = paid ? demoId(`transaction:os:${i}`) : null
    installments.push({
      ...base(`installment:${i}`, offset), service_order_id: order.id, installment_number: 1,
      kind: 'installment', amount: total, installment_amount: total,
      // Pendente vence 30 dias depois da conclusão: há título vencido e a vencer.
      due_date: paid ? day(offset) : day(offset - 30), payment_date: paid ? day(offset) : null,
      status: paid ? 'paid' : 'pending', payment_method: method,
      bank_account_id: paid ? bankAccountId : null,
      // Preenchido depois de criar o lançamento (as duas tabelas apontam uma para a outra).
      financial_transaction_id: transactionId
    })
    if (!paid) return

    transactions.push({
      ...base(`transaction:os:${i}`, offset), description: `Recebimento 1/1 - #${number}`, amount: total,
      type: 'income', status: 'paid', due_date: day(offset), payment_date: day(offset),
      ...category('Serviços', 'income'), payment_method: method, bank_account_id: bankAccountId,
      service_order_id: order.id, service_order_installment_id: installmentId,
      is_installment: false, installment_count: 1, current_installment: 1
    })
  })

  for (const [key, description, categoryName, amount, offset, paid] of EXPENSES) {
    transactions.push({
      ...base(`transaction:expense:${key}`, Math.max(offset, 0)), description, amount,
      type: 'expense', status: paid ? 'paid' : 'pending', due_date: day(offset),
      payment_date: paid ? day(offset) : null, ...category(categoryName, 'expense'),
      payment_method: paid ? 'pix' : null, bank_account_id: paid ? bankAccountId : null,
      service_order_id: null, service_order_installment_id: null,
      is_installment: false, installment_count: 1, current_installment: 1
    })
  }

  // Extrato encadeado em ordem de data; o saldo da conta é o saldo depois da última linha.
  let balance = INITIAL_BALANCE
  const statements = transactions
    .filter(t => t.status === 'paid')
    .sort((a, b) => a.payment_date.localeCompare(b.payment_date))
    .map((t) => {
      const previous = balance
      balance += t.type === 'income' ? t.amount : -t.amount
      return {
        id: demoId(`statement:${t.id}`), organization_id: org, bank_account_id: bankAccountId,
        financial_transaction_id: t.id, transaction_date: t.payment_date, description: t.description,
        transaction_type: t.type, amount: t.amount, previous_balance: previous,
        balance_after: balance, new_balance: balance, created_by: AUTHOR, created_at: t.created_at
      }
    })

  return {
    organization: {
      id: org, name: 'Oficina Demo AutoPRO', business_type: 'Mecânica', person_type: 'pj',
      phone: '11000000000', email: DEMO_EMAIL, is_active: true, is_internal: true,
      onboarding_completed: true, initial_service_order_number: FIRST_OS_NUMBER, created_by: AUTHOR
    },
    subscription: {
      ...base('subscription'), user_email: DEMO_EMAIL, status: 'active', plan_key: 'fiscal',
      plan_name: 'AutoPro Demo', monthly_amount: 0, start_date: at(60)
    },
    financialCategories,
    bankAccount: {
      ...base('bank-account'), account_name: 'Conta Demonstração', account_type: 'checking',
      bank_name: 'Banco Exemplo', initial_balance: INITIAL_BALANCE, current_balance: balance, is_active: true
    },
    productCategories,
    products,
    clients,
    vehicles,
    employees,
    serviceOrders,
    installments,
    transactions,
    statements
  }
}
