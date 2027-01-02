import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'

import { getRepo } from '../utils/common'
import { defineLib } from '../utils/lib'
import { addTask } from '../utils/tasks'
import {
  patchRpcCpp,
  patchRpcH,
  patchWalletCpp,
  patchWalletManagerCpp
} from './lwsfPatches'
import { patchHttpCpp } from './moneroPatches'

const moneroHash = '38bc62741b82cca179fb8e3437a388b0e0f67842' // Nov 7, 2025
// const moneroHash = '1c9686cb45bec8cd1ca5142426b9ea9458ac4384' // Last compatible version?

// Bump the revision whenever the patches below or in moneroPatches.ts change, or
// the build silently reuses the cached (stale-patched) monero tree. The literal
// tag does not hash the patch content, so edits here are invisible to the cache
// otherwise.
const moneroPatchTag = '3-nym-per-wallet'

addTask({
  name: 'monero.clone',
  cacheTag: `${moneroHash}-${moneroPatchTag}`,
  async run(build) {
    await getRepo(
      'monero',
      'https://github.com/monero-project/monero.git',
      moneroHash
    )

    // Hack the build:
    const cmakePath = join(build.basePath, 'monero', 'CMakeLists.txt')
    const cmakeList = await readFile(cmakePath, 'utf8')
    await writeFile(
      cmakePath,
      cmakeList
        .replace(
          '  forbid_undefined_symbols()',
          '# $& # Disabled by react-native build'
        )
        .replace(
          'INCLUDE(CmakeLists_IOS.txt)',
          '# $& # Disabled by react-native build'
        ),
      'utf8'
    )

    const minerPath = join(
      build.basePath,
      'monero/src/cryptonote_basic/miner.cpp'
    )
    const minerCpp = await readFile(minerPath, 'utf8')
    await writeFile(
      minerPath,
      minerCpp
        .replace(
          '#include <IOKit/IOKitLib.h>',
          '// $& # Disabled by react-native build'
        )
        .replace(
          '#include <IOKit/ps/IOPSKeys.h>',
          '// $& # Disabled by react-native build'
        )
        .replace(
          '#include <IOKit/ps/IOPowerSources.h>',
          '// $& # Disabled by react-native build'
        ),
      'utf8'
    )

    // Patch the vendored LMDB so its `text_env` section is flagged as code.
    //
    // mdb.c puts ~50 infrequently used env functions in a private section via
    // ESECT. On Apple that expands to `section("__TEXT,text_env")`, a two-field
    // Mach-O spec that defaults to type S_REGULAR with S_ATTR_SOME_INSTRUCTIONS
    // and WITHOUT S_ATTR_PURE_INSTRUCTIONS. ld therefore does not consider the
    // section code: it sorts it after every real code section, at the far end of
    // __TEXT, and refuses to plant a branch island into it. In a Debug simulator
    // build of an app carrying all four large native wallet libraries, __TEXT
    // reaches ~190MB, the distance from __text to text_env passes the +/-128MB
    // reach of arm64 B/BL, and the link dies on
    //   ld: fixup error (kind=arm64_b26) ... B/BL out of range ... ('_mdb_mutex_failed')
    // Release links because its __TEXT is ~50MB smaller.
    //
    // Spelling the section out in full (segment, section, type, attributes) sets
    // S_ATTR_PURE_INSTRUCTIONS, giving text_env the same flags as __text, so ld
    // sorts it with the other code and can route branch islands into it. The
    // section still exists, so upstream's reason for it is preserved.
    const mdbPath = join(
      build.basePath,
      'monero/external/db_drivers/liblmdb/mdb.c'
    )
    const mdbC = await readFile(mdbPath, 'utf8')
    const patchedMdbC = mdbC.replace(
      '#  define\tESECT\t__attribute__ ((section("__TEXT,text_env")))',
      '#  define\tESECT\t__attribute__ ((section("__TEXT,text_env,regular,pure_instructions")))'
    )
    // An anchored replace silently no-ops when upstream drifts, which would
    // reintroduce the link failure with no signal. Fail the build instead, so
    // the next monero bump has to re-target this patch.
    if (!patchedMdbC.includes('text_env,regular,pure_instructions')) {
      throw new Error(
        'lmdb mdb.c ESECT patch anchor did not match the pinned source'
      )
    }
    await writeFile(mdbPath, patchedMdbC, 'utf8')

    // Make `client_factory::create()` return the JS fetch client for wallet2's
    // (monerod) HTTP calls if the wallet opens with Nym or, when its choice is
    // not declared, if the nym-fetch interceptor is enabled at that time.
    const httpCppPath = join(build.basePath, 'monero/src/net/http.cpp')
    const httpCpp = await readFile(httpCppPath, 'utf8')
    await writeFile(httpCppPath, patchHttpCpp(httpCpp), 'utf8')

    return moneroHash
  }
})

