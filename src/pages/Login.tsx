/* Página de Login — Vendedor
   - Autenticação via PocketBase (email + senha)
   - Logo Florus original no topo
   - Redireciona para a lista de pedidos após login */

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardDescription } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import LogoFlorus from '@/components/LogoFlorus'
import pb from '@/lib/pocketbase/client'

interface LoginPageProps {
  onLoginSuccess: () => void
}

export default function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState('')

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setErro('')
    setCarregando(true)

    try {
      await pb.collection('users').authWithPassword(email.trim(), senha)
      toast({ title: 'Login realizado', description: 'Bem-vindo!' })
      onLoginSuccess()
      // Garante que o App seja montado com o authStore persistido mesmo quando
      // a atualização do estado global não ocorrer no mesmo ciclo do PocketBase.
      window.location.assign('/')
    } catch (error: any) {
      const mensagem = error?.message || 'Falha ao autenticar'
      setErro(mensagem)
      toast({ title: 'Erro no login', description: mensagem, variant: 'destructive' })
    } finally {
      setCarregando(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mb-2 flex justify-center">
            <LogoFlorus className="h-14 w-auto" />
          </div>
          <CardDescription>Acesse o sistema de pedidos</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">E-mail</Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="seu@email.com"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="senha">Senha</Label>
              <Input
                id="senha"
                type="password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                placeholder="••••••••"
                required
              />
            </div>
            {erro && <p className="text-center text-sm text-red-500">{erro}</p>}
            <Button type="submit" className="w-full" disabled={carregando}>
              {carregando ? 'Entrando...' : 'Entrar'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
