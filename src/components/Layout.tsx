/* Layout Component - Header with user info, role badge, admin access and logout */
import { Outlet } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  BarChart3,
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
  onAbrirTrilha?: () => void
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
  onAbrirTrilha,
}: LayoutProps) {
  const usuario = pb.authStore.model

  return (
    <div className="flex flex-col min-h-screen">
      {/* Header Trello / Florus */}
      <header className="border-b bg-[#005a8f] dark:bg-neutral-900 text-white select-none">
        <div className="px-4 py-2 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="bg-white/95 px-2 py-1 rounded-md shadow-sm">
              <LogoFlorus className="h-7 w-auto" />
            </div>
            <span className="text-xs font-semibold uppercase tracking-wider text-white/80 bg-white/10 px-2 py-0.5 rounded">
              Pipeline & Pedidos
            </span>
          </div>

          <div className="flex items-center gap-3">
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
