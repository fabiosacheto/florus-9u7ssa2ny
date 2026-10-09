/* Main App Component - Handles routing, auth state and providers */
import { useState, useEffect } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { Toaster } from '@/components/ui/toaster'
import { Toaster as Sonner } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import LoginPage from './pages/Login'
import Index from './pages/Index'
import NotFound from './pages/NotFound'
import Layout from './components/Layout'
import UsuariosAcessos from './components/UsuariosAcessos'
import RelatorioBaseline from './components/RelatorioBaseline'
import CatalogoProdutos from './components/CatalogoProdutos'
import ListaDominios from './components/ListaDominios'
import pb from '@/lib/pocketbase/client'
import { podeGerenciarUsuarios, podeVerTudo } from '@/lib/papeis'

const App = () => {
  const [autenticado, setAutenticado] = useState(pb.authStore.isValid)
  const [verUsuarios, setVerUsuarios] = useState(false)
  const [verBaseline, setVerBaseline] = useState(false)
  const [verCatalogo, setVerCatalogo] = useState(false)
  const [verDominios, setVerDominios] = useState(false)

  useEffect(() => {
    const unsubscribe = pb.authStore.onChange(() => {
      setAutenticado(pb.authStore.isValid)
      setVerUsuarios(false)
      setVerBaseline(false)
      setVerCatalogo(false)
      setVerDominios(false)
    })
    return () => unsubscribe()
  }, [])

  function handleLoginSuccess() {
    setAutenticado(true)
    setVerUsuarios(false)
    setVerBaseline(false)
    setVerCatalogo(false)
  }

  function handleLogout() {
    pb.authStore.clear()
    setAutenticado(false)
    setVerUsuarios(false)
    setVerBaseline(false)
    setVerCatalogo(false)
  }

  return (
    <BrowserRouter>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <Routes>
          {!autenticado ? (
            <Route path="*" element={<LoginPage onLoginSuccess={handleLoginSuccess} />} />
          ) : (
            <>
              <Route
                element={
                  <Layout
                    onLogout={handleLogout}
                    onAbrirUsuarios={() => setVerUsuarios(true)}
                    onAbrirBaseline={() => setVerBaseline(true)}
                    onAbrirCatalogo={() => setVerCatalogo(true)}
                  />
                }
              >
                <Route
                  path="/"
                  element={
                    verBaseline && podeVerTudo() ? (
                      <RelatorioBaseline onVoltar={() => setVerBaseline(false)} />
                    ) : verDominios && podeVerTudo() ? (
                      <ListaDominios onVoltar={() => setVerDominios(false)} />
                    ) : verCatalogo ? (
                      <CatalogoProdutos
                        onVoltar={() => setVerCatalogo(false)}
                        onAbrirDominios={() => setVerDominios(true)}
                      />
                    ) : verUsuarios && podeGerenciarUsuarios() ? (
                      <UsuariosAcessos onVoltar={() => setVerUsuarios(false)} />
                    ) : (
                      <Index />
                    )
                  }
                />
              </Route>
              <Route path="*" element={<NotFound />} />
            </>
          )}
        </Routes>
      </TooltipProvider>
    </BrowserRouter>
  )
}

export default App
