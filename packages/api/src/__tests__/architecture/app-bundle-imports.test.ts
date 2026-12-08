import { existsSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { Array, HashSet, Option, pipe, Record, String } from 'effect'
import { describe, expect, it } from 'vitest'

const PACKAGES = resolve(import.meta.dirname, '../../../..')
const ROOT = dirname(PACKAGES)

interface Workspace {
  readonly dir: string
  readonly exports: Record<string, { readonly default: string }>
}

const workspace = (folder: string): Workspace => {
  const dir = join(PACKAGES, folder)
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  return { dir, exports: manifest.exports }
}

const WORKSPACE = {
  '@lily/api': workspace('api'),
  '@lily/shared': workspace('shared'),
}

const BUILTINS = HashSet.fromIterable(builtinModules)

/** Where one import leads, as Metro would see it. */
type Target =
  | { readonly _tag: 'File'; readonly path: string }
  | { readonly _tag: 'Builtin' }
  | { readonly _tag: 'Unresolved' }
  | { readonly _tag: 'Package' }

const File = (path: string): Target => ({ _tag: 'File', path })
const BUILTIN: Target = { _tag: 'Builtin' }
const UNRESOLVED: Target = { _tag: 'Unresolved' }
const PACKAGE: Target = { _tag: 'Package' }

const asFile = (base: string): Target =>
  pipe(
    [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')],
    Array.findFirst((path) => /\.tsx?$/.test(path) && existsSync(path)),
    Option.match({ onNone: () => UNRESOLVED, onSome: File })
  )

const throughExports = ({ dir, exports }: Workspace, subpath: string): Target =>
  pipe(
    Record.get(exports, subpath),
    Option.map((target) => target.default),
    Option.orElse(() =>
      pipe(
        Record.toEntries(exports),
        Array.findFirst(([key, target]) => {
          const [prefix = '', suffix] = String.split(key, '*')
          return suffix !== undefined &&
            subpath.startsWith(prefix) &&
            subpath.endsWith(suffix) &&
            subpath.length >= prefix.length + suffix.length
            ? Option.some(
                String.replace(
                  '*',
                  subpath.slice(prefix.length, subpath.length - suffix.length)
                )(target.default)
              )
            : Option.none()
        })
      )
    ),
    Option.map((target) => join(dir, target)),
    Option.filter(existsSync),
    Option.match({ onNone: () => UNRESOLVED, onSome: File })
  )

const targetOf = (from: string, specifier: string): Target => {
  if (specifier.startsWith('.')) {
    return asFile(resolve(dirname(from), specifier))
  }
  if (specifier.startsWith('node:') || HashSet.has(BUILTINS, specifier)) {
    return BUILTIN
  }
  if (!specifier.startsWith('@lily/')) {
    return PACKAGE
  }
  return pipe(
    Record.toEntries(WORKSPACE),
    Array.findFirst(
      ([name]) => specifier === name || specifier.startsWith(`${name}/`)
    ),
    Option.match({
      onNone: () => UNRESOLVED,
      onSome: ([name, pkg]) =>
        throughExports(pkg, `.${specifier.slice(name.length)}`),
    })
  )
}

const importsOf = (file: string): ReadonlyArray<string> =>
  Array.map(
    new Bun.Transpiler({
      loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
    }).scanImports(readFileSync(file, 'utf8')),
    (imported) => imported.path
  )

interface Reached {
  readonly file: string
  readonly chain: ReadonlyArray<string>
}

interface Graph {
  readonly reached: HashSet.HashSet<string>
  readonly builtins: ReadonlyArray<string>
  readonly unresolved: ReadonlyArray<string>
}

const shown = (chain: ReadonlyArray<string>, specifier: string) =>
  Array.join(
    [...Array.map(chain, (file) => relative(ROOT, file)), specifier],
    ' -> '
  )

/** Breadth first, so each chain is a shortest path from an entry. */
const walk = (frontier: ReadonlyArray<Reached>, graph: Graph): Graph => {
  const fresh = pipe(
    frontier,
    Array.filter(({ file }) => !HashSet.has(graph.reached, file)),
    Array.dedupeWith((a, b) => a.file === b.file)
  )
  if (Array.isReadonlyArrayEmpty(fresh)) {
    return graph
  }
  const edges = Array.flatMap(fresh, ({ file, chain }) =>
    Array.map(importsOf(file), (specifier) => ({
      chain,
      specifier,
      target: targetOf(file, specifier),
    }))
  )
  const named = (tag: Target['_tag']) =>
    pipe(
      edges,
      Array.filter(({ target }) => target._tag === tag),
      Array.map(({ chain, specifier }) => shown(chain, specifier))
    )
  return walk(
    Array.flatMap(edges, ({ chain, target }) =>
      target._tag === 'File'
        ? [{ file: target.path, chain: [...chain, target.path] }]
        : []
    ),
    {
      reached: HashSet.union(
        graph.reached,
        HashSet.fromIterable(Array.map(fresh, ({ file }) => file))
      ),
      builtins: [...graph.builtins, ...named('Builtin')],
      unresolved: [...graph.unresolved, ...named('Unresolved')],
    }
  )
}

const ENTRIES = [
  join(WORKSPACE['@lily/api'].dir, 'src/api.ts'),
  ...pipe(
    Record.toEntries(WORKSPACE['@lily/shared'].exports),
    Array.filter(([key]) => !String.includes('*')(key)),
    Array.map(([, target]) =>
      join(WORKSPACE['@lily/shared'].dir, target.default)
    )
  ),
]

describe('the code the app bundles', () => {
  const graph = walk(
    Array.map(ENTRIES, (file) => ({ file, chain: [file] })),
    { reached: HashSet.empty(), builtins: [], unresolved: [] }
  )

  it('imports no Node built-in, which Metro cannot resolve', () => {
    expect(graph.builtins).toEqual([])
  })

  it('resolves every workspace import, so no part of the graph goes unchecked', () => {
    expect(graph.unresolved).toEqual([])
  })

  it('reaches at least 120 files, so a resolver bug cannot pass by reaching nothing', () => {
    expect(HashSet.size(graph.reached)).toBeGreaterThanOrEqual(120)
  })
})
