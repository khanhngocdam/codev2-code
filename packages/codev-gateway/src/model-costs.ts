import { loadApiKey, loadGatewayUrl } from "./auth-file"
import { fetchModelCosts } from "./backend"
import { updateModelCosts } from "./config-file"

/**
 * Writes the gateway's current prices into the provider block. The apps call it at every launch, so a user who signed
 * in before the prices were known, or before they changed, need not sign in again. Without a key it does nothing.
 *
 * @param directory - The global config directory.
 * @returns Whether the config changed.
 */
export async function refreshModelCosts(directory: string, opts?: { fetchImpl?: typeof fetch }) {
  const creds = loadApiKey()
  // SSO-minted keys record no base_url, as in ensureGatewayKey.
  const baseUrl = creds?.baseUrl ?? loadGatewayUrl()
  if (!creds?.apiKey || !baseUrl) return false
  return updateModelCosts(directory, await fetchModelCosts(creds.apiKey, baseUrl, opts))
}
