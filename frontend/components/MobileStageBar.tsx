'use client'

interface MobileStageBarProps {
  stages: Array<{ id: string; label: string; count?: number }>
  value: string
  onChange: (id: string) => void
}

export default function MobileStageBar({ stages, value, onChange }: MobileStageBarProps) {
  return (
    <div className="-mx-1 flex gap-2 overflow-x-auto pb-1 md:hidden">
      {stages.map((stage) => {
        const active = stage.id === value
        return (
          <button
            key={stage.id}
            type="button"
            onClick={() => onChange(stage.id)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium ${
              active
                ? 'border-primary-600 bg-primary-600 text-white dark:!border-[#EDC147] dark:!bg-[#EDC147] dark:!text-[#171717]'
                : 'border-gray-200 bg-white text-gray-700 dark:!border-[#333333] dark:!bg-[#202124] dark:!text-[#d4d4d4]'
            }`}
          >
            <span>{stage.label}</span>
            {typeof stage.count === 'number' ? (
              <span className={active ? 'opacity-80' : 'text-gray-400 dark:!text-[#a3a3a3]'}>{stage.count}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
