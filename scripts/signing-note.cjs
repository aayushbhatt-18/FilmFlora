/** electron-builder `afterPack`: says clearly when an installer is going to be unsigned. */
exports.default = async ({ electronPlatformName: os }) => {
  const set = (...names) => names.some((n) => process.env[n])
  if (os === 'win32' && !set('WIN_CSC_LINK', 'CSC_LINK')) console.warn('  • UNSIGNED: set WIN_CSC_LINK and WIN_CSC_KEY_PASSWORD to sign. Windows SmartScreen will warn people who install this build.')
  if (os === 'darwin' && !set('CSC_LINK', 'CSC_NAME')) console.warn('  • UNSIGNED: set CSC_LINK, CSC_KEY_PASSWORD, APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID to sign and notarize. macOS will refuse to open this build normally.')
}
