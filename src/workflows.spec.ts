import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const workflowFolder = join(dirname(fileURLToPath(import.meta.url)), '..', '.github', 'workflows')
const workflows = readdirSync(workflowFolder).filter(file => file.endsWith('.yml')).sort()

/**
 * A workflow with no `permissions` key gets the default access of the
 * repository for its token, and that may be write access to everything. So
 * each workflow says what it needs.
 */
describe('the GitHub workflows', () => {
  it('are found', () => {
    expect(workflows).toContain('build.yml')
    expect(workflows).toContain('release.yml')
  })

  it.each(workflows)('%s says what access its token has', (file) => {
    const text = readFileSync(join(workflowFolder, file), 'utf8')

    // the key at the top level of the file, with at least one line of access under it
    expect(text, `${file} has no "permissions:" at the top level`).toMatch(/^permissions:\r?\n {2}[\w-]+: (?:read|write|none)\r?$/m)
  })
})
