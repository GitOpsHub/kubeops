/**
 * The one dialog primitive.
 *
 * Every modal in this app used to hand-roll its own backdrop, its own Escape
 * listener on `window`, and its own initial focus, which meant each one drifted:
 * three of six never handled Escape, three never dismissed on a backdrop click,
 * none trapped focus, none returned focus to whatever opened them, and none
 * stopped the page behind from scrolling. Nested dialogs were worse — Escape
 * inside the cluster drawer's confirmation closed the whole drawer, because both
 * listeners fired on the same event.
 *
 * Radix supplies exactly that behaviour and nothing visual; Dialog.css carries
 * the look. Parts are exposed rather than wrapped in props: the dialogs here
 * have real markup in their headers, and `asChild` lets that markup stay as it
 * is while Radix owns the semantics.
 */

import * as RadixDialog from '@radix-ui/react-dialog'
import { useEffect, useRef, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import './Dialog.css'

type DialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Extra panel class for dialog-specific layout. */
  className?: string
  /**
   * Panel width: sm for confirmations, xl for code and diff viewers. `full`
   * only applies to sheets.
   */
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full'
  /** `sheet` slides in from the right edge, `drawer` from the left. */
  variant?: 'center' | 'sheet' | 'drawer'
  /** Destructive confirmations announce as alertdialog. */
  alert?: boolean
  /**
   * Escape and outside-click dismissal. Turn this off while a request is in
   * flight, so the dialog cannot be dismissed out from under its own progress.
   */
  dismissible?: boolean
  /**
   * Points `aria-describedby` somewhere other than the `DialogDescription`,
   * or `false` when the dialog has no description (which also silences
   * Radix's warning). Omit it to use the `DialogDescription`.
   */
  describedBy?: string | false
  children: ReactNode
}

/**
 * What to focus once a dialog opened from `active` closes. A menu item is gone
 * by then, so the button that opened its menu stands in for it; Radix labels a
 * menu by its trigger, which is how the two are matched.
 */
function returnTarget(active: HTMLElement): HTMLElement {
  const menu = active.closest('[role="menu"]')
  const trigger = document.getElementById(menu?.getAttribute('aria-labelledby') ?? '')
  return trigger ?? active
}

export function Dialog({
  open,
  onOpenChange,
  className = '',
  size = 'md',
  variant = 'center',
  alert = false,
  dismissible = true,
  describedBy,
  children,
}: DialogProps) {
  // Radix fires these for Escape and for pointer-down outside the panel. Both
  // are cancellable, which is how a dialog stays put mid-request.
  const block = dismissible ? undefined : (event: Event) => event.preventDefault()
  // Toasts float above every dialog. Dismissing one is not a click "outside"
  // that should also close the dialog underneath it.
  const guardOutside = (event: Event) => {
    if ((event.target as Element | null)?.closest?.('.toast-region')) event.preventDefault()
    else block?.(event)
  }

  /*
   * Radix restores focus to `Dialog.Trigger`, but every dialog here is opened
   * from a button that lives somewhere else entirely — a table row, a toolbar,
   * a row action — so there is no Trigger and `triggerRef` is null, which drops
   * focus onto <body> when the dialog closes. Remembering the element that was
   * focused at open time and restoring it ourselves is what makes closing a
   * dialog return you to where you were.
   */
  const restoreTo = useRef<HTMLElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const active = document.activeElement as HTMLElement | null
    if (active && !contentRef.current?.contains(active)) {
      restoreTo.current = returnTarget(active)
    }
  }, [open])

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        {/* Content is nested inside Overlay rather than beside it, so the
            backdrop can lay the panel out (centred, or pinned right as a
            sheet) with plain CSS. Outside-click still works: Radix tests
            containment against the Content node, so a click on the Overlay is
            still outside. */}
        <RadixDialog.Overlay className={`dialog-backdrop dialog-backdrop--${variant}`}>
          <RadixDialog.Content
            ref={contentRef}
            className={`dialog dialog--${size} dialog--${variant} ${className}`.trim()}
            // Spread, never `role={alert ? 'alertdialog' : undefined}`: Radix sets
            // role="dialog" and then spreads our props over it, so passing an
            // explicit undefined deletes the role instead of leaving the default.
            {...(alert ? { role: 'alertdialog' as const } : {})}
            // Only overridden when asked: passing `undefined` through would
            // erase the id Radix wires to `DialogDescription`.
            {...(describedBy === undefined
              ? {}
              : { 'aria-describedby': describedBy === false ? undefined : describedBy })}
            onEscapeKeyDown={block}
            onPointerDownOutside={guardOutside}
            onInteractOutside={guardOutside}
            onCloseAutoFocus={(event) => {
              const target = restoreTo.current
              if (!target?.isConnected) return
              event.preventDefault()
              target.focus()
            }}
          >
            {children}
          </RadixDialog.Content>
        </RadixDialog.Overlay>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}

/**
 * Required by Radix on every dialog. Wrap the heading the design already has
 * with `asChild`; where a dialog has no visible heading, render one with the
 * existing `.sr-only` helper rather than inventing a hidden-text mechanism.
 */
export function DialogTitle(props: ComponentPropsWithoutRef<typeof RadixDialog.Title>) {
  return <RadixDialog.Title {...props} />
}

export function DialogDescription(props: ComponentPropsWithoutRef<typeof RadixDialog.Description>) {
  return <RadixDialog.Description {...props} />
}

/** Closes without threading an onClose callback down through the panel. */
export function DialogClose(props: ComponentPropsWithoutRef<typeof RadixDialog.Close>) {
  return <RadixDialog.Close {...props} />
}
