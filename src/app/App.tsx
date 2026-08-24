import { useEffect } from 'react'
import { GamePage } from '../components/game/GamePage'
import { IdentityPage } from '../components/lobby/IdentityPage'
import { WaitingRoomPage } from '../components/lobby/WaitingRoomPage'
import { Toast } from '../components/common/Toast'
import { useGameStore } from '../stores/gameStore'

export function App() {
  const page = useGameStore((store) => store.page)
  const toast = useGameStore((store) => store.toast)
  const clearToast = useGameStore((store) => store.clearToast)
  const initialize = useGameStore((store) => store.initialize)

  useEffect(() => {
    initialize()
  }, [initialize])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(clearToast, 2600)
    return () => window.clearTimeout(timer)
  }, [toast, clearToast])

  return (
    <>
      {page === 'identity' && <IdentityPage />}
      {page === 'room' && <WaitingRoomPage />}
      {page === 'game' && <GamePage />}
      <Toast message={toast} />
    </>
  )
}
