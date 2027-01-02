import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const wrapper = join(__dirname, '../../src/monero-wrapper')

const hasCompiler = spawnSync('c++', ['--version']).status === 0

/** The `skip` option of a test that needs `compileProgram`. */
export const skipWithoutCompiler = hasCompiler
  ? false
  : 'No C++ compiler named c++ was found'

export interface CompiledProgram {
  /** Runs the program and returns the lines it prints. */
  run: (args?: string[]) => string[]
  remove: () => void
}

/**
 * Compiles a small C++ program for a test, in a temporary directory.
 * It can include the headers of src/monero-wrapper.
 * @param program - The source of the program
 * @param sources - File names in src/monero-wrapper to compile with it
 */
export function compileProgram(
  program: string,
  sources: string[] = []
): CompiledProgram {
  const directory = mkdtempSync(join(tmpdir(), 'monero-wrapper-'))
  const remove = (): void => {
    rmSync(directory, { force: true, recursive: true })
  }
  const binary = join(directory, 'check')
  const source = join(directory, 'check.cpp')
  try {
    writeFileSync(source, program)
    execFileSync('c++', [
      '-std=c++17',
      '-pthread',
      `-I${wrapper}`,
      '-o',
      binary,
      source,
      ...sources.map(name => join(wrapper, name))
    ])
  } catch (error) {
    remove()
    throw error
  }
  return {
    run: (args = []) =>
      execFileSync(binary, args, { encoding: 'utf8' }).trim().split('\n'),
    remove
  }
}
