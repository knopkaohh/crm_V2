'use client'

import { useEffect } from 'react'

/** Убирает заставку, которую сервер отдал в HTML до запуска React. */
export function BootSplashDismiss() {
  useEffect(() => {
    document.getElementById('crm-boot')?.remove()
  }, [])
  return null
}
