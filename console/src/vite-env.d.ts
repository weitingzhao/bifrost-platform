/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_PATROL_MOCK?: string
  /** classic: a browser that never chose a frame gets the classic one (the test config sets it); otherwise Loop. */
  readonly VITE_CONSOLE_DEFAULT_FRAME?: string
  readonly VITE_STG_OPENCODE_URL?: string
  readonly VITE_STG_DEEPSEEK_HARNESS_URL?: string
}
