/* Layout Component - Header with user info, role badge, admin access and logout */
import { useEffect, useState } from 'react'
import { Outlet } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  BarChart3,
  Building2,
  ClipboardCheck,
  Timer,
  ShieldAlert,
  FileSearch,
  FileText,
  ListChecks,
  LogOut,
  Package,
  Send,
  ShieldCheck,
  User,
} from 'lucide-react'
import LogoFlorus from './LogoFlorus'
import pb from '@/lib/pocketbase/client'
import { papelAtual, podeVerTudo, podeGerenciarUsuarios, ROTULO_PAPEL } from '@/lib/papeis'

interface LayoutProps {
  onLogout: () => void
  onAbrirUsuarios?: () => void
  onAbrirBaseline?: () => void
  onAbrirCatalogo?: () => void
  onAbrirConteudos?: () => void
  onAbrirFolder?: () => void
  onAbrirEnvios?: () => void
  onAbrirFila?: () => void
  onAbrirEncaminhamentos?: () => void
  onAbrirTrilha?: () => void
  onAbrirProntidao?: () => void
  onAbrirIndicadores?: () => void
  onAbrirQualidade?: () => void
}

export default function Layout({
  onLogout,
  onAbrirUsuarios,
  onAbrirBaseline,
  onAbrirCatalogo,
  onAbrirConteudos,
  onAbrirFolder,
  onAbrirEnvios,
  onAbrirFila,
  onAbrirEncaminhamentos,
  onAbrirTrilha,
  onAbrirProntidao,
  onAbrirIndicadores,
  onAbrirQualidade,
}: LayoutProps) {
  const usuario = pb.authStore.model

  // LEMBRETE SÓ NA TELA (T-F4-002, decisão do champion): o menu mostra quantas
  // oportunidades estão vencidas para quem entrou. Nenhuma mensagem sai do sistema —
  // o aviso é o contador aqui e o destaque na Fila.
  const [vencidas, setVencidas] = useState(0)

  // T-F4-006: o mesmo vale para o encaminhamento parado — o menu conta o que passou do
  // prazo e está para escalar. Nenhum e-mail, nenhum WhatsApp.
  const [encaminhamentosPendentes, setEncaminhamentosPendentes] = useState(0)

  useEffect(() => {
    let ativo = true
    async function buscar() {
      try {
        const r = await pb.send<{ vencidas?: number }>('/fila-oportunidades?resumo=1', {
          method: 'GET',
        })
        if (ativo) setVencidas(Number(r?.vencidas || 0))
      } catch {
        if (ativo) setVencidas(0)
      }
    }
    buscar()
    const t = window.setInterval(buscar, 120000)
    return () => {
      ativo = false
      window.clearInterval(t)
    }
  }, [])

  useEffect(() => {
    let ativo = true
    async function buscar() {
      try {
        const r = await pb.send<{ para_atencao?: number }>('/handoff-atrasos?resumo=1', {
          method: 'GET',
        })
        // T-F5-08 (09/12/2026) — o menu mostra a UNIÃO (para_atencao), não a soma de
        // `escalar` + `atrasados`: todo encaminhamento devido para escalar TAMBÉM está
        // atrasado, e a soma contava o mesmo caso duas vezes (menu "2", tela "1").
        if (ativo) setEncaminhamentosPendentes(Number(r?.para_atencao || 0))
      } catch {
        if (ativo) setEncaminhamentosPendentes(0)
      }
    }
    buscar()
    const t = window.setInterval(buscar, 120000)
    return () => {
      ativo = false
      window.clearInterval(t)
    }
  }, [])

  return (
    <div className="flex flex-col min-h-screen">
      {/* Header Trello / Florus */}
      <header className="border-b bg-[#005a8f] dark:bg-neutral-900 text-white select-none">
        {/* T-F5-01: o menu ganhou um item e passou a não caber numa linha em 1280px — os
            últimos botões (Relatório de Baseline, Sair) ficavam fora da tela. O cabeçalho
            agora quebra em duas linhas em vez de esconder item: marca em cima, botões embaixo. */}
        <div className="px-4 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <div className="flex items-center gap-3">
            <div className="bg-white/95 px-2 py-1 rounded-md shadow-sm">
              <LogoFlorus className="h-7 w-auto" />
            </div>
            <span className="text-xs font-semibold uppercase tracking-wider text-white/80 bg-white/10 px-2 py-0.5 rounded">
              Pipeline & Pedidos
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 justify-end">
            {onAbrirCatalogo && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirCatalogo}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <Package className="h-3.5 w-3.5 mr-1" />
                Catálogo
              </Button>
            )}
            {onAbrirConteudos && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirConteudos}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <FileText className="h-3.5 w-3.5 mr-1" />
                Conteúdos
              </Button>
            )}
            {onAbrirFolder && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirFolder}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <FileText className="h-3.5 w-3.5 mr-1" />
                Folder
              </Button>
            )}
            {onAbrirEnvios && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirEnvios}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <Send className="h-3.5 w-3.5 mr-1" />
                Envios
              </Button>
            )}
            {onAbrirFila && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirFila}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <ListChecks className="h-3.5 w-3.5 mr-1" />
                Fila
                {vencidas > 0 && (
                  <span
                    className="ml-1 rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-amber-950"
                    title={
                      vencidas === 1
                        ? '1 oportunidade passou do prazo combinado'
                        : `${vencidas} oportunidades passaram do prazo combinado`
                    }
                  >
                    {vencidas}
                  </span>
                )}
              </Button>
            )}
            {onAbrirEncaminhamentos && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirEncaminhamentos}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <Building2 className="h-3.5 w-3.5 mr-1" />
                Encaminhamentos
                {encaminhamentosPendentes > 0 && (
                  <span
                    className="ml-1 rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-amber-950"
                    title={
                      encaminhamentosPendentes === 1
                        ? '1 encaminhamento passou do prazo ou está para escalar'
                        : `${encaminhamentosPendentes} encaminhamentos passaram do prazo ou estão para escalar`
                    }
                  >
                    {encaminhamentosPendentes}
                  </span>
                )}
              </Button>
            )}
            {onAbrirProntidao && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirProntidao}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <ClipboardCheck className="h-3.5 w-3.5 mr-1" />
                Prontidão para fechar
              </Button>
            )}

            {podeVerTudo() && onAbrirIndicadores && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirIndicadores}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <Timer className="h-3.5 w-3.5 mr-1" />
                Indicadores
              </Button>
            )}

            {/* T-F5-06: a lista é do gestor, do admin e do Regulatório — decisão do champion (09/12).
                O Regulatório não tem papel próprio (não existe papel de área), então o item aparece
                para todos e o SERVIDOR decide quem abre: quem não é gestor/admin/Regulatório recebe
                403 com o motivo. Esconder o botão não seria trava. */}
            {onAbrirQualidade && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirQualidade}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <ShieldAlert className="h-3.5 w-3.5 mr-1" />
                Qualidade
              </Button>
            )}
            {podeVerTudo() && onAbrirTrilha && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirTrilha}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <FileSearch className="h-3.5 w-3.5 mr-1" />
                Trilha
              </Button>
            )}
            {podeVerTudo() && onAbrirBaseline && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirBaseline}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <BarChart3 className="h-3.5 w-3.5 mr-1" />
                Relatório de Baseline
              </Button>
            )}
            {podeGerenciarUsuarios() && onAbrirUsuarios && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onAbrirUsuarios}
                className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
              >
                <ShieldCheck className="h-3.5 w-3.5 mr-1" />
                Usuários e Acessos
              </Button>
            )}
            <div className="flex items-center gap-2 text-xs text-white/90 bg-white/15 px-2.5 py-1.5 rounded-full font-medium">
              <User className="h-3.5 w-3.5" />
              <span>{usuario?.name || usuario?.email || 'Usuário'}</span>
              <span className="text-white/70">· {ROTULO_PAPEL[papelAtual()] || 'Sem papel'}</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={onLogout}
              className="text-xs h-8 text-white/90 hover:text-white hover:bg-white/20"
            >
              <LogOut className="h-3.5 w-3.5 mr-1" />
              Sair
            </Button>
          </div>
        </div>
      </header>

      {/* Conteúdo principal sem scroll global interferindo */}
      <main className="flex-1 overflow-hidden flex flex-col">
        <Outlet />
      </main>
    </div>
  )
}
