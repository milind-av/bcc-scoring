#!/usr/bin/env python3
"""Generate a dependency-free Xcode project; no XcodeGen/CocoaPods needed."""
from pathlib import Path
import hashlib, json
root=Path(__file__).resolve().parent.parent
project=root/'HCCScoring.xcodeproj';project.mkdir(exist_ok=True)
def uid(s):return hashlib.sha1(s.encode()).hexdigest()[:24].upper()
def q(s):return json.dumps(s)
files=sorted((root/'Boundary').rglob('*.swift'))
lines=['// !$*UTF8*$!', '{', 'archiveVersion = 1;', 'classes = {};', 'objectVersion = 56;', 'objects = {']
def obj(id,body):lines.append(f'{id} = {{ {body} }};')
builds=[];refs=[]
for path in files:
    rel=str(path.relative_to(root)); ref=uid(rel);build=uid('build'+rel);refs.append(ref);builds.append(build)
    obj(ref,f'isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = {q(rel)}; sourceTree = SOURCE_ROOT;')
    obj(build,f'isa = PBXBuildFile; fileRef = {ref};')
assets=uid('assets');assetBuild=uid('assetBuild');obj(assets,'isa = PBXFileReference; lastKnownFileType = folder.assetcatalog; path = Boundary/Resources/Assets.xcassets; sourceTree = SOURCE_ROOT;');obj(assetBuild,f'isa = PBXBuildFile; fileRef = {assets};');refs.append(assets)
privacy=uid('privacy');privacyBuild=uid('privacyBuild');obj(privacy,'isa = PBXFileReference; lastKnownFileType = text.xml; path = Boundary/Resources/PrivacyInfo.xcprivacy; sourceTree = SOURCE_ROOT;');obj(privacyBuild,f'isa = PBXBuildFile; fileRef = {privacy};');refs.append(privacy)
config=uid('config');obj(config,'isa = PBXFileReference; lastKnownFileType = text.xcconfig; path = Configuration/App.xcconfig; sourceTree = SOURCE_ROOT;');refs.append(config)
package=uid('googlePackage');obj(package,'isa = XCRemoteSwiftPackageReference; repositoryURL = "https://github.com/google/GoogleSignIn-iOS"; requirement = { kind = exactVersion; version = 9.2.0; };')
googleProducts=[];googleBuilds=[]
for name in ['GoogleSignIn','GoogleSignInSwift']:
    productID=uid(name);buildID=uid('link'+name);googleProducts.append(productID);googleBuilds.append(buildID)
    obj(productID,f'isa = XCSwiftPackageProductDependency; package = {package}; productName = {name};')
    obj(buildID,f'isa = PBXBuildFile; productRef = {productID};')
product=uid('product');obj(product,'isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = HCCScoring.app; sourceTree = BUILT_PRODUCTS_DIR;')
products=uid('products');obj(products,f'isa = PBXGroup; children = ({product}); name = Products; sourceTree = "<group>";')
uiRef=uid('uiRef');uiBuild=uid('uiBuild');uiProduct=uid('uiProduct')
obj(uiRef,'isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = UITests/ScoringFlowUITests.swift; sourceTree = SOURCE_ROOT;');refs.append(uiRef)
obj(uiBuild,f'isa = PBXBuildFile; fileRef = {uiRef};')
obj(uiProduct,'isa = PBXFileReference; explicitFileType = wrapper.cfbundle; includeInIndex = 0; path = HCCScoringUITests.xctest; sourceTree = BUILT_PRODUCTS_DIR;')
uiSources=uid('uiSources');obj(uiSources,f'isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = ({uiBuild}); runOnlyForDeploymentPostprocessing = 0;')
uiConfigs=[]
for mode in ['Debug','Release']:
    item=uid('ui'+mode);uiConfigs.append(item);obj(item,f'isa = XCBuildConfiguration; name = {mode}; buildSettings = {{ GENERATE_INFOPLIST_FILE = YES; CODE_SIGN_STYLE = Automatic; PRODUCT_BUNDLE_IDENTIFIER = club.hcc.scoring.uitests; PRODUCT_NAME = "$(TARGET_NAME)"; TEST_TARGET_NAME = HCCScoring; TARGETED_DEVICE_FAMILY = "1,2"; SWIFT_VERSION = 5.0; }};')