export const lwsf = defineLib({
  name: 'lwsf',
  // Bump this whenever the patches in lwsfPatches.ts change, or the build
  // silently reuses the cached (unpatched) library. The literal tag does not
  // hash the patch content, so edits here are invisible to the cache otherwise.
  cacheTag: '5-da8e261-nym-per-wallet',
  libDeps: ['boost', 'libsodium', 'libunbound', 'libzmq', 'openssl'],
  deps: ['monero.clone'],

  url: 'https://github.com/vtnerd/lwsf.git',
  // Dec 13, 2025. Includes upstream da8e261 "Update get_address_txs tx array
  // constraint": the old pin rejected any get_address_txs response with more
  // than config::max_txes_in_rpc = 2048 transactions, permanently bricking
  // sync for wallets whose (decoy-inflated) tx list crossed that size.
  hash: 'da8e2617958312f10fe4406808c2a951c5cf0a09',

  async build(build, platform, prefixPath) {
    // Keep one server address per client, add the light wallet setting to
    // requests, optionally route requests through a JS-side fetch bridge (used
    // for Nym mixnet support), and fail the requests of a client that waits for
    // Nym while Nym is off.
    const patches: Array<[string, (source: string) => string]> = [
      ['src/rpc.h', patchRpcH],
      ['src/rpc.cpp', patchRpcCpp],
      ['src/wallet.cpp', patchWalletCpp],
      ['src/wallet_manager.cpp', patchWalletManagerCpp]
    ]
    for (const [file, patch] of patches) {
      const path = join(build.cwd, file)
      await writeFile(path, patch(await readFile(path, 'utf8')), 'utf8')
      build.log(`Patched ${file}`)
    }

    build.exportEnv({
      PKG_CONFIG_PATH: join(prefixPath, '/lib/pkgconfig')
    })

    // Works for Android:
    await build.exec('cmake', [
      // Source directory:
      `-S${build.cwd}`,
      // Build directory:
      `-B${join(build.cwd, 'cmake')}`,
      // Build options:
      `-DCMAKE_BUILD_TYPE=Release`,
      `-DCMAKE_CXX_FLAGS=-DLWSF_MASTER_ENABLE`,
      `-DCMAKE_C_FLAGS=-D_DARWIN_C_SOURCE`,
      `-DCMAKE_FIND_ROOT_PATH=${prefixPath};${platform.sysroot}"`,
      `-DCMAKE_INSTALL_PREFIX=${prefixPath}`,
      `-DCMAKE_PREFIX_PATH=${prefixPath}`,
      `-DMONERO_SOURCE_DIR=${join(build.basePath, 'monero')}`,
      `-DSTATIC=true`,
      `-DUSE_DEVICE_TREZOR=OFF`,
      ...platform.cmakeFlags
    ])
    await build.exec('cmake', [
      '--build',
      join(build.cwd, 'cmake'),
      '--config',
      'Release',
      '--target',
      'lwsf-api'
    ])

    build.log('done')
  }
})
