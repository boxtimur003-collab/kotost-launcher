// Вход по почте через Firebase Auth REST API. apiKey веб-приложения публичный по замыслу Firebase.
import { invoke } from '@tauri-apps/api/core'
import { t } from '../i18n'
import { isOfflineNick } from '../state/accounts'

// Google Cloud Console → Credentials → OAuth client ID → Desktop app (проект kotost-launch).
// Секрет настольного клиента Google не считает тайной, он обязан лежать в приложении.
const GOOGLE_CLIENT_ID: string = ''
const GOOGLE_CLIENT_SECRET: string = ''

const API_KEY = 'AIzaSyCbA-lVbz80gwp-Q7j0NYzdxbxubuc-F7w'
const API = 'https://identitytoolkit.googleapis.com/v1/accounts:'
const KEY = 'kotost.firebase'

export interface FirebaseSession {
  uid: string
  email: string
  nick: string
  // Для будущего сервера: по нему выдаётся свежий ID token.
  refreshToken: string
}

interface Answer {
  localId: string
  email: string
  idToken: string
  refreshToken: string
  displayName?: string
}

function errorText(code: string): string {
  if (/EMAIL_EXISTS/.test(code)) return t('Такая почта уже зарегистрирована')
  if (/INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND|INVALID_PASSWORD/.test(code)) return t('Неверная почта или пароль')
  if (/INVALID_EMAIL|MISSING_EMAIL/.test(code)) return t('Проверь адрес почты')
  if (/WEAK_PASSWORD|MISSING_PASSWORD/.test(code)) return t('Пароль — не короче 6 символов')
  if (/TOO_MANY_ATTEMPTS/.test(code)) return t('Слишком много попыток, подожди немного')
  return t('Не удалось войти: {code}', { code })
}

async function call<T>(method: string, body: object): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API}${method}?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error(t('Нет связи с сервером входа'))
  }
  const data = await res.json()
  if (!res.ok) throw new Error(errorText(String(data?.error?.message ?? res.status)))
  return data as T
}

export function firebaseSession(): FirebaseSession | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null')
  } catch {
    return null
  }
}

function keep(a: Answer, nick: string): FirebaseSession {
  const session = { uid: a.localId, email: a.email, nick, refreshToken: a.refreshToken }
  localStorage.setItem(KEY, JSON.stringify(session))
  return session
}

export async function firebaseRegister(email: string, password: string, nick: string) {
  const a = await call<Answer>('signUp', { email, password, returnSecureToken: true })
  await call('update', { idToken: a.idToken, displayName: nick, returnSecureToken: false })
  return keep(a, nick)
}

export async function firebaseSignIn(email: string, password: string, fallbackNick: string) {
  const a = await call<Answer>('signInWithPassword', { email, password, returnSecureToken: true })
  let nick = a.displayName || fallbackNick
  if (!a.displayName && nick) await call('update', { idToken: a.idToken, displayName: nick, returnSecureToken: false })
  if (!nick) throw new Error(t('Укажи ник для этого аккаунта'))
  return keep(a, nick)
}

export const firebaseResetPassword = (email: string) => call('sendOobCode', { requestType: 'PASSWORD_RESET', email })

export const firebaseSignOut = () => localStorage.removeItem(KEY)

const base64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const randomText = () => base64Url(crypto.getRandomValues(new Uint8Array(32)))

export type GoogleResult = { session: FirebaseSession } | { finish: (nick: string) => Promise<FirebaseSession> }

export async function firebaseGoogle(typedNick: string): Promise<GoogleResult> {
  if (!GOOGLE_CLIENT_ID) throw new Error(t('Вход через Google пока не настроен'))
  const verifier = randomText()
  const state = randomText()
  const challenge = base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  const query = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    response_type: 'code',
    scope: 'openid email profile',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  })
  const { code, redirectUri } = await invoke<{ code: string; redirectUri: string }>('google_authorize', {
    authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${query}`,
    state,
  })
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  })
  const token = await res.json()
  if (!res.ok) throw new Error(t('Не удалось войти: {code}', { code: res.status }))
  const a = await call<Answer & { isNewUser?: boolean }>('signInWithIdp', {
    postBody: `id_token=${token.id_token}&providerId=google.com`,
    requestUri: 'http://localhost',
    returnSecureToken: true,
  })
  const finish = async (nick: string) => {
    await call('update', { idToken: a.idToken, displayName: nick, returnSecureToken: false })
    return keep(a, nick)
  }
  if (isOfflineNick(typedNick)) return { session: await finish(typedNick) }
  const found = await call<{ users?: { displayName?: string }[] }>('lookup', { idToken: a.idToken })
  const saved = found.users?.[0]?.displayName ?? ''
  if (!a.isNewUser && isOfflineNick(saved)) return { session: keep(a, saved) }
  return { finish }
}

