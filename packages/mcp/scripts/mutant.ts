export type Suite =
  | { readonly package: 'mcp' }
  | { readonly package: 'mcp-tsc' }
  | { readonly package: 'api-tsc' }
  | {
      readonly package: 'api' | 'shared'
      readonly files: ReadonlyArray<string>
    }

export interface Mutant {
  readonly name: string
  readonly file: string
  readonly from: string
  readonly to: string
  readonly suite: Suite
}

export const MCP: Suite = { package: 'mcp' }
export const MCP_TSC: Suite = { package: 'mcp-tsc' }
export const API_TSC: Suite = { package: 'api-tsc' }
export const api = (...files: ReadonlyArray<string>): Suite => ({
  package: 'api',
  files,
})
export const shared = (...files: ReadonlyArray<string>): Suite => ({
  package: 'shared',
  files,
})

export const TOOLS = 'packages/mcp/src/tools'
export const ENDPOINT_SCOPES_TEST =
  'src/__tests__/services/auth/endpoint-scopes.test.ts'
