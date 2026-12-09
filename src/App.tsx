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
import Conteudos from './components/Conteudos'
import FolderPainel from './components/FolderPainel'
import EnvioPainel from './components/EnvioPainel'
import FilaOportunidades from './components/FilaOportunidades'
import EncaminhamentosPainel from './components/EncaminhamentosPainel'
import TrilhaAuditoria from './components/TrilhaAuditoria'
import ProntidaoFechamento from './components/ProntidaoFechamento'
import IndicadoresTempo from './components/IndicadoresTempo'
import QualidadeConteudo from './components/QualidadeConteudo'
import pb from '@/lib/pocketbase/client'
import { podeGerenciarUsuarios, podeVerTudo } from '@/lib/papeis'

const App = () => {
  const [autenticado, setAutenticado] = useState(pb.authStore.isValid)
  const [verUsuarios, setVerUsuarios] = useState(false)
  const [verBaseline, setVerBaseline] = useState(false)
  const [verCatalogo, setVerCatalogo] = useState(false)
  const [verDominios, setVerDominios] = useState(false)
  const [verConteudos, setVerConteudos] = useState(false)
  const [verFolder, setVerFolder] = useState(false)
  const [verEnvios, setVerEnvios] = useState(false)
  const [verFila, setVerFila] = useState(false)
  const [verEncaminhamentos, setVerEncaminhamentos] = useState(false)
  const [verTrilha, setVerTrilha] = useState(false)
  const [verProntidao, setVerProntidao] = useState(false)
  const [verIndicadores, setVerIndicadores] = useState(false)
  const [verQualidade, setVerQualidade] = useState(false)

  function fecharTelas() {
    setVerUsuarios(false)
    setVerBaseline(false)
    setVerCatalogo(false)
    setVerDominios(false)
    setVerConteudos(false)
    setVerFolder(false)
    setVerEnvios(false)
    setVerFila(false)
    setVerEncaminhamentos(false)
    setVerTrilha(false)
    setVerProntidao(false)
    setVerIndicadores(false)
    setVerQualidade(false)
  }

  useEffect(() => {
    const unsubscribe = pb.authStore.onChange(() => {
      setAutenticado(pb.authStore.isValid)
      fecharTelas()
    })
    return () => unsubscribe()
  }, [])

  function handleLoginSuccess() {
    setAutenticado(true)
    fecharTelas()
  }

  function handleLogout() {
    pb.authStore.clear()
    setAutenticado(false)
    fecharTelas()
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
                    onAbrirUsuarios={() => {
                      fecharTelas()
                      setVerUsuarios(true)
                    }}
                    onAbrirBaseline={() => {
                      fecharTelas()
                      setVerBaseline(true)
                    }}
                    onAbrirCatalogo={() => {
                      fecharTelas()
                      setVerCatalogo(true)
                    }}
                    onAbrirConteudos={() => {
                      fecharTelas()
                      setVerConteudos(true)
                    }}
                    onAbrirFolder={() => {
                      fecharTelas()
                      setVerFolder(true)
                    }}
                    onAbrirEnvios={() => {
                      fecharTelas()
                      setVerEnvios(true)
                    }}
                    onAbrirFila={() => {
                      fecharTelas()
                      setVerFila(true)
                    }}
                    onAbrirEncaminhamentos={() => {
                      fecharTelas()
                      setVerEncaminhamentos(true)
                    }}
                    onAbrirTrilha={() => {
                      fecharTelas()
                      setVerTrilha(true)
                    }}
                    onAbrirProntidao={() => {
                      fecharTelas()
                      setVerProntidao(true)
                    }}
                    onAbrirIndicadores={() => {
                      fecharTelas()
                      setVerIndicadores(true)
                    }}
                    onAbrirQualidade={() => {
                      fecharTelas()
                      setVerQualidade(true)
                    }}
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
                    ) : verConteudos ? (
                      <Conteudos onVoltar={() => setVerConteudos(false)} />
                    ) : verFolder ? (
                      <FolderPainel onVoltar={() => setVerFolder(false)} />
                    ) : verEnvios ? (
                      <EnvioPainel onVoltar={() => setVerEnvios(false)} />
                    ) : verFila ? (
                      <FilaOportunidades onVoltar={() => setVerFila(false)} />
                    ) : verEncaminhamentos ? (
                      <EncaminhamentosPainel onVoltar={() => setVerEncaminhamentos(false)} />
                    ) : verProntidao ? (
                      <ProntidaoFechamento onVoltar={() => setVerProntidao(false)} />
                    ) : verIndicadores && podeVerTudo() ? (
                      <IndicadoresTempo onVoltar={() => setVerIndicadores(false)} />
                    ) : verQualidade ? (
                      <QualidadeConteudo onVoltar={() => setVerQualidade(false)} />
                    ) : verTrilha && podeVerTudo() ? (
                      <TrilhaAuditoria onVoltar={() => setVerTrilha(false)} />
                    ) : verCatalogo ? (
                      <CatalogoProdutos
                        onVoltar={() => setVerCatalogo(false)}
                        onAbrirDominios={() => {
                          setVerCatalogo(false)
                          setVerDominios(true)
                        }}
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
