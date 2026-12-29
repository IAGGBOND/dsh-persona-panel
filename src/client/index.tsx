import type { DshPluginContext } from './globals'
import { HOME_FALLBACK_PANEL_ID, HOME_PANEL_ID, NS, PANEL_ID } from './constants'
import { dictionaries } from './i18n'
import { ensureStyles } from './styles'
import { installBrandHomeEntry, isAutoLandingEnabled } from './utils'
import { HomePanelIcon, PersonaPanelIcon } from './markdown'
import { createClientRuntime } from './runtime'
import { PersonaPage } from './components/PersonaPage'
import { UnifiedWorkspaces } from './components/UnifiedWorkspaces'
import { HomeCommandCenter } from './components/HomeCommandCenter'

// === 6. Plugin Registration & Components ===
const plugin = {
  name: 'dsh-persona-panel',
  inject: ['slots', 'locale', 'layout'],
  apply(ctx: DshPluginContext) {
    ctx.effect(() => ensureStyles(), 'dsh-persona-panel: styles')
    ctx.effect(() => ctx.locale.register(NS, dictionaries), 'dsh-persona-panel: locale')

    const runtime = createClientRuntime(ctx)
    ctx.effect(() => () => runtime.dispose(), 'dsh-persona-panel: client runtime')

    function BoundPersonaPage(props?: any) {
      return <PersonaPage runtime={runtime} {...props} />
    }

    function BoundUnifiedWorkspaces() {
      return <UnifiedWorkspaces runtime={runtime} />
    }

    function NativeHomePage() {
      const t = ctx.locale.bind(NS)
      return <HomeCommandCenter runtime={runtime} t={t} standalone={true} />
    }

    function HomeTelemetryWidget(props?: { preview?: any }) {
      const t = ctx.locale.bind(NS)
      return <HomeCommandCenter runtime={runtime} t={t} preview={props?.preview || null} standalone={false} />
    }

    // Resolve native home panel id with backward compatibility when @vlln/dsh-home is also enabled
    let resolvedHomePanelId = HOME_PANEL_ID
    const hasExternalHomePanel = () => {
      try {
        if (typeof ctx.slots.entries === 'function') {
          return ctx.slots.entries('main').some((entry) => entry?.options?.key === HOME_PANEL_ID)
        }
      } catch {}
      return false
    }

    ctx.slots.inject('main', () => {
      const disposers: Array<() => void> = []
      disposers.push(
        ctx.slots.register(
          {
            name: 'main',
            key: PANEL_ID,
            locale: NS,
          },
          BoundPersonaPage,
        ),
      )
      const preferredKey = hasExternalHomePanel() ? HOME_FALLBACK_PANEL_ID : HOME_PANEL_ID
      try {
        resolvedHomePanelId = preferredKey
        disposers.push(
          ctx.slots.register(
            {
              name: 'main',
              key: preferredKey,
              locale: NS,
            },
            NativeHomePage,
          ),
        )
      } catch {
        try {
          resolvedHomePanelId = HOME_FALLBACK_PANEL_ID
          disposers.push(
            ctx.slots.register(
              {
                name: 'main',
                key: HOME_FALLBACK_PANEL_ID,
                locale: NS,
              },
              NativeHomePage,
            ),
          )
        } catch {}
      }
      return () => {
        for (const off of disposers) {
          try {
            if (typeof off === 'function') off()
          } catch {}
        }
      }
    })

    // Keep @vlln/dsh-home widget compatibility when user re-enables dsh-home in the future
    ctx.inject(['homeWidgets'], (scoped) => {
      const registry = scoped.get('homeWidgets')
      if (!registry || typeof registry.register !== 'function') return
      try {
        scoped.effect(
          () =>
            registry.register({
              typeId: 'dsh-persona-panel:telemetry',
              apiVersion: 1,
              title: () => ctx.locale.bind(NS)('home.widgetCommandTitle'),
              description: () => ctx.locale.bind(NS)('home.widgetCommandDesc'),
              source: 'dsh-persona-panel',
              configVersion: 1,
              defaultConfig: () => ({}),
              validateConfig: () => true,
              defaults: {
                size: 'l',
                height: 10,
                minWidth: 6,
                maxWidth: 12,
                minHeight: 6,
                maxHeight: 20,
              },
              Content: HomeTelemetryWidget,
            }),
          'dsh-persona-panel: home widget',
        )
        scoped.effect(
          () =>
            registry.register({
              typeId: 'dsh-persona-panel:command-center',
              apiVersion: 1,
              title: () => ctx.locale.bind(NS)('home.widgetCommandTitle'),
              description: () => ctx.locale.bind(NS)('home.widgetCommandDesc'),
              icon: PersonaPanelIcon,
              source: 'dsh-persona-panel',
              configVersion: 1,
              defaultConfig: () => ({}),
              validateConfig: () => true,
              sizing: {
                default: { w: 12, h: 10 },
                supported: [
                  { w: 12, h: 10 },
                  { w: 12, h: 14 },
                  { w: 8, h: 10 },
                  { w: 8, h: 8 },
                ],
              },
              Content: HomeTelemetryWidget,
            }),
          'dsh-persona-panel: command center widget',
        )
      } catch {}
    })

    ctx.slots.inject('sidebar.panellist', () => {
      const disposers: Array<() => void> = []
      try {
        disposers.push(
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: resolvedHomePanelId,
              order: -10,
              label: () => ctx.locale.bind(NS)('home.panelTitle'),
              locale: NS,
            },
            HomePanelIcon,
          ),
        )
      } catch {}
      disposers.push(
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: -5,
            label: () => ctx.locale.bind(NS)('panel.title'),
            locale: NS,
          },
          PersonaPanelIcon,
        ),
      )
      return () => {
        for (const off of disposers) {
          try {
            if (typeof off === 'function') off()
          } catch {}
        }
      }
    })

    ctx.effect(
      () => installBrandHomeEntry(ctx, () => resolvedHomePanelId),
      'dsh-persona-panel: brand home entry',
    )

    ctx.slots.inject('sidebar.workspaces', () =>
      ctx.slots.register(
        {
          name: 'sidebar.workspaces',
          priority: -10,
          locale: NS,
        },
        BoundUnifiedWorkspaces,
      ),
    )

    // Default landing on startup: open Native Command Home when enabled and user has not navigated
    ctx.effect(() => {
      if (!isAutoLandingEnabled() || runtime.hasUserNavigated()) return () => {}
      let cancelled = false
      const timer = window.setTimeout(() => {
        if (cancelled || runtime.hasUserNavigated() || !isAutoLandingEnabled()) return
        try {
          ctx.layout.selectPanel(resolvedHomePanelId)
        } catch {}
      }, 0)
      return () => {
        cancelled = true
        window.clearTimeout(timer)
      }
    }, 'dsh-persona-panel: default landing')
  },
}

export default plugin
