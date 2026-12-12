import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const key = 'floecut.starPrompt.done'
let root: Root | undefined

// Vitest runs in Node. Give React DOM just the tree and delegated events this card uses.
class ElementStub extends EventTarget {
  nodeType = 1
  ownerDocument = document
  children: ElementStub[] = []
  attributes = new Map<string, string>()
  textContent = ''
  constructor(readonly tagName: string) {
    super()
  }
  get nodeName() {
    return this.tagName
  }
  set nodeValue(value: string) {
    // React updates text next to an icon through the individual text node.
    this.textContent = value
  }
  appendChild(child: ElementStub) {
    this.children.push(child)
  }
  removeChild(child: ElementStub) {
    this.children.splice(this.children.indexOf(child), 1)
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  tree(): ElementStub[] {
    return [this, ...this.children.flatMap((child) => child.tree())]
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('VITE_REPO_URL', '')
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

async function setup(locale: 'zh' | 'en' = 'en', storage = new Map<string, string>()) {
  const values = {
    getItem: (k: string) => storage.get(k),
    setItem: (k: string, v: string) => storage.set(k, v),
  }
  const page = Object.assign(new EventTarget(), {
    documentElement: { lang: '' },
    hidden: false,
    fullscreenElement: null as object | null,
    querySelector: vi.fn<() => object | null>(() => null),
    createElement: (tag: string) => new ElementStub(tag),
    createElementNS: (_ns: string, tag: string) => new ElementStub(tag),
    createTextNode: (textContent: string) =>
      Object.assign(new ElementStub('#text'), { nodeType: 3, textContent }),
  })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('localStorage', values)
  vi.stubGlobal('document', page)
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), {
      document: page,
      setTimeout,
      clearTimeout,
      HTMLIFrameElement: class {},
    }),
  )
  const { setLanguage } = await import('../src/i18n')
  setLanguage(locale)
  const prompt = await import('../src/StarPrompt')
  let container: ElementStub
  function mount() {
    act(() => root?.unmount())
    container = new ElementStub('div')
    root = createRoot(container as unknown as HTMLElement)
    act(() => root!.render(createElement(prompt.StarPrompt)))
  }
  function click(label: string) {
    const target = container
      .tree()
      .find(
        (el) =>
          ['a', 'button'].includes(el.tagName) &&
          (el.attributes.get('aria-label') === label ||
            el.tree().some((child) => child.textContent === label)),
      )
    expect(target).toBeDefined()
    const event = new Event('click', { bubbles: true })
    Object.defineProperty(event, 'target', { value: target })
    act(() => {
      container.dispatchEvent(event)
    })
  }
  return {
    ...prompt,
    page,
    storage,
    mount,
    click,
    text: () =>
      container
        .tree()
        .map((el) => el.textContent)
        .join(''),
    region: () => container.tree().find((el) => el.attributes.get('role') === 'region'),
    link: () => container.tree().find((el) => el.tagName === 'a')?.attributes,
  }
}

function advance(ms = 800) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

it('renders nothing on the server and can announce safely without a window', async () => {
  const { StarPrompt, announceValueMoment } = await import('../src/StarPrompt')
  expect(renderToStaticMarkup(createElement(StarPrompt))).toBe('')
  expect(announceValueMoment).not.toThrow()
})

it('waits for a value moment, coalesces events and counts an ignored card as shown', async () => {
  const ui = await setup()
  ui.mount()
  advance(60000)
  expect(ui.region()).toBeUndefined()
  expect(ui.storage.has(key)).toBe(false)
  expect(ui.STAR_PROMPT_EVENT).toBe('floecut:value-moment')
  ui.announceValueMoment()
  advance(799)
  ui.notifyValueMoment()
  expect(ui.region()).toBeUndefined()
  advance(1)
  expect(ui.region()).toBeDefined()
  expect(ui.storage.get(key)).toBe('1')
  ui.mount()
  window.dispatchEvent(new CustomEvent('floecut:value-moment'))
  advance()
  expect(ui.region()).toBeUndefined()
})

it('honors a previous visit before scheduling any display', async () => {
  const ui = await setup('en', new Map([[key, '1']]))
  ui.mount()
  ui.announceValueMoment()
  advance()
  expect(ui.region()).toBeUndefined()
  expect(ui.page.querySelector).not.toHaveBeenCalled()
})

