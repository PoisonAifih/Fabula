const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
// The web app ships as one HTML asset (see assets/web, built by `npm run build:web`).
config.resolver.assetExts.push('html')

module.exports = config
