import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
const gradle = process.platform === 'win32' ? 'gradlew.bat' : './gradlew'
const androidSdk = [
  process.env.ANDROID_HOME,
  process.env.ANDROID_SDK_ROOT,
  path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk'),
  path.join(os.homedir(), 'android-sdk'),
].find((directory) => directory && existsSync(directory))

if (!androidSdk) {
  throw new Error('ANDROID_HOME or ANDROID_SDK_ROOT must point to an installed Android SDK.')
}

function run(command, args, options = {}) {
  const windows = process.platform === 'win32'
  const commandLine = [command, ...args].join(' ')
  const result = spawnSync(windows ? (process.env.ComSpec ?? 'cmd.exe') : command, windows ? ['/d', '/s', '/c', commandLine] : args, {
    stdio: 'inherit',
    shell: false,
    ...options,
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run(pnpm, ['exec', 'next', 'build'], {
  env: { ...process.env, CAPACITOR_BUILD: 'true' },
})
run(pnpm, ['exec', 'cap', 'sync', 'android'])
run(gradle, ['assembleDebug'], {
  cwd: 'android',
  env: {
    ...process.env,
    ANDROID_HOME: androidSdk,
    ANDROID_SDK_ROOT: androidSdk,
  },
})
