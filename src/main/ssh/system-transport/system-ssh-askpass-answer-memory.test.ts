import { describe, expect, it } from 'vitest'
import {
  isRememberableAskpassPrompt,
  marksServerWordedPrompts,
  proxyMayRunAnotherSsh,
  SystemSshAskpassAnswerMemory
} from './system-ssh-askpass-answer-memory'

const PASSWORD = "alice@db.example's password: "

describe('isRememberableAskpassPrompt', () => {
  it.each([PASSWORD, "Enter passphrase for key 'C:\\Users\\José\\.ssh\\id_ed25519': "])(
    'accepts what only ssh itself words: %s',
    (prompt) => expect(isRememberableAskpassPrompt(prompt)).toBe(true)
  )

  it.each([
    '(alice@db.example) Password: ',
    "(alice@db.example) bob@gw's password: ",
    '(alice@db.example) Verification code: ',
    'Password: ',
    'Enter PIN for ED25519-SK key id: ',
    "Enter PIN for 'token': ",
    "Enter alice@db.example's old password: ",
    'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
    `${'a'.repeat(30)}@db.example's password: `,
    `Enter passphrase for key '${'k'.repeat(100)}': `
  ])('asks again for anything else: %s', (prompt) => {
    expect(isRememberableAskpassPrompt(prompt)).toBe(false)
  })
})

it('needs an ssh that marks the questions a server words', () => {
  expect(marksServerWordedPrompts('OpenSSH_for_Windows_9.5p2, LibreSSL 3.8.2')).toBe(true)
  expect(marksServerWordedPrompts('OpenSSH_8.5p1, OpenSSL 1.1.1')).toBe(true)
  expect(marksServerWordedPrompts('OpenSSH_10.0p2, OpenSSL 3.5')).toBe(true)
  expect(marksServerWordedPrompts('OpenSSH_for_Windows_8.1p1, LibreSSL 3.0.2')).toBe(false)
  expect(marksServerWordedPrompts('something else')).toBe(false)
})

it('does not trust a ProxyCommand that may run another ssh', () => {
  const runsSsh = (proxyCommand?: string): boolean =>
    proxyMayRunAnotherSsh({ host: 'db', source: 'manual', proxyCommand }, null)
  expect(runsSsh('C:\\old\\ssh.exe -W %h:%p gw')).toBe(true)
  expect(runsSsh('C:\\tools\\jump.cmd %h %p')).toBe(true)
  expect(runsSsh('cloudflared access ssh --hostname %h')).toBe(false)
  expect(runsSsh('ncat --proxy gw:3128 %h %p')).toBe(false)
  expect(runsSsh()).toBe(false)
  const configured = { host: 'db', source: 'ssh-config' } as const
  expect(proxyMayRunAnotherSsh(configured, { proxyCommand: 'ssh -W %h:%p gw' })).toBe(true)
  expect(proxyMayRunAnotherSsh(configured, {})).toBe(false)
  expect(proxyMayRunAnotherSsh(configured, null)).toBe(true)
})

describe('SystemSshAskpassAnswerMemory', () => {
  function signIn(
    memory: SystemSshAskpassAnswerMemory,
    answers: string[],
    exitCode: number | null
  ): (string | undefined)[] {
    const login = memory.beginLogin()
    const recalled = answers.map((answer) => {
      const known = memory.recall(login, PASSWORD)
      if (known === undefined) {
        memory.noteAnswer(login, PASSWORD, answer)
      }
      return known
    })
    memory.finishLogin(login, exitCode)
    return recalled
  }

  it('recalls an answer only after the login that used it succeeded', () => {
    const memory = new SystemSshAskpassAnswerMemory()
    expect(signIn(memory, ['wrong'], 255)).toEqual([undefined])
    expect(signIn(memory, ['stopped'], null)).toEqual([undefined])
    expect(signIn(memory, ['right'], 3)).toEqual([undefined])
    expect(signIn(memory, ['unused'], 0)).toEqual(['right'])
  })

  it('drops a recalled answer when the login fails or asks again', () => {
    const memory = new SystemSshAskpassAnswerMemory()
    signIn(memory, ['old'], 0)
    expect(signIn(memory, ['unused'], 255)).toEqual(['old'])
    expect(signIn(memory, ['new'], 0)).toEqual([undefined])
    expect(signIn(memory, ['unused', 'newer'], 0)).toEqual(['new', undefined])
    expect(signIn(memory, ['newer'], 0)).toEqual([undefined])
  })

  it('never remembers a question two hosts of one route share', () => {
    const memory = new SystemSshAskpassAnswerMemory()
    expect(signIn(memory, ['gateway', 'target'], 0)).toEqual([undefined, undefined])
    expect(signIn(memory, ['gateway', 'target'], 0)).toEqual([undefined, undefined])
  })

  it('forgets everything, including answers still being proven', () => {
    const memory = new SystemSshAskpassAnswerMemory()
    signIn(memory, ['right'], 0)
    const login = memory.beginLogin()
    memory.recall(login, PASSWORD)
    memory.noteAnswer(login, PASSWORD, 'pending')
    memory.forget()
    memory.finishLogin(login, 0)
    expect(signIn(memory, ['asked'], null)).toEqual([undefined])
  })
})
