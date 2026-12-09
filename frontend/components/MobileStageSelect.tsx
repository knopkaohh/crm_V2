'use client'

interface MobileStageSelectProps {
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (value: string) => void
}

export default function MobileStageSelect({ value, options, onChange }: MobileStageSelectProps) {
  return (
    <label
      className="mt-3 block"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <span className="mb-1 block text-[11px] font-medium text-gray-500">Этап</span>
      <select
        value={value}
        onChange={(event) => {
          event.stopPropagation()
          onChange(event.target.value)
        }}
        className="w-full rounded-lg border border-gray-200 bg-white px-2 py-2 text-base text-gray-900 dark:border-[#333333] dark:bg-[#292929] dark:text-[#f3f4f6]"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}