uiList=uid('uiList');obj(uiList,'isa = XCConfigurationList; buildConfigurations = ('+', '.join(uiConfigs)+'); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release;')
group=uid('group');obj(group,'isa = PBXGroup; children = ('+', '.join(refs+[products])+'); sourceTree = "<group>";')
sources=uid('sources');obj(sources,'isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = ('+', '.join(builds)+'); runOnlyForDeploymentPostprocessing = 0;')
resources=uid('resources');obj(resources,f'isa = PBXResourcesBuildPhase; buildActionMask = 2147483647; files = ({assetBuild}, {privacyBuild}); runOnlyForDeploymentPostprocessing = 0;')
frameworks=uid('frameworks');obj(frameworks,'isa = PBXFrameworksBuildPhase; buildActionMask = 2147483647; files = ('+', '.join(googleBuilds)+'); runOnlyForDeploymentPostprocessing = 0;')
projectConfigs=[];targetConfigs=[]
for mode in ['Debug','Release']:
    pc=uid('project'+mode);tc=uid('target'+mode);projectConfigs.append(pc);targetConfigs.append(tc)
    common='ALWAYS_SEARCH_USER_PATHS = NO; CLANG_ENABLE_MODULES = YES; CLANG_ENABLE_OBJC_ARC = YES; IPHONEOS_DEPLOYMENT_TARGET = 17.0; SDKROOT = iphoneos; SWIFT_VERSION = 5.0;'
    opt='ONLY_ACTIVE_ARCH = YES; SWIFT_OPTIMIZATION_LEVEL = "-Onone"; SWIFT_ACTIVE_COMPILATION_CONDITIONS = DEBUG; DEBUG_INFORMATION_FORMAT = dwarf;' if mode=='Debug' else 'ONLY_ACTIVE_ARCH = NO; SWIFT_COMPILATION_MODE = wholemodule; SWIFT_OPTIMIZATION_LEVEL = "-O"; DEBUG_INFORMATION_FORMAT = "dwarf-with-dsym";'
    obj(pc,f'isa = XCBuildConfiguration; name = {mode}; buildSettings = {{ {common} {opt} }};')
    settings='ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon; ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME = AccentColor; CODE_SIGN_STYLE = Automatic; CURRENT_PROJECT_VERSION = 1; GENERATE_INFOPLIST_FILE = YES; INFOPLIST_FILE = Boundary/Resources/Info.plist; INFOPLIST_KEY_CFBundleDisplayName = "HCC Scoring APP"; INFOPLIST_KEY_LSApplicationCategoryType = "public.app-category.sports"; INFOPLIST_KEY_UIApplicationSceneManifest_Generation = YES; INFOPLIST_KEY_UIApplicationSupportsIndirectInputEvents = YES; INFOPLIST_KEY_UILaunchScreen_Generation = YES; INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = "UIInterfaceOrientationPortrait"; INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad = "UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight"; MARKETING_VERSION = 1.0; PRODUCT_BUNDLE_IDENTIFIER = club.hcc.scoring; PRODUCT_NAME = "$(TARGET_NAME)"; SUPPORTED_PLATFORMS = "iphoneos iphonesimulator"; SUPPORTS_MACCATALYST = NO; TARGETED_DEVICE_FAMILY = "1,2"; ENABLE_PREVIEWS = YES; SWIFT_EMIT_LOC_STRINGS = YES;'
    obj(tc,f'isa = XCBuildConfiguration; name = {mode}; baseConfigurationReference = {config}; buildSettings = {{ {settings} }};')
