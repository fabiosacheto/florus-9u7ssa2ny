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
      {/* Header */}
      <header className="border-b bg-white">
        <div className="container mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <LogoFlorus className="h-10 w-auto" />
            <span className="text-sm text-muted-foreground">Pedidos</span>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 text-sm">
              <User className="h-4 w-4" />
              <span>{usuario?.name || usuario?.email || 'Vendedor'}</span>
            </div>
            <Button variant="outline" size="sm" onClick={onLogout}>
              <LogOut className="h-4 w-4 mr-1" />
              Sair
            </Button>
          </div>
        </div>
      </header>

      {/* Conteúdo principal */}
      <main className="flex-1">
        <Outlet />
      </main>
    </div>
  )
}
