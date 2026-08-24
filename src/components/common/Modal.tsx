import type { ReactNode } from 'react'

export function Modal({
  title,
  children,
  footer,
  onClose,
  closeLabel = '关闭弹窗',
}: {
  title: string
  children: ReactNode
  footer?: ReactNode
  onClose?: () => void
  closeLabel?: string
}) {
  return (
    <div className="modal-layer" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose?.()
    }}>
      <section className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal__head">
          <h2>{title}</h2>
          {onClose && <button className="icon-button" onClick={onClose} aria-label={closeLabel}>×</button>}
        </header>
        <div className="modal__body">{children}</div>
        {footer && <footer className="modal__footer">{footer}</footer>}
      </section>
    </div>
  )
}
