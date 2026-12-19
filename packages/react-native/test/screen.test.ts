import { describe, expect, it } from 'vitest'
import { fieldState, findAgain, readScreen, rectOf } from '../src/screen.js'
import { button, field, host, mount, offscreen, text } from './react-native.js'

const labels = (view: unknown, options = {}) => readScreen(view, '/', options).screen.elements.map(e => e.label)

describe('readScreen', () => {
  it('lists controls with role, label and testID, and never what a field holds', () => {
    const { view } = mount(
      host('RCTText', { accessibilityRole: 'header' }, null, 'Settings'),
      button('Save', [10, 700, 100, 40], { testID: 'save' }),
      field('Your name', [10, 100, 300, 40], { text: 'Ada Lovelace' }),
      host('AndroidSwitch', { accessibilityLabel: 'Private account', value: true }, [300, 200, 50, 30])
    )
    const { screen } = readScreen(view, '/settings')
    expect(screen.route).toBe('/settings')
    expect(screen.title).toBe('Settings')
    expect(screen.elements).toEqual([
      { id: 'e1', role: 'button', label: 'Save', tour: 'save' },
      { id: 'e2', role: 'input:text', label: 'Your name (filled)', tour: null },
      { id: 'e3', role: 'switch', label: 'Private account (selected)', tour: null }
    ])
    expect(JSON.stringify(screen)).not.toContain('Ada')
  })

  it('reads only the screen on top of a stack and the open tab', () => {
    const { view } = mount(
      host('RNSTabsHostAndroid', { navStateRequest: { selectedScreenKey: 'me' } }, null,
        host('RNSTabsScreenAndroid', { screenKey: 'home' }, null, button('Home thing', [0, 0, 50, 50])),
        host('RNSTabsScreenAndroid', { screenKey: 'me' }, null,
          host('RNSScreenStack', {}, null,
            host('RNSScreen', {}, null, button('Under', [0, 0, 50, 50])),
            host('RNSScreen', {}, null, button('On top', [0, 0, 50, 50])))))
    )
    expect(labels(view)).toEqual(['On top'])
  })

  it('leaves out what is hidden, frozen, disabled, off the screen or ignored, and its own UI', () => {
    const { view } = mount(
      button('Seen', [0, 0, 50, 50]),
      host('RCTView', { style: [{ opacity: 0 }] }, null, button('Transparent', [0, 0, 50, 50])),
      offscreen(true, button('Frozen', [0, 0, 50, 50])),
      button('Disabled', [0, 0, 50, 50], { accessibilityState: { disabled: true } }),
      button('Off the screen', [0, 900, 50, 50]),
      host('RCTView', { testID: 'messages' }, null, button('Private chat', [0, 0, 50, 50])),
      host('RCTView', { nativeID: 'klavoz-ui' }, null, button('Skip', [0, 0, 50, 50]))
    )
    expect(labels(view, { ignore: ['messages'] })).toEqual(['Seen'])
  })

  it('lists what can be scrolled to after what is in view', () => {
    const { view } = mount(
      host('AndroidScrollView', {}, [0, 100, 400, 500], button('Far below', [0, 2000, 50, 50]), button('In view', [0, 200, 50, 50])),
      button('Tab', [0, 750, 50, 40])
    )
    expect(labels(view)).toEqual(['In view', 'Tab', 'Far below'])
  })

  it('reports an open dialog as blocking and lists only its controls', () => {
    const { view } = mount(
      button('Behind', [0, 0, 50, 50]),
      host('RCTModalHostView', { visible: true }, null, text('Delete the list?'), button('Delete', [100, 400, 80, 40]))
    )
    const { screen, opening } = readScreen(view, '/')
    expect(opening).toBe(false)
    expect(screen.state).toContain('BLOCKING dialog in front: Delete the list?')
    expect(screen.elements.map(e => e.label)).toEqual(['Delete'])
  })

  it('tells that a dialog is still opening while nothing of it has a place', () => {
    const { view } = mount(button('Behind', [0, 0, 50, 50]), host('RCTModalHostView', {}, null, button('Delete', [0, 0, 0, 0])))
    expect(readScreen(view, '/').opening).toBe(true)
  })

  it('masks personal data and passes the requirements on', () => {
    const { view } = mount(button('Write to ada@example.com', [0, 0, 50, 50]))
    const { screen } = readScreen(view, '/', { requirements: ['Pick a list'] })
    expect(screen.elements[0]!.label).not.toContain('ada@')
    expect(screen.unmet).toEqual(['Pick a list'])
  })

  it('finds a control again after the app drew it anew', () => {
    const app = mount(button('Dark (not selected)', [0, 0, 50, 50], { testID: 'theme' }), button('Light', [0, 60, 50, 50], { testID: 'theme' }))
    const was = readScreen(app.view, '/').map.get('e1')!
    app.show(button('Light', [0, 60, 50, 50], { testID: 'theme' }), button('Dark (selected)', [0, 0, 70, 50], { testID: 'theme' }))
    const now = findAgain(readScreen(app.view, '/'), was)!
    expect(rectOf(now.fiber)).toEqual({ x: 0, y: 0, width: 70, height: 50 })
  })

  it('notices typing from the last props of the view, also in a field the app does not control', () => {
    const name = field('Name', [0, 0, 100, 40])
    const { view } = mount(name)
    const target = readScreen(view, '/').map.get('e1')!
    const was = fieldState(target)
    name.stateNode.canonical.currentProps = { ...name.memoizedProps, mostRecentEventCount: 3 }
    expect(fieldState(target)).not.toBe(was)
  })
})
