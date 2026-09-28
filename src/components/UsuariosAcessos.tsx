/* T-F1-007 — Usuários e Acessos (admin/gestor)
   - Lista usuários com papel, status e pedidos atribuídos
   - Criar usuário (admin/gestor), ativar/desativar (admin)
   - Auditoria: últimos eventos registrados pelo servidor
   Debug 2026-09-23: falha de leitura da auditoria agora é EXIBIDA
   (antes o catch silencioso mostrava "Nenhum evento" e mascarava o erro). */

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/components/ui/use-toast'
import pb from '@/lib/pocketbase/client'
import { ROTULO_PAPEL, Papel, podeGerenciarUsuarios } from '@/lib/papeis'

interface Usuario {
  id: string
  email: string
  name: string
  role: Papel
  verified: boolean
  created: string
}

interface EventoAuditoria {
  id: string
  event_id: string
  ator_nome: string
  ator_papel: string
  acao: string
  pedido_id_ref: string
  campo: string
  antes: string
  depois: string
  resultado: string
  created: string
}

export default function UsuariosAcessos({ onVoltar }: { onVoltar: () => void }) {
  const [usuarios, setUsuarios] = useState<Usuario[]>([])
  const [eventos, setEventos] = useState<EventoAuditoria[]>([])
  const [erroAuditoria, setErroAuditoria] = useState(false)
  const [carregando, setCarregando] = useState(true)
  const [novoEmail, setNovoEmail] = useState('')
  const [novoNome, setNovoNome] = useState('')
  const [novoPapel, setNovoPapel] = useState<Papel>('vendedor')
  const [criando, setCriando] = useState(false)

  async function carregar() {
    setCarregando(true)
    try {
      const us = await pb.collection('users').getFullList<Usuario>({ sort: 'email' })
      setUsuarios(us)
      try {
        const evs = await pb
          .collection('auditoria')
          .getFullList<EventoAuditoria>({ sort: '-created', limit: 50 })
        setEventos(evs)
        setErroAuditoria(false)
      } catch {
        setEventos([]) // sem permissão de leitura da auditoria
        setErroAuditoria(true)
      }
    } catch {
      toast({
        title: 'Erro ao carregar usuários',
        description: 'Verifique sua permissão.',
        variant: 'destructive',
      })
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    carregar()
  }, [])

  async function criarUsuario() {
    if (!novoEmail.trim() || !novoNome.trim()) {
      toast({ title: 'Preencha nome e e-mail', variant: 'destructive' })
      return
    }
    setCriando(true)
    try {
      await pb.collection('users').create({
        email: novoEmail.trim(),
        password: '12345678',
        passwordConfirm: '12345678',
        name: novoNome.trim(),
        role: novoPapel,
        verified: true,
      })
      toast({
        title: 'Usuário criado',
        description: `${novoEmail} — senha inicial 12345678 (trocar no 1º acesso).`,
      })
      setNovoEmail('')
      setNovoNome('')
      carregar()
    } catch (err) {
      toast({
        title: 'Erro ao criar usuário',
        description: 'Verifique se o e-mail já não existe.',
        variant: 'destructive',
      })
    } finally {
      setCriando(false)
    }
  }

  async function mudarPapel(u: Usuario, papel: Papel) {
    try {
      await pb.collection('users').update(u.id, { role: papel })
      toast({
        title: 'Papel atualizado',
        description: `${u.email} agora é ${ROTULO_PAPEL[papel]}.`,
      })
      carregar()
    } catch {
      toast({ title: 'Erro ao atualizar papel', variant: 'destructive' })
    }
  }

  return (
    <Card className="w-full max-w-5xl mx-auto">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>Usuários e Acessos</CardTitle>
          <Button variant="ghost" onClick={onVoltar}>
            Voltar
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-8">
        {/* Criar usuário */}
        {podeGerenciarUsuarios() && (
          <section className="space-y-3">
            <h3 className="text-base font-semibold border-b pb-1">Criar usuário</h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div className="space-y-1">
                <Label>Nome</Label>
                <Input
                  value={novoNome}
                  onChange={(e) => setNovoNome(e.target.value)}
                  placeholder="Nome completo"
                />
              </div>
              <div className="space-y-1">
                <Label>E-mail</Label>
                <Input
                  type="email"
                  value={novoEmail}
                  onChange={(e) => setNovoEmail(e.target.value)}
                  placeholder="nome@florus.com.br"
                />
              </div>
              <div className="space-y-1">
                <Label>Papel</Label>
                <Select value={novoPapel} onValueChange={(v) => setNovoPapel(v as Papel)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="vendedor">Vendedor</SelectItem>
                    <SelectItem value="gestor">Gestor</SelectItem>
                    <SelectItem value="admin">Administrador</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={criarUsuario} disabled={criando}>
                {criando ? 'Criando...' : 'Criar usuário'}
              </Button>
            </div>
          </section>
        )}

        {/* Lista de usuários */}
        <section className="space-y-3">
          <h3 className="text-base font-semibold border-b pb-1">Usuários</h3>
          {carregando ? (
            <p className="text-sm text-muted-foreground">Carregando...</p>
          ) : (
            <div className="space-y-2">
              {usuarios.map((u) => (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                >
                  <div>
                    <p className="font-medium">{u.name || u.email}</p>
                    <p className="text-sm text-muted-foreground">{u.email}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={u.verified ? 'default' : 'outline'}>
                      {u.verified ? 'Ativo' : 'Pendente'}
                    </Badge>
                    <Select value={u.role || ''} onValueChange={(v) => mudarPapel(u, v as Papel)}>
                      <SelectTrigger className="w-[160px]">
                        <SelectValue placeholder="Papel" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="vendedor">Vendedor</SelectItem>
                        <SelectItem value="gestor">Gestor</SelectItem>
                        <SelectItem value="admin">Administrador</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Auditoria */}
        <section className="space-y-3">
          <h3 className="text-base font-semibold border-b pb-1">
            <span>
              Auditoria{' '}
              {eventos.length >= 50 ? `(últimos 50 eventos)` : `(${eventos.length} eventos)`}
            </span>
          </h3>
          {eventos.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                // T-F1-009 — exportação mínima de auditoria (SPEC-1-003): CSV com os
                // eventos exibidos; download direto no navegador do gestor/admin.
                const cab = [
                  'quando',
                  'ator',
                  'papel',
                  'acao',
                  'pedido',
                  'campo',
                  'antes',
                  'depois',
                  'motivo',
                  'resultado',
                ]
                const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
                const linhas = eventos.map((e) =>
                  [
                    e.created,
                    e.ator_nome,
                    e.ator_papel,
                    e.acao,
                    e.pedido_id_ref,
                    e.campo,
                    e.antes,
                    e.depois,
                    e.motivo,
                    e.resultado,
                  ]
                    .map(esc)
                    .join(','),
                )
                const csv = '\uFEFF' + cab.join(',') + '\n' + linhas.join('\n')
                const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                const url = URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = `auditoria-florus-${new Date().toISOString().slice(0, 10)}.csv`
                a.click()
                URL.revokeObjectURL(url)
              }}
            >
              Exportar CSV
            </Button>
          )}
          {erroAuditoria ? (
            <p className="text-sm text-destructive">
              Não foi possível carregar a auditoria (sem permissão ou indisponível). Confirme seu
              papel de gestor/admin e tente novamente — não use esta tela para decidir sem auditoria
              visível.
            </p>
          ) : eventos.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum evento registrado ainda.</p>
          ) : (
            <div className="border rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-muted/50">
                    <th className="text-left px-3 py-2 font-medium">Quando</th>
                    <th className="text-left px-3 py-2 font-medium">Ator</th>
                    <th className="text-left px-3 py-2 font-medium">Ação</th>
                    <th className="text-left px-3 py-2 font-medium">Pedido</th>
                    <th className="text-left px-3 py-2 font-medium">Campo</th>
                    <th className="text-left px-3 py-2 font-medium">Antes → Depois</th>
                    <th className="text-left px-3 py-2 font-medium">Resultado</th>
                  </tr>
                </thead>
                <tbody>
                  {eventos.map((ev) => (
                    <tr key={ev.id} className="border-t">
                      <td className="px-3 py-2 whitespace-nowrap">
                        {new Date(ev.created).toLocaleString('pt-BR', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="px-3 py-2">
                        {ev.ator_nome || '—'}
                        <span className="text-xs text-muted-foreground">
                          {' '}
                          ({ev.ator_papel || '—'})
                        </span>
                      </td>
                      <td className="px-3 py-2">{ev.acao}</td>
                      <td className="px-3 py-2 font-mono text-xs">{ev.pedido_id_ref || '—'}</td>
                      <td className="px-3 py-2 text-xs">{ev.campo || '—'}</td>
                      <td className="px-3 py-2 text-xs max-w-[280px] truncate">
                        {ev.campo ? `${ev.antes} → ${ev.depois}` : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant={ev.resultado === 'negado' ? 'destructive' : 'default'}>
                          {ev.resultado}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </CardContent>
    </Card>
  )
}
