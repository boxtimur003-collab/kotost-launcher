import { useState } from 'react'
import { useT } from '../i18n'
import { firebaseGoogle, firebaseRegister, firebaseResetPassword, firebaseSignIn, type FirebaseSession } from '../lib/firebaseAuth'
import { enterApp } from '../lib/session'
import { isOfflineNick, useAccounts } from '../state/accounts'
import { showToast } from '../state/ui'

export function FirebaseForm() {
  const t = useT()
  const [register, setRegister] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [nick, setNick] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<((nick: string) => Promise<FirebaseSession>) | null>(null)

  const run = async (job: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    try {
      await job()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    }
    setBusy(false)
  }

  const submit = () =>
    run(async () => {
      const name = nick.trim()
      if ((register || name) && !isOfflineNick(name)) throw new Error(t('Ник: латиница, цифры и _, от 3 до 16 символов'))
      const session = register ? await firebaseRegister(email.trim(), password, name) : await firebaseSignIn(email.trim(), password, name)
      enter(session)
    })

  const google = () =>
    run(async () => {
      const name = nick.trim()
      if (pending) {
        if (!isOfflineNick(name)) throw new Error(t('Ник: латиница, цифры и _, от 3 до 16 символов'))
        return enter(await pending(name))
      }
      const result = await firebaseGoogle(register ? name : '')
      if ('session' in result) enter(result.session)
      else setPending(() => result.finish)
    })

  const enter = (session: FirebaseSession) => {
    useAccounts.getState().add({ nick: session.nick, kind: 'offline' })
    enterApp()
  }

  const reset = () =>
    run(async () => {
      await firebaseResetPassword(email.trim())
      showToast(t('Письмо для сброса пароля отправлено'))
    })

  const field = (value: string, set: (v: string) => void, placeholder: string, type = 'text') => (
    <div className="input">
      <input
        type={type}
        placeholder={placeholder}
        value={value}
        autoCapitalize="none"
        spellCheck={false}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void (pending ? google() : submit())
        }}
      />
    </div>
  )

  if (pending)
    return (
      <div className="lg2-down">
        {field(nick, setNick, t('Ник в игре (латиница, 3–16)'))}
        <button className="btn lg primary lg2-main" disabled={busy} onClick={() => void google()}>
          {busy ? t('Проверяем…') : t('Играть')}
        </button>
      </div>
    )

  return (
    <div className="lg2-down">
      {field(email, setEmail, t('Почта'), 'email')}
      {field(password, setPassword, t('Пароль'), 'password')}
      {register ? field(nick, setNick, t('Ник в игре (латиница, 3–16)')) : null}
      <button className="btn lg primary lg2-main" disabled={busy} onClick={() => void submit()}>
        {busy ? t('Проверяем…') : register ? t('Создать аккаунт') : t('Войти')}
      </button>
      <button className="btn md secondary" disabled={busy} onClick={() => setRegister(!register)}>
        {register ? t('У меня есть аккаунт') : t('Регистрация')}
      </button>
      <button className="btn md secondary" disabled={busy} onClick={() => void google()}>
        {busy ? t('Проверяем…') : t('Войти через Google')}
      </button>
      {register ? null : (
        <button className="btn sm ghost" disabled={busy} onClick={() => void reset()}>
          {t('Забыли пароль?')}
        </button>
      )}
    </div>
  )
}
