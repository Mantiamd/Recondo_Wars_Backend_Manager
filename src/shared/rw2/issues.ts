export interface Issue {
  level: 'error' | 'warning'
  message: string
}

export const error = (message: string): Issue => ({ level: 'error', message })
export const warning = (message: string): Issue => ({ level: 'warning', message })

export const hasErrors = (issues: Issue[]): boolean => issues.some((i) => i.level === 'error')
