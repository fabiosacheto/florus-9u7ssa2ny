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
import pb from '@/lib/pocketbase/client'

const App = () => {
  const [autenticado, setAutenticado] = useState(pb.authStore.isValid)

  useEffect(() => {
    const unsubscribe = pb.authStore.onChange(() => {
      setAutenticado(pb.authStore.isValid)
    })
    return () => unsubscribe()
  }, [])

  function handleLoginSuccess() {
    setAutenticado(true)
  }

  function handleLogout() {
    pb.authStore.clear()
    setAutenticado(false)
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
              <Route element={<Layout onLogout={handleLogout} />}>
                <Route path="/" element={<Index />} />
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
