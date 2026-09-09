/* Layout Component - Header with user info and logout */
import { Outlet } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { LogOut, User } from 'lucide-react'
import LogoFlorus from './LogoFlorus'
import pb from '@/lib/pocketbase/client'

interface LayoutProps {
  onLogout: () => void
}

export default function Layout({ onLogout }: LayoutProps) {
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
            <div className="flex items-center gap-2 text-xs text-white/90 bg-white/15 px-2.5 py-1.5 rounded-full font-medium">
              <User className="h-3.5 w-3.5" />
              <span>{usuario?.name || usuario?.email || 'Vendedor'}</span>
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
