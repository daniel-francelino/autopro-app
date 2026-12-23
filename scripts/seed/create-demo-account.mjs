// Cria a conta de demonstração (oficina própria + usuário com todas as permissões) só com inserções.
// Plano: docs/engineering/plano-conta-demo-producao.md
//
//   node scripts/seed/create-demo-account.mjs                      # simulação na stack local
//   node scripts/seed/create-demo-account.mjs --apply              # grava na stack local
//   node scripts/seed/create-demo-account.mjs --prod               # simulação em produção (.env.prod)
//   node scripts/seed/create-demo-account.mjs --prod --apply --confirm=<ref do projeto>
//   ... --reset-password                                           # troca só a senha do usuário demo
//
// A senha vem de DEMO_PASSWORD ou é pedida no terminal; nunca fica no repositório.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { DEFAULT_FINANCIAL_CATEGORIES } from '../../server/utils/financial-category-defaults.ts'
import { buildDemoData, demoId, DEMO_EMAIL, DEMO_ORG_ID } from './demo-account-data.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const known = ['--apply', '--prod', '--reset-password']
const unknown = args.filter(a => !known.includes(a) && !a.startsWith('--confirm='))
if (unknown.length) fail(`Opção desconhecida: ${unknown.join(', ')}`)

const prod = args.includes('--prod')
const apply = args.includes('--apply')
const reset = args.includes('--reset-password')
const confirm = args.find(a => a.startsWith('--confirm='))?.slice('--confirm='.length)

function fail(message) {
  console.error(message)
  process.exit(1)
}

