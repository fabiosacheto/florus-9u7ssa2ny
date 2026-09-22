/* T-F1-007 — Papéis e permissões (matriz do champion, 2026-09-21)
   - vendedor: só os pedidos dos seus clientes (RLS server-side)
   - gestor: vê tudo, troca responsável, compartilha pedidos, aprova rollback
   - admin: configura usuários/auditoria, sem aprovar regra de negócio sozinho
   - lead: reservado para o portal do cliente (fases futuras)
   O RLS real está nas regras da coleção + hooks; este módulo só expõe helpers. */

import pb from '@/lib/pocketbase/client'

export type Papel = 'lead' | 'vendedor' | 'gestor' | 'admin' | ''

export function papelAtual(): Papel {
  const m = pb.authStore.model
  return ((m?.role as Papel) || '') as Papel
}

export function ehVendedor(): boolean {
  return papelAtual() === 'vendedor'
}

export function ehGestor(): boolean {
  return papelAtual() === 'gestor'
}

export function ehAdmin(): boolean {
  return papelAtual() === 'admin'
}

export function podeVerTudo(): boolean {
  const p = papelAtual()
  return p === 'gestor' || p === 'admin'
}

export function podeTrocarResponsavel(): boolean {
  return podeVerTudo()
}

export function podeGerenciarUsuarios(): boolean {
  return ehAdmin() || ehGestor()
}

// Rótulos legíveis para a interface
export const ROTULO_PAPEL: Record<Papel, string> = {
  lead: 'Lead (cliente)',
  vendedor: 'Vendedor',
  gestor: 'Gestor',
  admin: 'Administrador',
  '': 'Sem papel',
}
