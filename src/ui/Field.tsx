import type { ComponentProps, ReactNode } from 'react'
import './ui.css'

/** A caption over a control. Use as="div" when the content holds more than one control. */
export function Field({ label, hideLabel, as: Tag = 'label', className, children, ...rest }: {
  label: ReactNode
  /** Keep the caption for screen readers only. */
  hideLabel?: boolean
  as?: 'label' | 'div'
  className?: string
  style?: ComponentProps<'div'>['style']
  children: ReactNode
}) {
  return (
    <Tag className={className ? `field ${className}` : 'field'} {...rest}>
      <span className={hideLabel ? 'sr-only' : undefined}>{label}</span>
      {children}
    </Tag>
  )
}

// The look of these sits on the elements themselves (theme.css), so every page matches.
// The dropdown is the native one, which works best on phones.
export const Input = (props: ComponentProps<'input'>) => <input {...props} />
export const Textarea = (props: ComponentProps<'textarea'>) => <textarea {...props} />
export const Select = (props: ComponentProps<'select'>) => <select {...props} />
