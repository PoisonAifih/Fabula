import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AppState, BackHandler, Keyboard, KeyboardAvoidingView, Linking, StyleSheet, Text,
} from 'react-native'
import { Asset } from 'expo-asset'
import { File } from 'expo-file-system'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import { ORIGIN } from './src/origin'
import page from './assets/web/web.html'

/** The leather theme's desk colour, until the page reports the chosen theme. */
const START = { theme: 'dark', color: '#2b1d12' }

const isOutsideLink = (url: string) => /^(https?|mailto):/i.test(url)

async function readPage() {
  const asset = Asset.fromModule(page)
  await asset.downloadAsync()
  return new File(asset.localUri ?? asset.uri).text()
}

export default function App() {
  // The library's own default type argument (undefined) leaves the component with no usable props.
  const web = useRef<WebView<object>>(null)
  const ready = useRef(false)
  const [html, setHtml] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [look, setLook] = useState(START)
  const [typing, setTyping] = useState(false)
  // Android can end the WebView's process to free memory. A new key starts a new one.
  const [life, setLife] = useState(0)

  useEffect(() => {
    readPage().then(setHtml, (e) => setError(String(e)))
  }, [])

  useEffect(() => {
    const subscriptions = [
      BackHandler.addEventListener('hardwareBackPress', () => {
        if (!ready.current) return false
        // The page decides: go back inside the app, or ask to leave from the library.
        web.current?.injectJavaScript('window.fabulaPhone?.back(); true;')
        return true
      }),
      AppState.addEventListener('change', (state) => {
        if (state !== 'active') web.current?.injectJavaScript('window.fabulaPhone?.flush(); true;')
      }),
      Keyboard.addListener('keyboardDidShow', () => setTyping(true)),
      Keyboard.addListener('keyboardDidHide', () => setTyping(false)),
    ]
    return () => subscriptions.forEach((s) => s.remove())
  }, [])

  const source = useMemo(() => (html ? { html, baseUrl: `${ORIGIN}/` } : null), [html])

  function onMessage(event: WebViewMessageEvent) {
    let message: { type?: string; theme?: string; color?: string; url?: string }
    try { message = JSON.parse(event.nativeEvent.data) } catch { return }
    if (message.type === 'exit') BackHandler.exitApp()
    else if (message.type === 'open' && message.url && isOutsideLink(message.url)) {
      Linking.openURL(message.url).catch(() => {})
    } else if (message.type === 'theme' && message.theme && message.color) {
      setLook({ theme: message.theme, color: message.color })
    }
  }

  return (
    <SafeAreaProvider>
      <KeyboardAvoidingView behavior="padding" style={[styles.fill, { backgroundColor: look.color }]}>
        <StatusBar style={look.theme === 'light' ? 'dark' : 'light'} />
        <SafeAreaView
          style={styles.fill}
          edges={typing ? ['top', 'left', 'right'] : ['top', 'left', 'right', 'bottom']}
        >
          {error && <Text style={styles.error}>Fabula could not open. {error}</Text>}
          {source && (
            <WebView<object>
              key={life}
              ref={web}
              source={source}
              style={[styles.fill, { backgroundColor: look.color }]}
              originWhitelist={['*']}
              setSupportMultipleWindows={false}
              overScrollMode="never"
              webviewDebuggingEnabled={__DEV__}
              onMessage={onMessage}
              onLoadEnd={() => { ready.current = true }}
              onShouldStartLoadWithRequest={({ url }) => {
                if (url.startsWith(`${ORIGIN}/`) || url.startsWith('about:')) return true
                // Anything else opens in the phone's browser and never replaces the app.
                if (isOutsideLink(url)) Linking.openURL(url).catch(() => {})
                return false
              }}
              onRenderProcessGone={() => {
                ready.current = false
                setLife((n) => n + 1)
              }}
            />
          )}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  error: { margin: 24, color: '#eadfc8', fontSize: 16 },
})