function readEnv(file) {
  return Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/)
    .filter(line => /^[A-Z0-9_]+=/.test(line))
    .map((line) => {
      const i = line.indexOf('=')
      return [line.slice(0, i), line.slice(i + 1).trim().replace(/^(["'])(.*)\1$/, '$2')]
    }))
}

function target() {
  if (prod) {
    const env = readEnv(join(root, '.env.prod'))
    return { url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_ROLE_KEY }
  }
  const env = readEnv(join(root, 'supabase', 'e2e', 'dev.env'))
  return { url: `http://127.0.0.1:${process.env.GATEWAY_PORT || env.GATEWAY_PORT}`, key: env.SERVICE_ROLE_KEY }
}

async function askPassword() {
  let password = process.env.DEMO_PASSWORD
  if (!password) {
    if (!process.stdin.isTTY) fail('Defina DEMO_PASSWORD ou rode em um terminal interativo.')
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    process.stdout.write('Senha do usuário demo (não aparece na tela): ')
    rl._writeToOutput = () => {}
    password = await new Promise(resolve => rl.question('', resolve))
    rl.close()
    process.stdout.write('\n')
  }
  if (password.length < 8) fail('A senha precisa ter pelo menos 8 caracteres.')
  return password
}

const { url, key } = target()
if (!url || !key) fail('SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente.')
const projectRef = new URL(url).hostname.split('.')[0]
if (prod && apply && confirm !== projectRef) {
  fail(`Para gravar em produção, repita o comando com --confirm=${projectRef}`)
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

async function must(query, what) {
  const { data, error } = await query
  if (error) throw new Error(`${what}: ${error.message}`)
  return data
}

async function findUser() {
  for (let page = 1; ; page++) {
    const { users } = await must(db.auth.admin.listUsers({ page, perPage: 1000 }), 'listar usuários')
    const found = users.find(u => u.email === DEMO_EMAIL)
    if (found || users.length < 1000) return found ?? null
  }
}

const findProfile = userId => must(
  db.from('user_profiles').select('organization_id, is_owner').eq('user_id', userId).maybeSingle(),
  'ler perfil'
)

// Nunca sobrescreve: linha que já existe é ignorada.
const insert = (table, rows) => must(
  db.from(table).upsert(rows, { onConflict: 'id', ignoreDuplicates: true }),
  table
)

async function resetPassword(user, profile) {
  if (!user || profile?.organization_id !== DEMO_ORG_ID || profile.is_owner) {
    fail('Usuário demo não encontrado na oficina demo. Nada foi alterado.')
  }
  if (!apply) return console.log('Simulação: a senha do usuário demo seria alterada. Use --apply.')
  const password = await askPassword()
  await must(db.auth.admin.updateUserById(user.id, { password }), 'trocar senha')
  console.log('Senha do usuário demo alterada.')
}

async function create(user, profile) {
  if (profile?.organization_id === DEMO_ORG_ID) {
    return console.log('A conta demo já existe. Nada foi gravado.')
  }
  // Só retoma um usuário criado por este script que ficou sem oficina (execução interrompida).
  if (user && (!user.user_metadata?.demo_account || profile?.organization_id || profile?.is_owner)) {
    fail(`Já existe um usuário ${DEMO_EMAIL} que não é o da demo. Nada foi gravado.`)
  }

  const data = buildDemoData(DEFAULT_FINANCIAL_CATEGORIES)
  console.table({
    'oficina': data.organization.name,
    'login': DEMO_EMAIL,
    'clientes': data.clients.length,
    'veículos': data.vehicles.length,
    'funcionários': data.employees.length,
    'produtos': data.products.length,
    'ordens de serviço': data.serviceOrders.length,
    'lançamentos': data.transactions.length,
    'saldo da conta': data.bankAccount.current_balance
  })
  if (!apply) return console.log('Simulação: nada foi gravado. Use --apply.')

  const password = await askPassword()

  await insert('organizations', [data.organization])

  // Reaproveita o papel admin global, como o cadastro real; sem ele, cria o da própria demo.
  let role = await must(db.from('roles').select('id').is('organization_id', null).eq('name', 'admin').eq('is_system_role', true).maybeSingle(), 'papel admin')
  if (!role) {
    role = { id: demoId('role:admin') }
    await insert('roles', [{ id: role.id, organization_id: DEMO_ORG_ID, name: 'admin', display_name: 'Administrador', is_system_role: true, created_by: 'demo-account-script' }])
  }

  await insert('subscriptions', [data.subscription])
  await insert('financial_categories', data.financialCategories)
  await insert('bank_accounts', [data.bankAccount])
  await insert('product_categories', data.productCategories)
  await insert('products', data.products)
  await insert('clients', data.clients)
  await insert('vehicles', data.vehicles)
  await insert('employees', data.employees)
  await insert('service_orders', data.serviceOrders)
  await insert('service_order_installments', data.installments.map(row => ({ ...row, financial_transaction_id: null })))
  await insert('financial_transactions', data.transactions)
  for (const row of data.installments.filter(r => r.financial_transaction_id)) {
    await must(db.from('service_order_installments')
      .update({ financial_transaction_id: row.financial_transaction_id })
      .eq('id', row.id)
      .eq('organization_id', DEMO_ORG_ID)
      .is('financial_transaction_id', null), 'vincular parcela')
  }
  await insert('bank_account_statements', data.statements)

  // Usuário e perfil por último: a conta só "existe" quando os dados estão completos.
  const userId = user?.id ?? (await must(db.auth.admin.createUser({
    email: DEMO_EMAIL, password, email_confirm: true, user_metadata: { name: 'Usuário Demo', demo_account: true }
  }), 'criar usuário')).user.id
  if (user) await must(db.auth.admin.updateUserById(userId, { password }), 'definir senha')

  await must(db.from('user_preferences').upsert({ user_id: userId, primary_color: 'purple', neutral_color: 'slate', color_mode: 'light', timezone: 'America/Sao_Paulo' }, { onConflict: 'user_id', ignoreDuplicates: true }), 'preferências')
  await must(db.from('notification_preferences').upsert({ user_id: userId, channel_in_app: true, channel_email: false }, { onConflict: 'user_id', ignoreDuplicates: true }), 'notificações')
  await must(db.from('user_profiles').upsert({
    user_id: userId, organization_id: DEMO_ORG_ID, role_id: role.id, email: DEMO_EMAIL,
    display_name: 'Usuário Demo', is_active: true, is_owner: false
  }, { onConflict: 'user_id' }), 'perfil')

  console.log(`Conta demo criada. Login: ${DEMO_EMAIL}`)
}

console.log(`Destino: ${prod ? 'PRODUÇÃO' : 'local'} (${url})`)
try {
  const user = await findUser()
  const profile = user ? await findProfile(user.id) : null
  await (reset ? resetPassword(user, profile) : create(user, profile))
} catch (error) {
  fail(`Falhou: ${error.message}\nO que já foi gravado pertence à oficina ${DEMO_ORG_ID}; rodar de novo completa o que faltar.`)
}
