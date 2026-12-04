// swift-tools-version: 5.9
import PackageDescription
let package = Package(
    name: "BoundaryCore", platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "BoundaryCore", targets: ["BoundaryCore"])],
    targets: [
        .target(name: "BoundaryCore", path: "Boundary/Core"),
        .testTarget(name: "BoundaryCoreTests", dependencies: ["BoundaryCore"], path: "Tests/BoundaryCoreTests")
    ]
)
