// electron-builder afterPack hook (package.json build.afterPack): hardens the packaged app's Electron binary (security review L4). Fuses live in the binary, so they apply to
// packaged builds only; `npm start` and the e2e tests run the stock electron and are unaffected.
//   RunAsNode off                       ELECTRON_RUN_AS_NODE can no longer turn the app into a plain node
//   NODE_OPTIONS / --inspect off        no environment variable or flag attaches a debugger or preloads code into the main process
//   OnlyLoadAppFromAsar on              a folder `resources/app` next to the asar is never loaded instead of it
//   EmbeddedAsarIntegrityValidation on  the asar is checked against the hash electron-builder embeds (enforced on macOS and Windows; electron ignores it on Linux)
const path = require('path');
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');

exports.default = async function afterPack(context) {
  const { electronPlatformName: platform, appOutDir, packager } = context, name = packager.appInfo.productFilename;
  const exe = platform === 'darwin' ? path.join(appOutDir, `${name}.app`) : platform === 'win32' ? path.join(appOutDir, `${name}.exe`) : path.join(appOutDir, packager.executableName);
  await flipFuses(exe, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: platform === 'darwin' && context.arch === 3 /* arm64 */,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  });
};