it.each(['Close', 'No thanks', 'Escape', 'Star on GitHub'])(
  'remembers %s across triggers and remounts',
  async (action) => {
    const ui = await setup()
    ui.mount()
    ui.announceValueMoment()
    advance()
    expect(ui.text()).toContain("We'll only ask once")
    expect(ui.text()).not.toMatch(/\p{Script=Han}/u)
    expect(ui.link()?.get('href')).toBe('https://github.com/Aminark/FloeCut')
    expect(ui.link()?.get('rel')).toContain('noopener')
    ui.storage.delete(key) // Closing also persists if the initial write was lost.
    if (action === 'Escape') {
      act(() => {
        window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
      })
    } else ui.click(action)
    expect(ui.storage.get(key)).toBe('1')
    expect(ui.region()).toBeUndefined()
    ui.announceValueMoment()
    advance()
    expect(ui.region()).toBeUndefined()
    ui.mount()
    ui.announceValueMoment()
    advance()
    expect(ui.region()).toBeUndefined()
  },
)

it('uses the Chinese copy and a validated repository URL', async () => {
  vi.stubEnv('VITE_REPO_URL', '  https://github.com/test-org/FloeCut_fork/  ')
  const ui = await setup('zh')
  ui.mount()
  window.dispatchEvent(new CustomEvent('floecut:value-moment'))
  advance()
  expect(ui.text()).toContain('仅提示这一次')
  expect(ui.text()).toContain('去 GitHub 点 Star')
  expect(ui.link()?.get('href')).toBe('https://github.com/test-org/FloeCut_fork')
  const { setLanguage } = await import('../src/i18n')
  setLanguage('en')
  act(() => root!.render(createElement(ui.StarPrompt)))
  expect(ui.text()).toContain('Star on GitHub')
  setLanguage('zh')
  act(() => root!.render(createElement(ui.StarPrompt)))
  ui.click('不了')
  expect(ui.region()).toBeUndefined()
})

it('waits for export, modal, fullscreen and background tab to clear before showing', async () => {
  const ui = await setup()
  const { update } = await import('../src/editor')
  ui.mount()
  update({ exporting: true })
  ui.notifyExportSuccess()
  advance()
  expect(ui.region()).toBeUndefined()
  update({ exporting: false })
  ui.page.querySelector.mockReturnValue({})
  advance()
  expect(ui.region()).toBeUndefined()
  ui.page.querySelector.mockReturnValue(null)
  ui.page.fullscreenElement = {}
  advance()
  expect(ui.region()).toBeUndefined()
  ui.page.fullscreenElement = null
  ui.page.hidden = true
  advance()
  expect(ui.storage.has(key)).toBe(false)
  ui.page.hidden = false
  advance()
  expect(ui.region()).toBeDefined()
})

it('cancels pending work on unmount and rechecks storage if another tab got there first', async () => {
  const ui = await setup()
  ui.mount()
  ui.announceValueMoment()
  ui.mount()
  advance()
  expect(ui.storage.has(key)).toBe(false)
  ui.announceValueMoment()
  ui.storage.set(key, '1')
  advance()
  expect(ui.region()).toBeUndefined()
  ui.mount()
  ui.announceValueMoment()
  advance()
  expect(ui.region()).toBeUndefined()
})

it('remembers dismissal in memory if both storage operations throw', async () => {
  const ui = await setup()
  const blocked = vi.fn(() => {
    throw new Error('storage disabled')
  })
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked })
  ui.mount()
  ui.announceValueMoment()
  advance()
  ui.click('No thanks')
  expect(blocked).toHaveBeenCalledWith(key, '1')
  ui.mount()
  ui.announceValueMoment()
  advance()
  expect(ui.region()).toBeUndefined()
})

it.each([
  'http://github.com/owner/repo',
  'https://github.com.example.org/owner/repo',
  'https://github.com@other.example/owner/repo',
  'https://github.com/owner/..',
  'https://github.com/owner/repo/issues',
  'javascript:alert(1)',
])('rejects invalid repository URL %s', async (url) => {
  vi.stubEnv('VITE_REPO_URL', url)
  expect((await import('../src/StarPrompt')).REPO_URL).toBe('https://github.com/Aminark/FloeCut')
})
