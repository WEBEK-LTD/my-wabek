// iOS: adds the Apple Watch app (watch/ios) to the generated Xcode project and packs it into the
// phone app, so both are installed and published together.
const fs = require('fs')
const path = require('path')
const { withXcodeProject } = require('expo/config-plugins')

const NAME = 'WabekWatch'
const SOURCES = '../watch/ios' // seen from the generated ios folder

module.exports = function withAppleWatch(config) {
  return withXcodeProject(config, cfg => {
    const project = cfg.modResults
    const o = project.hash.project.objects
    if (Object.values(o.PBXNativeTarget).some(t => t && t.name === NAME)) return cfg
    const add = (isa, value, comment) => {
      const id = project.generateUuid()
      o[isa] = o[isa] || {}
      o[isa][id] = { isa, ...value }
      if (comment) o[isa][`${id}_comment`] = comment
      return { value: id, comment }
    }
    const bundle = cfg.ios.bundleIdentifier
    const swift = fs.readdirSync(path.join(cfg.modRequest.projectRoot, 'watch/ios')).filter(f => f.endsWith('.swift')).sort()
    const file = (name, type) => add('PBXFileReference', { lastKnownFileType: type, path: name, sourceTree: '"<group>"' }, name)
    const inPhase = (ref, phase, extra = {}) => add('PBXBuildFile', { fileRef: ref.value, fileRef_comment: ref.comment, ...extra }, `${ref.comment} in ${phase}`)

    const code = swift.map(f => file(f, 'sourcecode.swift'))
    const assets = file('Assets.xcassets', 'folder.assetcatalog')
    const group = add('PBXGroup', { children: [...code, assets, file('Info.plist', 'text.plist.xml')], name: NAME, path: SOURCES, sourceTree: '"<group>"' }, NAME)
    const first = project.getFirstProject()
    o.PBXGroup[first.firstProject.mainGroup].children.push(group)
    const app = add('PBXFileReference', { explicitFileType: 'wrapper.application', includeInIndex: 0, path: `${NAME}.app`, sourceTree: 'BUILT_PRODUCTS_DIR' }, `${NAME}.app`)
    o.PBXGroup[first.firstProject.productRefGroup].children.push(app)

    const phase = (isa, comment, files) => add(isa, { buildActionMask: 2147483647, files, runOnlyForDeploymentPostprocessing: 0 }, comment)
    const settings = {
      ASSETCATALOG_COMPILER_APPICON_NAME: 'AppIcon',
      ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME: 'AccentColor',
      CODE_SIGN_STYLE: 'Automatic',
      CURRENT_PROJECT_VERSION: cfg.ios.buildNumber || '1',
      GENERATE_INFOPLIST_FILE: 'NO',
      INFOPLIST_FILE: `${SOURCES}/Info.plist`,
      LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks"',
      MARKETING_VERSION: cfg.version,
      PRODUCT_BUNDLE_IDENTIFIER: `${bundle}.watchkitapp`,
      PRODUCT_NAME: '"$(TARGET_NAME)"',
      SDKROOT: 'watchos',
      SKIP_INSTALL: 'YES',
      SUPPORTED_PLATFORMS: '"watchos watchsimulator"',
      SWIFT_VERSION: '5.0',
      TARGETED_DEVICE_FAMILY: '4',
      WABEK_PHONE_APP: bundle,
      WATCHOS_DEPLOYMENT_TARGET: '10.0',
    }
    const configuration = (name, extra) => add('XCBuildConfiguration', { buildSettings: { ...settings, ...extra }, name }, name)
    const listName = `Build configuration list for PBXNativeTarget "${NAME}"`
    const list = add('XCConfigurationList', {
      buildConfigurations: [
        configuration('Debug', { SWIFT_ACTIVE_COMPILATION_CONDITIONS: 'DEBUG', SWIFT_OPTIMIZATION_LEVEL: '"-Onone"', ONLY_ACTIVE_ARCH: 'YES' }),
        configuration('Release', { SWIFT_OPTIMIZATION_LEVEL: '"-O"' }),
      ],
      defaultConfigurationIsVisible: 0,
      defaultConfigurationName: 'Release',
    }, listName)
    const target = add('PBXNativeTarget', {
      buildConfigurationList: list.value,
      buildConfigurationList_comment: list.comment,
      buildPhases: [
        phase('PBXSourcesBuildPhase', 'Sources', code.map(f => inPhase(f, 'Sources'))),
        phase('PBXFrameworksBuildPhase', 'Frameworks', []),
        phase('PBXResourcesBuildPhase', 'Resources', [inPhase(assets, 'Resources')]),
      ],
      buildRules: [],
      dependencies: [],
      name: NAME,
      productName: NAME,
      productReference: app.value,
      productReference_comment: app.comment,
      productType: '"com.apple.product-type.application"',
    }, NAME)
    first.firstProject.targets.push(target)

    // The phone app waits for it and carries it in WABEK.app/Watch.
    const phone = project.getFirstTarget()
    const proxy = add('PBXContainerItemProxy', {
      containerPortal: first.uuid, containerPortal_comment: 'Project object', proxyType: 1, remoteGlobalIDString: target.value, remoteInfo: NAME,
    }, 'PBXContainerItemProxy')
    const wait = add('PBXTargetDependency', { target: target.value, target_comment: NAME, targetProxy: proxy.value, targetProxy_comment: proxy.comment }, 'PBXTargetDependency')
    const embed = add('PBXCopyFilesBuildPhase', {
      buildActionMask: 2147483647,
      dstPath: '"$(CONTENTS_FOLDER_PATH)/Watch"',
      dstSubfolderSpec: 16,
      files: [inPhase(app, 'Embed Watch Content', { settings: { ATTRIBUTES: ['RemoveHeadersOnCopy'] } })],
      name: '"Embed Watch Content"',
      runOnlyForDeploymentPostprocessing: 0,
    }, 'Embed Watch Content')
    phone.firstTarget.dependencies.push(wait)
    phone.firstTarget.buildPhases.push(embed)
    return cfg
  })
}