pcl=uid('projectList');tcl=uid('targetList');obj(pcl,'isa = XCConfigurationList; buildConfigurations = ('+', '.join(projectConfigs)+'); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release;');obj(tcl,'isa = XCConfigurationList; buildConfigurations = ('+', '.join(targetConfigs)+'); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release;')
target=uid('target');obj(target,f'isa = PBXNativeTarget; buildConfigurationList = {tcl}; buildPhases = ({sources}, {frameworks}, {resources}); buildRules = (); dependencies = (); name = HCCScoring; productName = HCCScoring; packageProductDependencies = ({", ".join(googleProducts)}); productReference = {product}; productType = "com.apple.product-type.application";')
uiTarget=uid('uiTarget');proxy=uid('uiProxy');dependency=uid('uiDependency')
obj(proxy,f'isa = PBXContainerItemProxy; containerPortal = {uid("project")}; proxyType = 1; remoteGlobalIDString = {target}; remoteInfo = HCCScoring;')
obj(dependency,f'isa = PBXTargetDependency; target = {target}; targetProxy = {proxy};')
obj(uiTarget,f'isa = PBXNativeTarget; buildConfigurationList = {uiList}; buildPhases = ({uiSources}); buildRules = (); dependencies = ({dependency}); name = HCCScoringUITests; productName = HCCScoringUITests; productReference = {uiProduct}; productType = "com.apple.product-type.bundle.ui-testing";')
projectID=uid('project');obj(projectID,f'isa = PBXProject; attributes = {{ BuildIndependentTargetsInParallel = YES; LastSwiftUpdateCheck = 1600; LastUpgradeCheck = 1600; TargetAttributes = {{ {target} = {{ CreatedOnToolsVersion = 16.0; }}; }}; }}; buildConfigurationList = {pcl}; compatibilityVersion = "Xcode 14.0"; developmentRegion = en; hasScannedForEncodings = 0; knownRegions = (en, Base); mainGroup = {group}; productRefGroup = {products}; packageReferences = ({package}); projectDirPath = ""; projectRoot = ""; targets = ({target}, {uiTarget});')
lines+=['};',f'rootObject = {projectID};','}'];(project/'project.pbxproj').write_text('\n'.join(lines)+'\n')
scheme=project/'xcshareddata/xcschemes/HCCScoring.xcscheme';scheme.parent.mkdir(parents=True,exist_ok=True)
buildref=f'<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{target}" BuildableName="HCCScoring.app" BlueprintName="HCCScoring" ReferencedContainer="container:HCCScoring.xcodeproj"/>'
scheme.write_text(f'''<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="1600" version="1.3">
<BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES"><BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES">{buildref}</BuildActionEntry></BuildActionEntries></BuildAction>
<TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.IDEFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES"><Testables><TestableReference skipped="NO"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{uiTarget}" BuildableName="HCCScoringUITests.xctest" BlueprintName="HCCScoringUITests" ReferencedContainer="container:HCCScoring.xcodeproj"/></TestableReference></Testables></TestAction>
<LaunchAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.IDEFoundation.Launcher.LLDB" launchStyle="0" useCustomWorkingDirectory="NO" ignoresPersistentStateOnLaunch="NO" debugDocumentVersioning="YES" debugServiceExtension="internal" allowLocationSimulation="NO"><BuildableProductRunnable runnableDebuggingMode="0">{buildref}</BuildableProductRunnable></LaunchAction>
<ProfileAction buildConfiguration="Release" shouldUseLaunchSchemeArgsEnv="YES" savedToolIdentifier="" useCustomWorkingDirectory="NO" debugDocumentVersioning="YES"><BuildableProductRunnable runnableDebuggingMode="0">{buildref}</BuildableProductRunnable></ProfileAction>
<AnalyzeAction buildConfiguration="Debug"/><ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES"/>
</Scheme>
''')
print('Generated HCCScoring.xcodeproj with',len(files),'Swift source files.')
