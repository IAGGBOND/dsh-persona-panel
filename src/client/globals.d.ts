import type * as ReactNS from 'react'

declare global {
  const React: typeof ReactNS
  const h: typeof ReactNS.createElement

  namespace JSX {
    type Element = ReactNS.JSX.Element
    type ElementType = ReactNS.JSX.ElementType
    type ElementClass = ReactNS.JSX.ElementClass
    type ElementAttributesProperty = ReactNS.JSX.ElementAttributesProperty
    type ElementChildrenAttribute = ReactNS.JSX.ElementChildrenAttribute
    type IntrinsicAttributes = ReactNS.JSX.IntrinsicAttributes
    type IntrinsicClassAttributes<T> = ReactNS.JSX.IntrinsicClassAttributes<T>
    type IntrinsicElements = ReactNS.JSX.IntrinsicElements
  }

  interface Window {
    __ModuleLoader__?: {
      load(def: {
        id: string
        factory(require: (id: string) => unknown): unknown
      }): void
    }
  }
}

export type TranslateFn = (key: string) => string

export interface DshSlotEntry {
  options?: {
    key?: string
    [key: string]: unknown
  }
}

export interface DshPluginContext {
  effect(fn: () => void | (() => void), label?: string): void
  locale: {
    register(ns: string, dicts: Record<string, Record<string, string>>): () => void
    bind(ns: string): TranslateFn
  }
  layout: {
    selectPanel(panelId: string): void
  }
  slots: {
    inject(slotName: string, fn: () => void | (() => void)): void
    register(options: Record<string, unknown>, component: ReactNS.ComponentType<any>): () => void
    entries?(slotName: string): DshSlotEntry[]
  }
  inject(deps: string[], fn: (scoped: DshScopedContext) => void): void
}

export interface DshScopedContext {
  get(name: string): any
  effect(fn: () => void | (() => void), label?: string): void
}
