'use client'

import { useEffect, useState } from 'react'

/** Телефон и планшет: нет мыши, HTML5 drag не работает и блокирует прокрутку в Safari. */
export function useCoarsePointer() {
  const [coarse, setCoarse] = useState(false)

  useEffect(() => {
    const media = window.matchMedia('(hover: none), (pointer: coarse)')
    const update = () => setCoarse(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  return coarse
}
