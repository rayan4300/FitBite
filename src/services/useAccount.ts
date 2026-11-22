import { useEffect, useState } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { connectSupabase } from './supabase'

export function useAccount() {
  const [client, setClient] = useState<SupabaseClient | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    const controller = new AbortController()
    let unsubscribe: (() => void) | undefined

    void connectSupabase(controller.signal).then((connected) => {
      if (controller.signal.aborted) return
      setClient(connected)
      const { data } = connected.auth.onAuthStateChange((_event, current) => {
        setSession(current)
        setStatus('ready')
      })
      unsubscribe = () => data.subscription.unsubscribe()
    }).catch(() => {
      if (!controller.signal.aborted) setStatus('error')
    })

    return () => { controller.abort(); unsubscribe?.() }
  }, [])

  return { client, session, status }
}
