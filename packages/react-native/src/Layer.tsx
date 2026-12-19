/** What the user sees: the button, the question, the light on the control and the bubble. */
import { useContext, useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react'
import { Dimensions, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { UiContext, type Ui } from './context.js'
import { isWindow, OWN_UI } from './screen.js'

const PAD = 6

// The layers in the order their windows opened; only the last one draws.
let layers: string[] = []
const watchers = new Set<() => void>()
const changeLayers = (next: string[]) => {
  layers = next
  watchers.forEach(w => w())
}
const watchLayers = (w: () => void) => {
  watchers.add(w)
  return () => { watchers.delete(w) }
}

/** A Modal is open that has no layer of its own, so the tour is drawn behind it. */
export const behindModal = (dialog: unknown) => layers.length < 2 && isWindow(dialog)

/**
 * The tour's light and bubble. The provider has one; put one more, as the last child, inside each React Native `Modal`:
 * a Modal is a window of its own over the app, and the provider's layer stays under it.
 */
export function KlavozLayer() {
  const ui = useContext(UiContext)
  const id = useId()
  useEffect(() => {
    changeLayers([...layers, id])
    return () => changeLayers(layers.filter(l => l !== id))
  }, [id])
  const top = useSyncExternalStore(watchLayers, () => layers[layers.length - 1])
  return ui && top === id ? <Layer ui={ui} inModal={layers.length > 1} /> : null
}

function Layer({ ui, inModal }: { ui: Ui; inModal: boolean }) {
  const { theme, engine, labels, launcher, asking, setAsking, ask } = ui
  const view = useSyncExternalStore(engine.subscribe, engine.getView)
  const [goal, setGoal] = useState('')
  const [height, setHeight] = useState(150)
  const styles = useMemo(() => stylesOf(theme), [theme])
  const win = Dimensions.get('window')
  const r = view.status === 'step' ? view.rect : null
  const keyboard = Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 0) : 0
  const place = !r
    ? (keyboard ? { top: 60 } : { bottom: launcher ? launcher.bottom : 120 })
    : r.y + r.height + height + 40 < win.height - keyboard
      ? { top: r.y + r.height + 18 }
      : { top: Math.max(40, r.y - height - 18) }

  const send = () => {
    if (!goal.trim()) return
    ask(goal)
    setGoal('')
  }
  const head = (title: string, onClose: () => void) => (
    <View style={styles.row}>
      <Text style={styles.title}>{title}</Text>
      <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel={labels.close}>
        <Text style={styles.close}>×</Text>
      </Pressable>
    </View>
  )
  const button = (text: string, onPress: () => void, quiet = false) => (
    <View style={styles.foot}>
      <Pressable onPress={onPress} accessibilityRole="button" style={[styles.button, quiet && styles.quiet]}>
        <Text style={[styles.buttonText, quiet && styles.quietText]}>{text}</Text>
      </Pressable>
    </View>
  )

  const ended = view.status === 'done' || view.status === 'reached'
  const title = view.status === 'loading' ? labels.reading : ended ? labels.done : labels.step.replace('{n}', String(view.number || 1))
  return (
    <View nativeID={OWN_UI} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {r ? (
        <View
          pointerEvents="none"
          style={[styles.spot, { left: r.x - PAD, top: r.y - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 }]}
        />
      ) : null}
      {view.status !== 'idle' ? (
        <View style={[styles.bubble, place]} onLayout={e => setHeight(e.nativeEvent.layout.height)} accessibilityLiveRegion="polite">
          {head(title, () => engine.finish('closed'))}
          <Text style={styles.text}>{view.status === 'loading' ? labels.thinking : view.text}</Text>
          {view.status === 'loading'
            ? null
            : ended
              ? button(labels.finish, () => engine.finish(view.status === 'reached' ? 'goal' : 'done'))
              : view.status === 'step'
                ? button(view.explains ? labels.next : labels.skip, () => engine.go(), !view.explains)
                : button(labels.retry, () => engine.go())}
        </View>
      ) : asking ? (
        <View style={[styles.bubble, { top: 90 }]}>
          {head(labels.ask, () => setAsking(false))}
          <TextInput
            autoFocus
            value={goal}
            onChangeText={setGoal}
            onSubmitEditing={send}
            returnKeyType="go"
            placeholder={labels.placeholder}
            placeholderTextColor={theme.muted}
            style={styles.input}
            testID="klavoz-goal"
          />
          {button(labels.showMe, send)}
        </View>
      ) : launcher && !inModal ? (
        <Pressable style={[styles.launch, launcher]} onPress={() => setAsking(true)} accessibilityRole="button" testID="klavoz-open">
          <Text style={styles.buttonText}>{labels.open}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const stylesOf = (t: Ui['theme']) => {
  const font = t.font ? { fontFamily: t.font } : {}
  return StyleSheet.create({
    spot: { position: 'absolute', borderRadius: t.radius, borderWidth: 3, borderColor: t.accent, boxShadow: '0 0 0 3000px rgba(0,0,0,0.55)' },
    bubble: {
      position: 'absolute', left: 16, right: 16, backgroundColor: t.background, borderColor: t.border, borderWidth: 1,
      borderRadius: t.radius + 4, padding: 14, gap: 10, elevation: 12
    },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    foot: { flexDirection: 'row', justifyContent: 'flex-end' },
    title: { ...font, fontWeight: '600', fontSize: 13, color: t.muted },
    close: { fontSize: 24, lineHeight: 26, color: t.muted, paddingHorizontal: 6 },
    text: { ...font, fontSize: 16, lineHeight: 23, color: t.text },
    input: {
      ...font, borderWidth: 1, borderColor: t.border, borderRadius: t.radius, paddingHorizontal: 12, height: 46, fontSize: 16, color: t.text
    },
    button: { backgroundColor: t.accent, borderRadius: t.radius, paddingHorizontal: 16, minHeight: 38, justifyContent: 'center' },
    quiet: { backgroundColor: 'transparent', borderWidth: 1, borderColor: t.border },
    buttonText: { ...font, fontWeight: '600', color: t.onAccent },
    quietText: { color: t.text },
    launch: {
      position: 'absolute', backgroundColor: t.accent, borderRadius: 22, paddingHorizontal: 16, minHeight: 44,
      justifyContent: 'center', elevation: 8
    }
  })
}
