import { useState } from 'react'
import { setApiKey, useSettings } from '../../services/settings.js'
import {
  testDeepSeekApiKey,
  type ModelConnectionResult,
} from '../../services/chat/modelConnection.js'

/** 输入 API Key 后先用 GET /models 测试并校验，通过才保存；已保存的 Key 也可以单独重测。 */
export const useApiKeyForm = (onSaved?: () => void) => {
  const [value, setValueState] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [outcome, setOutcome] = useState<ModelConnectionResult | null>(null)

  const setValue = (next: string) => {
    setValueState(next)
    setOutcome(null)
  }
  const resetOutcome = () => setOutcome(null)

  const submit = async () => {
    const apiKey = value.trim()
    if (!apiKey || verifying) {
      return
    }
    setVerifying(true)
    setOutcome(null)
    try {
      const result = await testDeepSeekApiKey(apiKey)
      if (result.ok) {
        setApiKey(apiKey)
        setValueState('')
        onSaved?.()
      }
      setOutcome(result)
    } finally {
      setVerifying(false)
    }
  }

  const testSaved = async () => {
    const apiKey = useSettings.getState().apiKey?.trim() ?? ''
    if (!apiKey || verifying) {
      return
    }
    setVerifying(true)
    setOutcome(null)
    try {
      setOutcome(await testDeepSeekApiKey(apiKey))
    } finally {
      setVerifying(false)
    }
  }

  return { value, setValue, verifying, outcome, submit, testSaved, resetOutcome }
}
