import type { SupabaseClient } from '@supabase/supabase-js'

export interface CreateNotificationsInput {
  organizationId: string
  userIds: string[]
  body: string
  linkPath: string
  category: string
  source: string
}

/**
 * Cria notificações in-app (type 'system', canal in_app, sem e-mail), uma linha por destinatário,
 * em um único insert. Não grava nada sem organização, sem destinatários ou com texto vazio.
 * Lança em erro de banco: quem chama decide se a falha é fatal.
 */
export async function createNotifications(supabase: SupabaseClient, input: CreateNotificationsInput): Promise<void> {
  const organizationId = typeof input.organizationId === 'string' ? input.organizationId.trim() : ''
  const body = typeof input.body === 'string' ? input.body.trim() : ''
  const userIds = [...new Set((input.userIds || []).filter(id => typeof id === 'string' && id))]
  if (!organizationId || !body || userIds.length === 0) return

  const rows = userIds.map(userId => ({
    user_id: userId,
    organization_id: organizationId,
    type: 'system',
    body,
    link_path: input.linkPath,
    channels: ['in_app'],
    category: input.category,
    source: input.source
  }))
  const { error } = await supabase.from('notifications').insert(rows)
  if (error) throw new Error(`Failed to create notifications: ${error.message}`)
}

/**
 * Destinatários do aviso de comissões desatualizadas: usuários ATIVOS da organização que são
 * dono, admin (role de sistema 'admin') ou têm 'financial.update' concedido. Sem duplicatas.
 */
export async function getCommissionStaleRecipients(supabase: SupabaseClient, organizationId: string): Promise<string[]> {
  if (!organizationId) return []

  const { data: profiles, error: profilesError } = await supabase
    .from('user_profiles')
    .select('user_id, role_id, is_owner, is_active')
    .eq('organization_id', organizationId)
  if (profilesError) throw new Error(`Failed to list recipients: ${profilesError.message}`)

  const active = (profiles || []).filter(p => p.is_active !== false && p.user_id)
  const roleIds = [...new Set(active.map(p => p.role_id as string | null).filter((id): id is string => !!id))]

  const adminRoleIds = new Set<string>()
  const grantedRoleIds = new Set<string>()
  if (roleIds.length > 0) {
    const { data: roles, error: rolesError } = await supabase
      .from('roles').select('id, name, is_system_role').in('id', roleIds)
    if (rolesError) throw new Error(`Failed to list roles: ${rolesError.message}`)
    for (const r of roles || []) if (r.name === 'admin' && r.is_system_role === true) adminRoleIds.add(r.id as string)

    const { data: action, error: actionError } = await supabase
      .from('actions').select('id').eq('code', 'financial.update').is('deleted_at', null).maybeSingle()
    if (actionError) throw new Error(`Failed to resolve action: ${actionError.message}`)
    if (action) {
      const { data: grants, error: grantsError } = await supabase
        .from('role_actions').select('role_id, is_granted').eq('action_id', action.id).in('role_id', roleIds)
      if (grantsError) throw new Error(`Failed to list grants: ${grantsError.message}`)
      for (const g of grants || []) if (g.is_granted) grantedRoleIds.add(g.role_id as string)
    }
  }

  const result = new Set<string>()
  for (const p of active) {
    const roleId = p.role_id as string | null
    if (p.is_owner === true || (roleId && (adminRoleIds.has(roleId) || grantedRoleIds.has(roleId)))) {
      result.add(String(p.user_id))
    }
  }
  return [...result]
}
