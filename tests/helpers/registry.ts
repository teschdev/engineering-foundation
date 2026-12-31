// SPDX-License-Identifier: MPL-2.0
/** A registry on this machine, with packages made for the test. It counts what is asked of it. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findNpm } from '../../packages/sandbox/src/index.js'

type Manifest = Record<string, unknown> & { name: string; version: string }
export interface Registry {
  readonly url: string
  /** The paths asked for, in order. */
  readonly asked: string[]
  publish(manifest: Manifest): void
  close(): Promise<void>
}

export async function startRegistry(): Promise<Registry> {
  const packages = new Map<string, Map<string, { manifest: Manifest; tarball: Buffer }>>()
  const asked: string[] = []
  let url = ''
  const server = createServer((request, response) => {
    asked.push(request.url!)
    const path = decodeURIComponent(request.url!).slice(1)
    const [name, file] = path.split('/-/') as [string, string?]
    const versions = packages.get(name)
    if (!versions) return void response.writeHead(404).end('{}')
    if (file) {
      const found = [...versions].find(([version]) => file.endsWith(`-${version}.tgz`))
      return void response.writeHead(found ? 200 : 404).end(found?.[1].tarball)
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        name,
        'dist-tags': { latest: [...versions.keys()].at(-1) },
        versions: Object.fromEntries(
          [...versions].map(([version, { manifest, tarball }]) => [
            version,
            {
              ...manifest,
              // What a registry adds, and what a lockfile says of a package with scripts.
              ...(manifest['scripts'] ? { hasInstallScript: true } : {}),
              dist: {
                tarball: `${url}${name}/-/${name.split('/').at(-1)}-${version}.tgz`,
                integrity: 'sha512-' + createHash('sha512').update(tarball).digest('base64')
              }
            }
          ])
        )
      })
    )
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  return {
    url,
    asked,
    publish(manifest): void {
      const source = mkdtempSync(join(tmpdir(), 'eft-pack-'))
      try {
        writeFileSync(join(source, 'package.json'), JSON.stringify(manifest))
        writeFileSync(
          join(source, 'run.js'),
          "require('fs').writeFileSync('ran-' + process.env.npm_lifecycle_event, '')\n"
        )
        const file = execFileSync(
          process.execPath,
          [join(findNpm()!.directory, 'bin', 'npm-cli.js'), 'pack', '--ignore-scripts', '--silent'],
          { cwd: source, encoding: 'utf8' }
        )
          .trim()
          .split('\n')
          .at(-1)!
        const versions = packages.get(manifest.name) ?? new Map()
        versions.set(manifest.version, { manifest, tarball: readFileSync(join(source, file)) })
        packages.set(manifest.name, versions)
      } finally {
        rmSync(source, { recursive: true, force: true })
      }
    },
    close: () => new Promise<void>((done) => server.close(() => done()))
  }
}
