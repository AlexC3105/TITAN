/** Shown while the interactive map chunk loads, or when WebGL is unavailable. */
export function GlobePlaceholder({ className = '', failed = false }: { className?: string; failed?: boolean }) {
  return (
    <div className={`relative flex items-center justify-center overflow-hidden rounded-xl border border-base-700/60 bg-base-950 ${className}`}>
      <p role="status" className="max-w-xs px-4 text-center text-sm text-slate-300">
        {failed
          ? 'The interactive map needs WebGL, which is not available here. Switch to the compatibility map in Settings or with the button below.'
          : 'Loading map…'}
      </p>
    </div>
  )
}
