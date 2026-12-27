import type { ComponentProps } from 'react'
import './ui.css'

type Look = {
  variant?: 'normal' | 'primary' | 'danger' | 'quiet'
  size?: 'normal' | 'small' | 'icon'
  className?: string
}

const VARIANT = { normal: '', primary: 'primary', danger: 'danger-ghost', quiet: 'btn-quiet' }
const SIZE = { normal: '', small: 'btn-small', icon: 'btn-icon' }

/** For links that look like buttons; <Button> uses it too. */
export function buttonClass({ variant = 'normal', size = 'normal', className }: Look = {}) {
  return ['btn', VARIANT[variant], SIZE[size], className].filter(Boolean).join(' ')
}

export default function Button({ variant, size, className, type = 'button', ...rest }: ComponentProps<'button'> & Look) {
  return <button type={type} className={buttonClass({ variant, size, className })} {...rest} />
}
