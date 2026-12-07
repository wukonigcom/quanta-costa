import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

const BAND = {
  plugin: 'quanta-costa',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 20,
    bodyColumns: 110,
    scroll: { offset: 0, bodyRows: 19 },
    view: {},
  },
} as const

const PANE = {
  plugin: 'quanta-costa',
  component: 'Pane',
  props: {
    title: 'Quanta Costa',
    isFocused: false,
    bodyColumns: 110,
    placement: 'inline',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
  requestId: 'quanta-costa',
} as const

// Oct 9, 2026, 12:00 UTC
const NOW = Date.parse('2026-10-09T12:00:00Z')
const LIMITS = [
  { kind: 'seven_day', percentUsed: 42, resetsAt: '2026-10-12T12:00:00Z' },
  { kind: 'five_hour', percentUsed: 85, resetsAt: '2026-10-09T18:00:00Z' },
]
const SETTINGS = { billingDay: 29, currency: 'EUR', planPrice: 5 }

const world = (on: On, store: Record<string, unknown> = {}) => {
  // A store in memory that also records what the plugin keeps. $3 from an earlier session this
  // period, so the Value row has something to show.
  const kept: [string, unknown][] = []
  const entries = new Map<string, unknown>(Object.entries({ ledger: { '2026-09-29': { 'earlier-session': 3 } }, ...store }))
  on('store.get', ($, e) => ({ value: entries.get(e.key) }))
  on('store.set', ($, e) => {
    kept.push([e.key, e.value])
    entries.set(e.key, e.value)
    return { value: undefined }
  })
  mock.clock(on, { now: NOW })
  mock.env(on, { USERPROFILE: 'C:/Users/test' })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'this-session' }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200_000 }, rateLimits: LIMITS, cost: { usd: 10 } },
  }))
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('fs.read', () => ({ value: '' }))
  on('fs.write', () => ({ value: undefined }))
  return kept
}

const measure = async ($: Parameters<TestBody>[0]) => {
  // A new session: Claude Code's counter starts at zero, then $10.
  await $.session.measure({ context: { window: 200_000 }, rateLimits: LIMITS, cost: { usd: 0 }, changed: ['cost'] })
  await $.session.measure({ context: { window: 200_000 }, rateLimits: LIMITS, cost: { usd: 10 }, changed: ['rateLimits', 'cost'] })
}

const boxes = async (ui: { findAll: (q: { type: string }) => Promise<{ key?: string }[]> }) =>
  (await ui.findAll({ type: 'Box' })).map(r => r.key).filter(k => k !== undefined)

test('Collapse shrinks the band to one line, Expand brings it back', { options: SETTINGS }, async ($, on) => {
  const kept = world(on)
  await measure($)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ key: 'size' }))?.text).toBe('Collapse')
    await ui.press({ key: 'size' })

    expect(await boxes(ui)).toEqual(['logo', 'compact'])
    expect(await ui.find({ text: /^Week$/ })).toBeDefined()
    expect(await ui.find({ text: /^42%$/ })).toBeDefined()
    expect(await ui.find({ text: /^· on track$/ })).toBeDefined()
    expect(await ui.find({ text: /^Session$/ })).toBeDefined()
    expect(await ui.find({ text: /^€8\.92$/ })).toBeDefined()
    // $13 of API value = €11.60 against a €5 plan.
    expect(await ui.find({ text: /^2\.3×$/ })).toBeDefined()
    // The 5-hour warning stays, it is the one that can stop you.
    expect(await ui.find({ text: /^5-hour limit 85% used · resets in 6h 0m$/ })).toBeDefined()
    expect((await ui.find({ key: 'size' }))?.text).toBe('Expand')
    expect(await ui.find({ key: 'help' })).toBeDefined()

    await ui.press({ key: 'size' })
    expect(await boxes(ui)).toEqual(['logo', 'period', 'week', 'session', 'value'])
    await ui.unmount()
  }
  // Every press is kept for the other sessions and the next start.
  expect(kept.filter(([key]) => key === 'bandCompact').map(([, value]) => value)).toEqual([true, false, true, false])
})

test('The choice is kept: the next start, and every other session, follow it', { options: SETTINGS }, async ($, on) => {
  world(on, { bandCompact: true })
  await $.session.start({ cwd: 'C:/work', surface: 'desktop', isInteractive: true })
  await measure($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await boxes(ui)).toEqual(['logo', 'compact'])
  await ui.press({ key: 'size' })
  expect(await boxes(ui)).toContain('week')
  await ui.unmount()
})

test('German: Einklappen and Ausklappen, numbers in German', { options: { ...SETTINGS, language: 'de' } }, async ($, on) => {
  world(on)
  await measure($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ key: 'size' }))?.text).toBe('Einklappen')
  await ui.press({ key: 'size' })
  expect((await ui.find({ key: 'size' }))?.text).toBe('Ausklappen')
  expect(await ui.find({ text: /^Woche$/ })).toBeDefined()
  expect(await ui.find({ text: /^42 %$/ })).toBeDefined()
  expect(await ui.find({ text: /^· im Plan$/ })).toBeDefined()
  expect(await ui.find({ text: /^8,92 €$/ })).toBeDefined()
  expect(await ui.find({ text: /^2,3×$/ })).toBeDefined()
  await ui.unmount()
})

test('The help opens in the small band too and explains the size', { options: SETTINGS }, async ($, on) => {
  world(on, { bandCompact: true })
  await $.session.start({ cwd: 'C:/work', surface: 'desktop', isInteractive: true })
  await measure($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'help' })
  expect(await ui.find({ key: 'helpbox' })).toBeDefined()
  expect(await ui.find({ text: /^Size:$/ })).toBeDefined()
  await ui.unmount()
})

test('The pane beside the chat always shows everything and has no size button', { options: SETTINGS }, async ($, on) => {
  world(on, { bandCompact: true })
  await $.session.start({ cwd: 'C:/work', surface: 'desktop', isInteractive: true })
  await measure($)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await boxes(pane)).toContain('week')
  expect(await pane.find({ key: 'size' })).toBeUndefined()
  await pane.press({ key: 'help' })
  expect(await pane.find({ text: /^Size:$/ })).toBeUndefined()
  await pane.unmount()
})
