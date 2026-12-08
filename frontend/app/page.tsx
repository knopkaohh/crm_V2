'use client'

import { useEffect } from 'react'

export default function Home() {
  useEffect(() => {
    const token = localStorage.getItem('token')
    window.location.replace(token ? '/dashboard' : '/login')
  }, [])

  return (
    <div className="flex min-h-screen min-h-[100svh] items-center justify-center">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600"></div>
    </div>
  )
}
