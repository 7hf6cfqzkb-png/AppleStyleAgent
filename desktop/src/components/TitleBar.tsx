export default function TitleBar() {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

  if (!isTauri) return null

  const appWindow = (window as any).__TAURI_INTERNALS__?.windows?.main

  return (
    <div
      data-tauri-drag-region
      className="fixed top-0 left-0 right-0 h-9 z-50 flex items-center justify-between px-3 select-none"
      style={{
        background: 'rgba(255,255,255,0.15)',
        backdropFilter: 'blur(30px) saturate(160%)',
        WebkitBackdropFilter: 'blur(30px) saturate(160%)',
      }}
    >
      <span className="text-ui-caption text-ios-text-secondary pl-2">Your Agent</span>
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => appWindow?.minimize()}
          className="w-3 h-3 rounded-full bg-yellow-400 hover:bg-yellow-300 transition-colors"
          aria-label="Minimize"
        />
        <button
          onClick={() => appWindow?.toggleMaximize()}
          className="w-3 h-3 rounded-full bg-green-400 hover:bg-green-300 transition-colors"
          aria-label="Maximize"
        />
        <button
          onClick={() => appWindow?.close()}
          className="w-3 h-3 rounded-full bg-red-400 hover:bg-red-300 transition-colors"
          aria-label="Close"
        />
      </div>
    </div>
  )
}
